// Smoke test for Facebook Messenger. Runs the real main process against a local
// mock page that copies Facebook's layout pattern (fixed top bar + content sized
// below it), so it works offline and without a Facebook account.
//
//   npm test                      (macOS / Linux desktop)
//   xvfb-run -a npx electron --no-sandbox test/smoke.js   (headless Linux / CI)
//
// Set SCREENSHOT_DIR to save a screenshot per step (Linux, needs ImageMagick `import`).

const { app, session, BrowserWindow } = require('electron');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');

// Block Facebook before the app's own startup code runs (whenReady callbacks
// run in registration order), so the test never contacts Facebook and behaves
// the same everywhere. On CI runners Facebook is reachable, and its redirects
// raced with loading the mock page.
app.whenReady().then(() => {
  session.fromPartition('persist:messenger').webRequest.onBeforeRequest(
    { urls: ['*://*.facebook.com/*', '*://*.messenger.com/*', '*://*.fbcdn.net/*', '*://*.meta.com/*'] },
    (_details, callback) => callback({ cancel: true }),
  );
});

const m = require('../src/main.js');

// Keep test runs away from the real app's settings and login.
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'md-test-')));

// ---------- URL rules (no window needed) ----------

const internal = [
  'https://www.facebook.com/messages/',
  'https://www.facebook.com/messages/t/123456',
  'https://www.facebook.com/login/?next=x',
  'https://www.facebook.com/checkpoint/1501092823525282/',
  'https://www.facebook.com/',
  'https://accountscenter.facebook.com/password_and_security',
  'https://auth.meta.com/something',
  'https://scontent.xx.fbcdn.net/v/t1/abc.jpg',
  'https://www.facebook.com/groupcall/ROOM:123/',
];
const external = [
  'https://www.facebook.com/zuck',
  'https://www.facebook.com/marketplace/',
  'https://www.google.com/',
  'http://www.facebook.com/messages/',
  'https://evilfacebook.com/messages/',
  'https://facebook.com.evil.io/messages/',
];
for (const u of internal) assert.ok(m.isInternal(u), 'should stay in app: ' + u);
for (const u of external) assert.ok(!m.isInternal(u), 'should open in browser: ' + u);

// Login/MFA flow: wherever Facebook redirects during login stays in the app.
const FB = 'https://www.facebook.com';
const flow = [
  // [to, from, loggedIn, expected]
  [FB + '/some_new_mfa_step/?x=1', FB + '/two_step_verification/two_factor/', true, true],
  [FB + '/some_new_mfa_step/', FB + '/checkpoint/?next', true, true],
  [FB + '/some_new_mfa_step/', FB + '/auth_platform/codesubmit/', false, true],
  [FB + '/unknown_page/', 'https://accountscenter.facebook.com/x', true, true],
  [FB + '/zuck', FB + '/', false, true],                // logged out: everything Facebook stays
  [FB + '/zuck', FB + '/messages/t/1', true, false],    // logged in, from chats: profile -> browser
  [FB + '/marketplace/', FB + '/messages/', true, false],
  ['https://www.google.com/', FB + '/login/', false, false], // non-Facebook sites always -> browser
  ['https://www.google.com/', FB + '/messages/', true, false],
  [FB + '/messages/t/2', FB + '/messages/t/1', true, true],
];
for (const [to, from, li, want] of flow) {
  assert.strictEqual(m.shouldStayInApp(to, from, li), want, `shouldStayInApp(${to}, from ${from}, loggedIn=${li})`);
}

// Chats only: Facebook's in-page navigation (home, Marketplace, ...) once logged in.
const spa = [
  // [url, loggedIn, expected]
  [FB + '/messages/t/123', true, 'allow'],
  [FB + '/messages/marketplace/', true, 'allow'],
  [FB + '/groupcall/ROOM:1/', true, 'allow'],
  [FB + '/', true, 'chats'],
  [FB + '/home.php', true, 'chats'],
  [FB + '/marketplace/', true, 'browser'],
  [FB + '/zuck', true, 'browser'],
  [FB + '/watch/', true, 'browser'],
  [FB + '/checkpoint/123/', true, 'allow'],
  [FB + '/marketplace/', false, 'allow'], // logged out: login flow decides
  ['https://accountscenter.facebook.com/x', true, 'allow'],
];
for (const [url, li, want] of spa) {
  assert.strictEqual(m.inPageAction(url, li), want, `inPageAction(${url}, loggedIn=${li})`);
}

// Windows the page opens: calls stay in the app whatever their path.
const popups = [
  // [url, disposition, from, loggedIn, expected]
  [FB + '/groupcall/ROOM:1/?call_id=1', 'new-window', FB + '/messages/t/1', true, 'call'],
  [FB + '/videocall/incall/?peer_id=1', 'new-window', FB + '/messages/t/1', true, 'call'],
  [FB + '/some_new_call_path/?x=1', 'new-window', FB + '/messages/t/1', true, 'call'], // unknown path, popup window
  ['https://www.messenger.com/call/x', 'new-window', FB + '/messages/t/1', true, 'call'],
  ['about:blank', 'new-window', FB + '/messages/t/1', true, 'blank'],
  ['', 'new-window', FB + '/messages/t/1', true, 'blank'],
  [FB + '/messages/t/2', 'foreground-tab', FB + '/messages/t/1', true, 'main'],
  [FB + '/zuck', 'foreground-tab', FB + '/messages/t/1', true, 'browser'], // target=_blank link to a profile
  ['https://example.com/', 'new-window', FB + '/messages/t/1', true, 'browser'],
  [FB + '/login/device-based/x', 'foreground-tab', FB + '/login/', false, 'main'],
];
for (const [url, disp, from, li, want] of popups) {
  assert.strictEqual(m.popupAction(url, disp, from, li), want, `popupAction(${url}, ${disp})`);
}

// Client hints: report Google Chrome, as Facebook only allows calls in listed browsers.
const hinted = m.fixClientHints({
  'sec-ch-ua': '"Chromium";v="142", "Not_A Brand";v="24"',
  'Sec-CH-UA-Full-Version-List': '"Chromium";v="142.0.1.2"',
  'sec-ch-ua-mobile': '?0',
  Accept: 'text/html',
});
assert.match(hinted['sec-ch-ua'], /"Google Chrome";v="\d+"/);
assert.match(hinted['Sec-CH-UA-Full-Version-List'], /"Google Chrome";v="[\d.]+"/);
assert.strictEqual(hinted['sec-ch-ua-mobile'], '?0');
assert.strictEqual(hinted.Accept, 'text/html');
// Electron sends none of these once the user agent is overridden: add them on HTTPS.
const added = m.fixClientHints({ Accept: '*/*' }, 'https://www.facebook.com/messages/');
assert.match(added['sec-ch-ua'], /"Google Chrome"/);
assert.strictEqual(added['sec-ch-ua-mobile'], '?0');
assert.match(added['sec-ch-ua-platform'], /^"(macOS|Linux|Windows)"$/);
assert.ok(!('sec-ch-ua' in m.fixClientHints({}, 'http://example.com/')), 'no hints on plain http, like Chrome');

assert.strictEqual(
  m.unwrapLink('https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&h=AT0'),
  'https://example.com/a?b=1',
);
assert.strictEqual(m.unwrapLink('https://example.com/'), 'https://example.com/');

const ua = m.cleanUserAgent(
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ' +
    'FacebookMessenger/1.0.1 Chrome/142.0.0.0 Electron/45.2.1 Safari/537.36',
);
assert.ok(!/Electron|FacebookMessenger/.test(ua), 'user agent still has app tokens: ' + ua);
console.log('ok  URL rules, login flow, chats-only navigation, popups, client hints and user agent');

// ---------- layout against the mock page ----------

const mockRoot = path.join(__dirname, 'mock');
const server = http.createServer((req, res) => {
  const rel = req.url.split('?')[0];
  const file = path.join(mockRoot, rel, rel.endsWith('/') ? 'index.html' : '');
  if (file.startsWith(mockRoot) && fs.existsSync(file)) res.end(fs.readFileSync(file));
  else { res.statusCode = 404; res.end(); }
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function checkOnce(label, { expectHidden, expectCompact = true }) {
  const { mainWindow, mainView } = m._state();
  const wc = mainView.webContents;
  const page = await wc.executeJavaScript(`({
    inner: innerHeight,
    scroll: document.documentElement.scrollHeight,
    barBottom: Math.round(document.getElementById('bar').getBoundingClientRect().bottom),
    gutter: innerWidth - document.documentElement.clientWidth,
    inbox: (() => { const r = document.getElementById('inbox').getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), bottom: Math.round(r.bottom),
        radius: getComputedStyle(document.getElementById('inbox')).borderTopLeftRadius }; })(),
    convoRight: Math.round(document.getElementById('convo').getBoundingClientRect().right),
    convoBottom: Math.round(document.getElementById('convo').getBoundingClientRect().bottom),
    composerBottom: Math.round(document.getElementById('composer').getBoundingClientRect().bottom),
    threadRadius: getComputedStyle(document.getElementById('thread')).borderBottomLeftRadius,
    width: document.documentElement.clientWidth,
  })`);
  const view = mainView.getBounds();
  const content = mainWindow.getContentBounds();

  assert.ok(page.scroll <= page.inner, `${label}: page overflows window (outer scrollbar)`);
  assert.strictEqual(page.gutter, 0, `${label}: empty page-scrollbar strip on the right`);
  assert.strictEqual(view.width, content.width, `${label}: view not as wide as window`);
  assert.strictEqual(view.y + view.height, content.height, `${label}: view bottom not at window bottom`);
  if (expectCompact) {
    assert.strictEqual(page.inbox.radius, '0px', `${label}: chat panel still has rounded corners`);
    assert.strictEqual(page.inbox.top, page.barBottom, `${label}: gap above the chat panel`);
    assert.strictEqual(page.inbox.left, 57, `${label}: gap left of the chat panel (rail 56px + 1px divider)`);
    assert.strictEqual(page.inbox.bottom, page.inner, `${label}: gap below the chat panel`);
    assert.strictEqual(page.convoRight, page.width, `${label}: gap right of the conversation panel`);
    assert.strictEqual(page.convoBottom, page.inner, `${label}: gap below the conversation panel`);
    assert.strictEqual(page.composerBottom, page.inner, `${label}: gap below the message composer`);
    assert.strictEqual(page.threadRadius, '0px', `${label}: chat area still has rounded corners`);
  } else {
    assert.strictEqual(page.inbox.radius, '12px', `${label}: original rounded corners not restored`);
    assert.ok(page.inbox.top > page.barBottom, `${label}: original spacing not restored`);
    assert.ok(page.convoBottom < page.inner, `${label}: original bottom spacing not restored`);
    assert.strictEqual(page.threadRadius, '12px', `${label}: chat area corners not restored`);
  }
  if (expectHidden) {
    const hiddenPx = Math.round(page.barBottom * wc.getZoomFactor());
    assert.ok(Math.abs(view.y + hiddenPx) <= 1, `${label}: top bar not fully out of view`);
  } else {
    assert.strictEqual(view.y, 0, `${label}: view should not be offset`);
  }
  console.log(`ok  ${label}`, JSON.stringify({ view, page }));

  if (process.env.SCREENSHOT_DIR) {
    execSync(`import -window root "${path.join(process.env.SCREENSHOT_DIR, label.replace(/\W+/g, '-') + '.png')}"`);
  }
}

// Layout is applied asynchronously (IPC + next frame), and CI runners are slower
// and may throttle frames, so retry a check for a few seconds before failing.
async function check(label, opts) {
  const deadline = Date.now() + 8000;
  for (;;) {
    try {
      return await checkOnce(label, opts);
    } catch (err) {
      if (Date.now() > deadline) {
        const { mainView } = m._state();
        const diag = await mainView.webContents.executeJavaScript(
          '({ url: location.href, visibility: document.visibilityState, focus: document.hasFocus() })').catch(() => ({}));
        let log = '';
        try { log = fs.readFileSync(path.join(app.getPath('logs'), 'app.log'), 'utf8').trim().split('\n').slice(-10).join('\n'); } catch { /* none */ }
        console.error(`diagnostics: ${JSON.stringify(diag)}\napp.log (last lines):\n${log}`);
        throw err;
      }
      await wait(300);
    }
  }
}

// Load the mock page once any earlier navigation has settled, retrying if a
// late event from that navigation aborts ours.
async function loadMock(wc, url) {
  const settleBy = Date.now() + 15000;
  while (wc.isLoading() && Date.now() < settleBy) await wait(200);
  for (let attempt = 1; ; attempt++) {
    try {
      await wc.loadURL(url);
      if (wc.getURL().startsWith(url)) return;
    } catch (err) {
      if (attempt >= 5) throw err;
    }
    if (attempt >= 5) throw new Error(`mock page did not stay loaded (now at ${wc.getURL()})`);
    await wait(500);
  }
}

async function expectUnread(label, count, how) {
  const deadline = Date.now() + 6000;
  for (;;) {
    const st = m._state();
    if (st.unread === count && st.unreadHow === how) {
      console.log(`ok  ${label}`);
      return;
    }
    if (Date.now() > deadline) {
      throw new assert.AssertionError({ message: `${label}: badge ${st.unread} via ${st.unreadHow}, expected ${count} via ${how}` });
    }
    await wait(200);
  }
}

async function checkHttpsClientHints(wc) {
  const https = require('node:https');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-tls-'));
  try {
    execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout "${dir}/key.pem" -out "${dir}/cert.pem" ` +
      '-days 1 -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1"', { stdio: 'ignore' });
  } catch {
    console.log('skip HTTPS client-hint headers (openssl not available)');
    return;
  }
  let seen = null;
  const tls = https.createServer(
    { key: fs.readFileSync(`${dir}/key.pem`), cert: fs.readFileSync(`${dir}/cert.pem`) },
    (req, res) => { seen = req.headers; res.end('<title>tls</title>ok'); },
  );
  await new Promise((r) => tls.listen(0, '127.0.0.1', r));
  const ses = session.fromPartition('persist:messenger');
  ses.setCertificateVerifyProc((req, cb) => cb(req.hostname === '127.0.0.1' ? 0 : -3));
  try {
    const back = wc.getURL();
    await wc.loadURL(`https://127.0.0.1:${tls.address().port}/messages/hints`);
    assert.ok(seen, 'HTTPS request not received');
    assert.match(seen['sec-ch-ua'] || '', /"Google Chrome";v="\d+"/, 'request: Sec-CH-UA missing or not Chrome');
    assert.strictEqual(seen['sec-ch-ua-mobile'], '?0', 'request: Sec-CH-UA-Mobile');
    assert.match(seen['sec-ch-ua-platform'] || '', /^"(macOS|Linux|Windows)"$/, 'request: Sec-CH-UA-Platform');
    console.log('ok  HTTPS requests carry Chrome client-hint headers');
    await loadMock(wc, back);
  } finally {
    ses.setCertificateVerifyProc(null);
    tls.close();
  }
}

server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}/messages/`;
  app.whenReady().then(async () => {
    try {
      await wait(1500);
      const s = m._state();
      s.settings.focusMode = true;
      await loadMock(s.mainView.webContents, url);
      await wait(1500);
      await check('header hidden', { expectHidden: true });

      s.mainWindow.setSize(560, 800);
      await wait(1000);
      await check('narrow window', { expectHidden: true });

      s.mainView.webContents.setZoomLevel(1);
      s.mainView.webContents.emit('zoom-changed');
      await wait(1000);
      await check('zoom 120%', { expectHidden: true });

      m.setCompact(false);
      await wait(800);
      await check('compact off', { expectHidden: true, expectCompact: false });

      m.setCompact(true);
      s.mainView.webContents.setZoomLevel(0);
      s.settings.focusMode = false;
      s.mainView.webContents.emit('zoom-changed');
      await wait(1000);
      await check('header shown', { expectHidden: false });

      // Incoming call: Facebook dims the page and shows a rounded dialog in a
      // fixed overlay. Compact Layout must leave it exactly as drawn.
      const dialogStyle = 'position:relative;width:360px;height:420px;border-radius:12px;background:#242526;margin:8px;' +
        'display:flex;flex-direction:column;justify-content:flex-end;padding:16px';
      const layerStyle = 'position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;padding:20px';
      await s.mainView.webContents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend',
        '<div id="call-layer" style="${layerStyle}"><div style="position:absolute;inset:0;background:rgba(0,0,0,.6)"></div>' +
        '<div role="dialog" aria-modal="true" id="call" style="${dialogStyle}"><div style="display:flex;gap:12px;justify-content:center">' +
        '<button id="decline">Decline</button><button id="accept">Accept</button></div></div></div>'); 1`);
      await wait(2500); // several compact passes
      const call = await s.mainView.webContents.executeJavaScript(`(() => {
        const a = document.getElementById('accept').getBoundingClientRect();
        const hit = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2);
        return { dialog: document.getElementById('call').getAttribute('style'), layer: document.getElementById('call-layer').getAttribute('style'),
          acceptVisible: a.top >= 0 && a.bottom <= innerHeight, acceptHit: hit && hit.id,
          inboxRadius: getComputedStyle(document.getElementById('inbox')).borderTopLeftRadius };
      })()`);
      assert.strictEqual(call.dialog, dialogStyle, 'call dialog was restyled');
      assert.strictEqual(call.layer, layerStyle, 'call overlay was restyled');
      assert.ok(call.acceptVisible, 'Accept button is outside the window');
      assert.strictEqual(call.acceptHit, 'accept', 'Accept button is covered or not clickable');
      assert.strictEqual(call.inboxRadius, '0px', 'chat panels lost Compact Layout while the dialog was open');
      await s.mainView.webContents.executeJavaScript(`document.getElementById('call-layer').remove(); 1`);
      console.log('ok  incoming-call dialog left untouched and clickable');

      // Client hints as seen by the page and by the server.
      const hints = await s.mainView.webContents.executeJavaScript(`(async () => ({
        brands: navigator.userAgentData.brands.map((b) => b.brand),
        full: (await navigator.userAgentData.getHighEntropyValues(['fullVersionList'])).fullVersionList.map((b) => b.brand),
        mobile: navigator.userAgentData.mobile,
      }))()`);
      assert.ok(hints.brands.includes('Google Chrome'), 'page: userAgentData.brands lacks Google Chrome: ' + hints.brands);
      assert.ok(hints.full.includes('Google Chrome'), 'page: fullVersionList lacks Google Chrome: ' + hints.full);
      assert.strictEqual(hints.mobile, false);
      console.log('ok  page client hints report Google Chrome');

      // Request headers: Chromium only sends client hints over HTTPS, so check
      // them against a local HTTPS server (needs openssl; skipped without it).
      await checkHttpsClientHints(s.mainView.webContents);

      // A call window: Facebook opens an empty popup and then loads the call
      // into it. It must open in the app, with the same Chrome client hints.
      const before = BrowserWindow.getAllWindows().length;
      await s.mainView.webContents.executeJavaScript(`window.open('', 'call', 'width=800,height=600'); 1`, true);
      let callWin = null;
      for (let i = 0; i < 25 && !callWin; i++) {
        await wait(200);
        callWin = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Messenger Call' || BrowserWindow.getAllWindows().length > before && w.webContents && w.webContents.getURL() === 'about:blank');
      }
      assert.ok(callWin, 'call popup did not open as an in-app window');
      await callWin.webContents.loadURL(url);
      const callBrands = await callWin.webContents.executeJavaScript('navigator.userAgentData.brands.map((b) => b.brand)');
      assert.ok(callBrands.includes('Google Chrome'), 'call window: userAgentData lacks Google Chrome');
      callWin.destroy();
      console.log('ok  call popup opens in the app with Chrome client hints');

      // Dock badge: unread chats only, not general Facebook notifications.
      const page = (js) => s.mainView.webContents.executeJavaScript(js);
      await expectUnread('badge: 2 notifications, no unread chats', 0, 'title-minus-notifications');

      await page(`document.getElementById('chat3').insertAdjacentHTML('afterbegin', '<span class="sr">Unread message:</span>')`);
      await expectUnread('badge: one chat marked unread (screen-reader text)', 1, 'chat-list');

      await page(`document.getElementById('chat5').insertAdjacentHTML('beforeend', '<div role="button" aria-label="Mark as read"></div>')`);
      await expectUnread('badge: second chat marked unread ("Mark as read" control)', 2, 'chat-list');

      await page(`document.querySelectorAll('#list .sr, #list [aria-label]').forEach((e) => e.remove()); document.title = '(3) Messenger | Facebook'`);
      await expectUnread('badge: title 3 minus bell 2', 1, 'title-minus-notifications');

      await page(`document.getElementById('bell-wrap').remove(); document.title = '(4) Facebook'`);
      await expectUnread('badge: no bell found, falls back to title', 4, 'title-only');

      console.log('all smoke tests passed');
      app.exit(0);
    } catch (err) {
      console.error('FAIL', err.message);
      app.exit(1);
    }
  });
});
