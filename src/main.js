'use strict';

const {
  app,
  BaseWindow,
  WebContentsView,
  ipcMain,
  Menu,
  shell,
  session,
  systemPreferences,
  desktopCapturer,
  clipboard,
  dialog,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// Messenger.com was retired in April 2026; Meta now serves web messaging here.
const HOME_URL = 'https://www.facebook.com/messages/';
const PARTITION = 'persist:messenger';
const IS_MAC = process.platform === 'darwin';

// Hosts that stay inside the app (login, 2FA, account centre, media).
const INTERNAL_HOSTS = ['facebook.com', 'messenger.com', 'meta.com', 'fbcdn.net', 'fbsbx.com'];
// Paths on facebook.com that open in the app; anything else goes to the browser.
const INTERNAL_PATHS = [
  /^\/messages/,
  /^\/login/,
  /^\/checkpoint/,
  /^\/two_step_verification/,
  /^\/two_factor/,
  /^\/auth_platform/,
  /^\/recover/,
  /^\/cookie/,
  /^\/privacy\/consent/,
  /^\/dialog/,
  /^\/groupcall/,
  /^\/videocall/,
  /^\/messenger_call/,
  /^\/rtc/,
  /^\/call/,
  /^\/$/,
  /^\/home\.php/,
];
const CALL_PATH = /^\/(groupcall|videocall|messenger_call|rtc|call)/;
// Pages that are part of logging in. Facebook's MFA/checkpoint flow redirects
// through paths that change often, so anything Facebook opens *from* one of
// these pages stays in the app instead of going to the browser.
const AUTH_PATHS = /^\/(login|checkpoint|two_step_verification|two_factor|auth_platform|recover|cookie|privacy\/consent|confirm|approvals|security|device|save-device|r\.php|$)/;

let mainWindow = null; // BaseWindow (native chrome only)
let mainView = null;   // WebContentsView holding facebook.com
let headerCssPx = 0;   // height of Facebook's top bar, reported by the preload
let isQuitting = false;
let lastUnread = 0;
let loggedIn = false;   // tracks Facebook's c_user login cookie
let lastHeaderHow = '';

// ---------- persisted settings ----------

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const defaults = { bounds: { width: 1100, height: 760 }, maximized: false, focusMode: true, compact: true, zoom: 0 };
let settings = { ...defaults };

function loadSettings() {
  try {
    settings = { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch {
    settings = { ...defaults };
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (err) {
    console.error('Could not save settings:', err);
  }
}

// ---------- URL helpers ----------

function parse(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function hostMatches(host, list) {
  return list.some((h) => host === h || host.endsWith('.' + h));
}

function isFacebook(u) {
  return u && u.protocol === 'https:' && hostMatches(u.hostname, ['facebook.com', 'messenger.com']);
}

function isInternal(url) {
  const u = parse(url);
  if (!u) return false;
  if (u.protocol === 'about:' || u.protocol === 'blob:' || u.protocol === 'data:') return true;
  if (u.protocol !== 'https:' || !hostMatches(u.hostname, INTERNAL_HOSTS)) return false;
  if (!isFacebook(u)) return true; // meta.com auth, CDNs
  if (u.hostname !== 'www.facebook.com' && u.hostname !== 'facebook.com' && u.hostname !== 'web.facebook.com') {
    return true; // m., accountscenter., business. etc. used by login flows
  }
  return INTERNAL_PATHS.some((re) => re.test(u.pathname));
}

function isFacebookFamily(u) {
  return Boolean(u && u.protocol === 'https:' && hostMatches(u.hostname, ['facebook.com', 'messenger.com', 'meta.com']));
}

function isAuthPage(url) {
  const u = parse(url);
  if (!u) return true; // empty/unknown starting page
  if (['about:', 'data:'].includes(u.protocol)) return true; // first load, offline page
  if (!isFacebookFamily(u)) return false;
  if (!['www.facebook.com', 'facebook.com', 'web.facebook.com'].includes(u.hostname)) return true; // accountscenter., auth.meta.com, m., ...
  return AUTH_PATHS.test(u.pathname);
}

// Decide whether a navigation from `fromUrl` to `url` stays in the app.
function shouldStayInApp(url, fromUrl, isLoggedIn = loggedIn) {
  if (isInternal(url)) return true;
  const u = parse(url);
  if (!isFacebookFamily(u)) return false;
  // While logged out, or anywhere inside the login/MFA flow, keep every
  // Facebook page in the app so the flow can finish wherever it redirects.
  return !isLoggedIn || isAuthPage(fromUrl);
}

// Facebook pages sent to the browser are logged (origin + path only, never the
// query string, which can carry tokens) to help add missing paths.
function logExternalFacebook(url, fromUrl) {
  const u = parse(url);
  if (!isFacebookFamily(u)) return;
  const f = parse(fromUrl);
  const line = `${new Date().toISOString()} opened in browser: ${u.origin}${u.pathname}` +
    ` (from ${f ? f.origin + f.pathname : 'unknown'}, loggedIn=${loggedIn})\n`;
  try {
    fs.mkdirSync(app.getPath('logs'), { recursive: true });
    fs.appendFileSync(path.join(app.getPath('logs'), 'navigation.log'), line);
  } catch { /* logging is best-effort */ }
}

// Facebook is a single-page app: clicking its home, Marketplace, Groups, etc.
// changes the page without a real navigation, so will-navigate never fires.
// Once logged in, only chats (and calls/login steps) may be shown in the app.
//   'allow'   stay on this page
//   'chats'   go back to chats (Facebook home / news feed)
//   'browser' open this page in the browser, then go back to chats
function inPageAction(url, isLoggedIn = loggedIn) {
  const u = parse(url);
  if (!isLoggedIn || !isFacebookFamily(u)) return 'allow';
  if (!['www.facebook.com', 'facebook.com', 'web.facebook.com'].includes(u.hostname)) return 'allow';
  if (/^\/messages/.test(u.pathname) || CALL_PATH.test(u.pathname)) return 'allow';
  if (u.pathname === '/' || u.pathname === '/home.php') return 'chats';
  if (AUTH_PATHS.test(u.pathname)) return 'allow'; // e.g. a re-auth checkpoint
  return 'browser';
}

// What to do with a window the page opens:
//   'call'    in-app call window      'main'    load in the main window
//   'blank'   allow an empty window the page will fill (usually a call)
//   'browser' open in the default browser
function popupAction(url, disposition, fromUrl, isLoggedIn = loggedIn) {
  if (url === '' || url === 'about:blank') return 'blank';
  const u = parse(url);
  if (isFacebookFamily(u) && CALL_PATH.test(u.pathname)) return 'call';
  if (isFacebook(u) && /^\/messages/.test(u.pathname)) return 'main';
  // Facebook opens calls with window.open(url, name, 'width=...'), which
  // arrives as disposition 'new-window'. Links with target=_blank arrive as
  // 'foreground-tab'/'background-tab'. So any Facebook popup window is treated
  // as a call window, whatever its path, since call URLs change over time.
  if (isFacebookFamily(u) && disposition === 'new-window') return 'call';
  if (isFacebookFamily(u) && shouldStayInApp(url, fromUrl, isLoggedIn)) return 'main';
  return 'browser';
}

const pathOf = (url) => { const u = parse(url); return u ? `${u.origin}${u.pathname}` : String(url).slice(0, 80); };

function appLog(msg) {
  try {
    fs.mkdirSync(app.getPath('logs'), { recursive: true });
    fs.appendFileSync(path.join(app.getPath('logs'), 'app.log'), `${new Date().toISOString()} ${msg}\n`);
  } catch { /* best-effort */ }
}

function sendToBrowser(url, fromUrl) {
  logExternalFacebook(url, fromUrl);
  openExternal(url);
}

// Facebook wraps outbound links in l.facebook.com/l.php?u=<real url>
function unwrapLink(url) {
  const u = parse(url);
  if (u && /^l(m)?\.(facebook|messenger)\.com$/.test(u.hostname) && u.searchParams.get('u')) {
    return u.searchParams.get('u');
  }
  return url;
}

function openExternal(url) {
  const target = unwrapLink(url);
  const u = parse(target);
  if (u && ['http:', 'https:', 'mailto:', 'tel:'].includes(u.protocol)) {
    shell.openExternal(target);
  }
}

// ---------- injected page tweaks ----------

// "Hide Facebook Header": instead of restyling Facebook's page (which fights
// their layout maths and causes a second scrollbar), we leave their layout
// untouched and slide the whole web view up by the bar's height, so the bar
// sits just above the visible area and the page still fits the window exactly.
function layoutView() {
  if (!mainWindow || mainWindow.isDestroyed() || !mainView) return;
  const { width, height } = mainWindow.getContentBounds();
  const wc = mainView.webContents;
  const offset = settings.focusMode && headerCssPx > 0 && !wc.isDestroyed()
    ? Math.round(headerCssPx * wc.getZoomFactor())
    : 0;
  mainView.setBounds({ x: 0, y: -offset, width, height: height + offset });
}

const PAGE_CSS = `
  html { overflow-y: auto !important; scrollbar-width: none !important; scrollbar-gutter: auto !important; }
  html::-webkit-scrollbar { display: none !important; width: 0 !important; }
`;

// Make clicking a notification bring the window forward.
const NOTIFICATION_PATCH = `
(() => {
  if (window.__mdNotifPatched || typeof window.Notification !== 'function') return;
  window.__mdNotifPatched = true;
  const Native = window.Notification;
  class Patched extends Native {
    constructor(title, options) {
      super(title, options);
      this.addEventListener('click', () => {
        try { window.messengerDesktop && window.messengerDesktop.focus(); } catch (e) {}
      });
    }
  }
  window.Notification = Patched;
})();
`;

// ---------- window ----------

// Facebook only offers voice/video calls in browsers it lists (Chrome, Edge,
// Opera). Besides the user-agent string it reads client hints (Sec-CH-UA
// headers and navigator.userAgentData), where Electron reports plain
// "Chromium". Report the same brands as Google Chrome of this Chromium version.
const CHROME_FULL = process.versions.chrome || '0.0.0.0';
const CHROME_MAJOR = CHROME_FULL.split('.')[0];
const CHROME_BRANDS = [
  { brand: 'Google Chrome', version: CHROME_MAJOR },
  { brand: 'Chromium', version: CHROME_MAJOR },
  { brand: 'Not_A Brand', version: '24' },
];
const CHROME_FULL_VERSIONS = [
  { brand: 'Google Chrome', version: CHROME_FULL },
  { brand: 'Chromium', version: CHROME_FULL },
  { brand: 'Not_A Brand', version: '24.0.0.0' },
];
const brandHeader = (list) => list.map((b) => `"${b.brand}";v="${b.version}"`).join(', ');

const CH_PLATFORM = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || 'Unknown';

// Electron sends no client-hint headers at all once the user agent is
// overridden (as we do), while real Chrome sends Sec-CH-UA, -Mobile and
// -Platform on every HTTPS request. Add them as Chrome would, and rewrite the
// brand headers if Chromium ever does send its own.
function fixClientHints(headers, url = 'https://www.facebook.com/') {
  const out = { ...headers };
  const has = (name) => Object.keys(out).find((k) => k.toLowerCase() === name);
  for (const name of Object.keys(out)) {
    const lower = name.toLowerCase();
    if (lower === 'sec-ch-ua') out[name] = brandHeader(CHROME_BRANDS);
    else if (lower === 'sec-ch-ua-full-version-list') out[name] = brandHeader(CHROME_FULL_VERSIONS);
    else if (lower === 'sec-ch-ua-full-version') out[name] = `"${CHROME_FULL}"`;
  }
  if (/^https:/.test(url)) {
    if (!has('sec-ch-ua')) out['sec-ch-ua'] = brandHeader(CHROME_BRANDS);
    if (!has('sec-ch-ua-mobile')) out['sec-ch-ua-mobile'] = '?0';
    if (!has('sec-ch-ua-platform')) out['sec-ch-ua-platform'] = `"${CH_PLATFORM}"`;
  }
  return out;
}

function cleanUserAgent(ua) {
  // Facebook serves a degraded page to unknown browsers; present as plain Chrome.
  // Drop every product token except the ones real Chrome sends (Electron/x, AppName/x, ...).
  return ua.replace(/\s(?!(?:Chrome|Safari|AppleWebKit|Mozilla|Mobile)\/)[A-Za-z][\w.-]*\/\S+/g, '');
}

function createWindow() {
  const ses = session.fromPartition(PARTITION);
  app.userAgentFallback = cleanUserAgent(app.userAgentFallback);
  ses.setUserAgent(cleanUserAgent(ses.getUserAgent()));
  setupPermissions(ses);
  setupDownloads(ses);
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: fixClientHints(details.requestHeaders, details.url) });
  });

  const refreshLogin = () =>
    ses.cookies.get({ url: 'https://www.facebook.com', name: 'c_user' })
      .then((c) => { loggedIn = c.length > 0; })
      .catch(() => {});
  refreshLogin();
  ses.cookies.on('changed', (_e, cookie) => { if (cookie.name === 'c_user') refreshLogin(); });

  mainWindow = new BaseWindow({
    ...settings.bounds,
    minWidth: 420,
    minHeight: 500,
    title: 'Messenger',
    show: false,
    backgroundColor: '#242526',
  });

  mainView = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      backgroundThrottling: false, // keep receiving messages while hidden
    },
  });
  mainView.setBackgroundColor('#242526');
  mainWindow.contentView.addChildView(mainView);
  layoutView();

  if (settings.maximized) mainWindow.maximize();
  mainWindow.show();
  mainWindow.on('resize', layoutView);
  mainWindow.on('enter-full-screen', layoutView);
  mainWindow.on('leave-full-screen', layoutView);
  mainWindow.on('focus', () => mainView && !mainView.webContents.isDestroyed() && mainView.webContents.focus());

  const wc = mainView.webContents;
  wc.setZoomLevel(settings.zoom || 0);

  wc.on('dom-ready', () => {
    wc.executeJavaScript(NOTIFICATION_PATCH).catch(() => {});
    // Facebook forces a page-level scrollbar (overflow-y: scroll), which leaves
    // an empty strip down the right edge. The page always fits the window here,
    // so drop the page scrollbar; Facebook's own panels keep theirs.
    wc.insertCSS(PAGE_CSS).catch(() => {});
    wc.send('md:compact', settings.compact);
  });

  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (!isMainFrame) return;
    const action = inPageAction(url);
    if (action === 'allow') return;
    if (action === 'browser') sendToBrowser(url, HOME_URL);
    const h = wc.navigationHistory;
    const prev = h.getActiveIndex() > 0 ? h.getEntryAtIndex(h.getActiveIndex() - 1) : null;
    const p = prev && parse(prev.url);
    if (p && isFacebook(p) && /^\/messages/.test(p.pathname)) h.goBack(); // back to the chat you were in
    else wc.loadURL(HOME_URL);
  });
  wc.on('did-navigate', async (_e, url) => {
    // Once logged in the app shows chats only. Facebook lands on the news feed
    // after login (and some post-MFA pages); send those back to chats.
    const u = parse(url);
    if (!isFacebook(u)) return;
    const cookies = await ses.cookies.get({ url: 'https://www.facebook.com', name: 'c_user' });
    if (cookies.length && inPageAction(url, true) !== 'allow') wc.loadURL(HOME_URL);
  });

  wc.on('will-navigate', (event, url) => {
    if (!shouldStayInApp(url, wc.getURL())) {
      event.preventDefault();
      sendToBrowser(url, wc.getURL());
    }
  });

  const callWindowOptions = () => ({
    width: 900,
    height: 640,
    minWidth: 360,
    minHeight: 300,
    title: 'Messenger Call',
    backgroundColor: '#18191a',
    webPreferences: {
      partition: PARTITION,
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false, // keep audio/video running when covered
    },
  });

  const openHandler = (fromWc) => ({ url, disposition }) => {
    const action = popupAction(url, disposition, fromWc.getURL());
    appLog(`popup ${action}: ${pathOf(url)} (${disposition})`);
    if (action === 'call' || action === 'blank') {
      return { action: 'allow', overrideBrowserWindowOptions: callWindowOptions() };
    }
    if (action === 'main') {
      wc.loadURL(url);
      return { action: 'deny' };
    }
    sendToBrowser(url, fromWc.getURL());
    return { action: 'deny' };
  };
  wc.setWindowOpenHandler(openHandler(wc));

  // Call windows: anything on Facebook/Meta stays in the window (call pages
  // move between paths we can't predict); other sites go to the browser.
  const setupCallWindow = (child) => {
    const cwc = child.webContents;
    cwc.setWindowOpenHandler(openHandler(cwc));
    cwc.on('did-create-window', setupCallWindow); // windows opened from a call window
    cwc.on('will-navigate', (event, url) => {
      if (isFacebookFamily(parse(url)) || shouldStayInApp(url, cwc.getURL())) return;
      event.preventDefault();
      sendToBrowser(url, cwc.getURL());
      if (cwc.getURL() === 'about:blank') child.close();
    });
    cwc.on('did-navigate', (_e, url) => appLog(`call window: ${pathOf(url)}`));
  };
  wc.on('did-create-window', setupCallWindow);

  // Keep our own window title; the dock badge comes from preload.js
  // ('md:unread'), which counts unread chats rather than the page title's
  // total (that one includes general Facebook notifications).
  wc.on('page-title-updated', (event) => {
    event.preventDefault();
    mainWindow.setTitle('Messenger');
  });

  wc.on('context-menu', (_e, params) => buildContextMenu(wc, params).popup());

  wc.on('render-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') setTimeout(() => wc.loadURL(HOME_URL), 1000);
  });

  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3) showOfflinePage(wc, desc);
  });

  // Electron applies the zoom after this event fires, so re-layout on the next tick.
  wc.on('zoom-changed', () => setTimeout(() => {
    settings.zoom = wc.getZoomLevel();
    saveSettings();
    layoutView();
  }, 0));

  const rememberBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    settings.maximized = mainWindow.isMaximized();
    if (!settings.maximized && !mainWindow.isFullScreen()) settings.bounds = mainWindow.getBounds();
    saveSettings();
  };
  mainWindow.on('resize', debounce(rememberBounds, 500));
  mainWindow.on('move', debounce(rememberBounds, 500));

  // macOS convention: closing the window keeps the app (and notifications) running.
  mainWindow.on('close', (event) => {
    rememberBounds();
    if (IS_MAC && !isQuitting) {
      event.preventDefault();
      if (mainWindow.isFullScreen()) {
        mainWindow.once('leave-full-screen', () => mainWindow.hide());
        mainWindow.setFullScreen(false);
      } else {
        mainWindow.hide();
      }
    }
  });
  mainWindow.on('closed', () => {
    if (mainView && !mainView.webContents.isDestroyed()) mainView.webContents.close();
    mainView = null;
    mainWindow = null;
  });

  wc.loadURL(HOME_URL);
}

function showOfflinePage(wc, reason) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Messenger</title><style>
    body{font:15px -apple-system,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#444;background:#fafafa}
    @media (prefers-color-scheme: dark){body{background:#1c1c1e;color:#ddd}}
    .box{text-align:center;max-width:360px} h1{font-size:20px;margin:0 0 8px}
    button{margin-top:16px;padding:8px 18px;border-radius:8px;border:0;background:#4f46e5;color:#fff;font-size:14px;cursor:pointer}
  </style></head><body><div class="box"><h1>Can't reach Facebook</h1>
  <div>${String(reason).replace(/[<>&]/g, '')}</div>
  <button onclick="location.href='${HOME_URL}'">Try again</button></div>
  <script>window.addEventListener('online',()=>location.href='${HOME_URL}')</script></body></html>`;
  wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ---------- permissions, calls, screen share ----------

function setupPermissions(ses) {
  const allowed = new Set([
    'notifications',
    'media',
    'clipboard-sanitized-write',
    'clipboard-read',
    'fullscreen',
    'display-capture',
    'speaker-selection',
  ]);

  ses.setPermissionCheckHandler((_wc, permission, origin) => {
    const u = parse(origin);
    return Boolean(u && hostMatches(u.hostname, INTERNAL_HOSTS) && allowed.has(permission));
  });

  ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    const u = parse(details.requestingUrl || wc.getURL());
    if (!u || !hostMatches(u.hostname, INTERNAL_HOSTS) || !allowed.has(permission)) {
      return callback(false);
    }
    if (permission === 'media' && IS_MAC) {
      const types = details.mediaTypes || [];
      let ok = true;
      if (types.includes('audio')) ok = (await systemPreferences.askForMediaAccess('microphone')) && ok;
      if (types.includes('video')) ok = (await systemPreferences.askForMediaAccess('camera')) && ok;
      appLog(`permission media (${types.join('+') || 'none'}): ${ok ? 'granted' : 'DENIED by macOS privacy settings'}`);
      return callback(ok);
    }
    callback(true);
  });

  // Screen sharing in calls; on macOS 15+ this shows the system picker.
  ses.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen', 'window'] })
        .then((sources) => callback(sources.length ? { video: sources[0] } : {}))
        .catch(() => callback({}));
    },
    { useSystemPicker: true },
  );
}

function setupDownloads(ses) {
  ses.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads');
    const ext = path.extname(item.getFilename());
    const base = path.basename(item.getFilename(), ext) || 'download';
    let target = path.join(dir, base + ext);
    for (let i = 1; fs.existsSync(target); i++) target = path.join(dir, `${base} (${i})${ext}`);
    item.setSavePath(target);
    item.once('done', (_ev, state) => {
      if (state === 'completed' && IS_MAC && app.dock) app.dock.downloadFinished(target);
    });
  });
}

// ---------- menus ----------

function buildContextMenu(wc, params) {
  const t = [];

  if (params.misspelledWord) {
    for (const s of params.dictionarySuggestions.slice(0, 5)) {
      t.push({ label: s, click: () => wc.replaceMisspelling(s) });
    }
    if (params.dictionarySuggestions.length === 0) t.push({ label: 'No suggestions', enabled: false });
    t.push({
      label: 'Add to Dictionary',
      click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    });
    t.push({ type: 'separator' });
  }

  if (params.linkURL) {
    const link = unwrapLink(params.linkURL);
    t.push({ label: 'Open Link in Browser', click: () => openExternal(link) });
    t.push({ label: 'Copy Link', click: () => clipboard.writeText(link) });
    t.push({ type: 'separator' });
  }

  if (params.mediaType === 'image' && params.srcURL) {
    t.push({ label: 'Copy Image', click: () => wc.copyImageAt(params.x, params.y) });
    t.push({ label: 'Save Image to Downloads', click: () => wc.downloadURL(params.srcURL) });
    t.push({ type: 'separator' });
  }

  const ef = params.editFlags;
  if (params.isEditable) {
    t.push({ role: 'undo', enabled: ef.canUndo }, { role: 'redo', enabled: ef.canRedo }, { type: 'separator' });
    t.push({ role: 'cut', enabled: ef.canCut });
  }
  if (params.selectionText || params.isEditable) t.push({ role: 'copy', enabled: ef.canCopy });
  if (params.isEditable) {
    t.push({ role: 'paste', enabled: ef.canPaste }, { role: 'pasteAndMatchStyle', enabled: ef.canPaste });
    t.push({ role: 'selectAll' });
  }
  if (params.selectionText && !params.isEditable) {
    const q = params.selectionText.trim().slice(0, 200);
    t.push({ label: `Search Google for “${q.length > 30 ? q.slice(0, 30) + '…' : q}”`,
      click: () => shell.openExternal('https://www.google.com/search?q=' + encodeURIComponent(q)) });
  }

  if (t.length === 0) {
    t.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() });
    t.push({ label: 'Reload', click: () => wc.reload() });
  }
  return Menu.buildFromTemplate(t);
}

function buildAppMenu() {
  const wc = () => mainView && !mainView.webContents.isDestroyed() && mainView.webContents;
  const loginItem = () => app.getLoginItemSettings().openAtLogin;

  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Open at Login',
          type: 'checkbox',
          checked: loginItem(),
          click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
        },
        {
          label: 'Log Out and Clear Data…',
          click: async () => {
            const { response } = await dialog.showMessageBox(mainWindow, {
              type: 'warning',
              buttons: ['Cancel', 'Clear Data'],
              defaultId: 0,
              message: 'Log out and clear all Facebook Messenger data?',
              detail: 'This removes cookies, cache and local storage for this app only.',
            });
            if (response === 1) {
              await session.fromPartition(PARTITION).clearStorageData();
              await session.fromPartition(PARTITION).clearCache();
              wc() && wc().loadURL(HOME_URL);
            }
          },
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        {
          label: 'Hide Facebook Header',
          type: 'checkbox',
          checked: settings.focusMode,
          accelerator: 'CmdOrCtrl+Shift+H',
          click: (item) => {
            settings.focusMode = item.checked;
            saveSettings();
            layoutView();
          },
        },
        {
          label: 'Compact Layout',
          type: 'checkbox',
          checked: settings.compact,
          accelerator: 'CmdOrCtrl+Shift+L',
          click: (item) => setCompact(item.checked),
        },
        { type: 'separator' },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => setZoom(0) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => setZoom(settings.zoom + 0.5) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', visible: false, click: () => setZoom(settings.zoom + 0.5) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => setZoom(settings.zoom - 0.5) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools', accelerator: 'Alt+CmdOrCtrl+I' },
      ],
    },
    {
      label: 'Go',
      submenu: [
        { label: 'Chats', accelerator: 'CmdOrCtrl+1', click: () => wc() && wc().loadURL(HOME_URL) },
        {
          label: 'Back',
          accelerator: 'CmdOrCtrl+[',
          click: () => wc() && wc().navigationHistory.canGoBack() && wc().navigationHistory.goBack(),
        },
        {
          label: 'Forward',
          accelerator: 'CmdOrCtrl+]',
          click: () => wc() && wc().navigationHistory.canGoForward() && wc().navigationHistory.goForward(),
        },
        { type: 'separator' },
        {
          label: 'Open Current Page in Browser',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => wc() && openExternal(wc().getURL()),
        },
        {
          label: 'Copy Current URL',
          accelerator: 'CmdOrCtrl+Shift+C',
          click: () => wc() && clipboard.writeText(wc().getURL()),
        },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        {
          label: 'Open Logs Folder',
          click: () => shell.openPath(app.getPath('logs')),
        },
        {
          label: 'Messenger Help Center',
          click: () => shell.openExternal('https://www.facebook.com/help/messenger-app'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Compact Layout: removes the margins/rounded corners around Facebook's chat
// panels (done in preload.js, which records and can restore every change).
let lastUnreadHow = '';

function setUnread(u) {
  const count = Number.isFinite(u.count) ? Math.max(0, Math.floor(u.count)) : 0;
  if (u.how !== lastUnreadHow) {
    lastUnreadHow = u.how;
    // Counts only, never names or message text.
    appLog(`unread badge: ${count} via ${u.how} (title ${u.title}, notifications ${u.notif ?? 'n/a'}, chat rows ${u.rows})`);
  }
  if (IS_MAC && app.dock) {
    app.dock.setBadge(count > 0 ? String(count) : '');
    if (count > lastUnread && mainWindow && !mainWindow.isFocused()) app.dock.bounce('informational');
  }
  lastUnread = count;
}

function setCompact(on) {
  settings.compact = Boolean(on);
  saveSettings();
  const w = mainView && mainView.webContents;
  if (w && !w.isDestroyed()) w.send('md:compact', settings.compact);
}

function setZoom(level) {
  const w = mainView && mainView.webContents;
  if (!w || w.isDestroyed()) return;
  settings.zoom = Math.max(-3, Math.min(3, level));
  w.setZoomLevel(settings.zoom);
  saveSettings();
  layoutView();
}

function showMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// ---------- app lifecycle ----------

app.setName('Facebook Messenger');
app.setAboutPanelOptions({
  applicationName: 'Facebook Messenger',
  applicationVersion: app.getVersion(),
  credits: 'Unofficial wrapper around facebook.com/messages. Not affiliated with or endorsed by Meta.',
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMainWindow);

  app.whenReady().then(() => {
    loadSettings();
    ipcMain.on('md:focus', showMainWindow);
    ipcMain.on('md:unread', (event, u) => {
      if (!mainView || event.sender !== mainView.webContents || !u) return;
      setUnread(u);
    });
    ipcMain.on('md:compact-status', (event, panels) => {
      if (!mainView || event.sender !== mainView.webContents) return;
      appLog(`compact layout: ${panels} panel(s) adjusted`);
    });
    ipcMain.on('md:header-height', (event, px, how) => {
      if (!mainView || event.sender !== mainView.webContents) return;
      const v = Number.isFinite(px) ? Math.max(0, Math.min(120, px)) : 0;
      if (how !== lastHeaderHow) {
        lastHeaderHow = how;
        appLog(`header bar: ${v}px (${how}) on ${(parse(event.sender.getURL()) || {}).pathname || '?'}`);
      }
      headerCssPx = v;
      layoutView(); // cheap, and picks up zoom changes (the page re-reports on resize)
    });

    buildAppMenu();
    createWindow();

    if (IS_MAC && app.dock) {
      app.dock.setMenu(Menu.buildFromTemplate([
        { label: 'Chats', click: () => { showMainWindow(); mainView.webContents.loadURL(HOME_URL); } },
      ]));
    }
  });

  app.on('activate', showMainWindow);
  app.on('before-quit', () => { isQuitting = true; });
  app.on('window-all-closed', () => { if (!IS_MAC) app.quit(); });

  // Never let any web content create unexpected windows or navigate off-site.
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
}

module.exports = { isInternal, shouldStayInApp, inPageAction, popupAction, fixClientHints, CHROME_BRANDS, setCompact, unwrapLink, cleanUserAgent, _state: () => ({ mainWindow, mainView, settings, unread: lastUnread, unreadHow: lastUnreadHow }) }; // for tests
