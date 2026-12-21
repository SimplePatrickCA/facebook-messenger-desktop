'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Tiny bridge so notification clicks in the page can bring the window forward.
contextBridge.exposeInMainWorld('messengerDesktop', {
  focus: () => ipcRenderer.send('md:focus'),
});

// Facebook only offers calls in browsers it lists (Chrome, Edge, Opera) and
// checks navigator.userAgentData, where Electron reports plain "Chromium".
// Before any page script runs, make it report the same brands as Google
// Chrome of this Chromium version. The request headers get the same treatment
// in main.js (fixClientHints).
try {
  const full = (process.versions && process.versions.chrome) ||
    ((navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1]) || '0.0.0.0';
  contextBridge.executeInMainWorld({
    args: [full],
    func: (chromeFull) => {
      const desc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgentData');
      if (!desc || !desc.get) return;
      const original = desc.get.call(navigator);
      if (!original) return;
      const major = chromeFull.split('.')[0];
      const brands = Object.freeze([
        Object.freeze({ brand: 'Google Chrome', version: major }),
        Object.freeze({ brand: 'Chromium', version: major }),
        Object.freeze({ brand: 'Not_A Brand', version: '24' }),
      ]);
      const fullVersionList = [
        { brand: 'Google Chrome', version: chromeFull },
        { brand: 'Chromium', version: chromeFull },
        { brand: 'Not_A Brand', version: '24.0.0.0' },
      ];
      const data = Object.create(Object.getPrototypeOf(original), {
        brands: { get: () => brands, enumerable: true },
        mobile: { get: () => original.mobile, enumerable: true },
        platform: { get: () => original.platform, enumerable: true },
        getHighEntropyValues: {
          value: (hints) => original.getHighEntropyValues(hints).then((v) => {
            const out = { ...v, brands: [...brands] };
            if ('fullVersionList' in v || (hints || []).includes('fullVersionList')) out.fullVersionList = fullVersionList;
            if ('uaFullVersion' in v) out.uaFullVersion = chromeFull;
            return out;
          }),
        },
        toJSON: { value: () => ({ brands: [...brands], mobile: original.mobile, platform: original.platform }) },
      });
      Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => data, configurable: true, enumerable: true });
    },
  });
} catch (err) {
  console.error('client hints override failed', err);
}

// Report the height of Facebook's top bar on the Messages page so the main
// process can slide it out of view. We only read the DOM, never restyle it.
(() => {
  if (window.top !== window) return; // main frame only

  let last = '';
  let lastTopPx = 0;
  let queued = false;
  let cachedBar = null; // the element that actually draws the bar

  // A bar pinned to the top of the page, (nearly) full width, of a sane height.
  function isTopBar(el) {
    const r = el.getBoundingClientRect();
    return Math.abs(r.top) <= 1 && r.width >= window.innerWidth * 0.8 && r.height >= 30 && r.height <= 120;
  }

  // Facebook's role="banner" element can be a zero-height wrapper around a
  // fixed-position bar, so look inside it for the element that is the bar.
  function findBar(banner) {
    if (isTopBar(banner)) return banner;
    let best = null;
    let bestBottom = 0;
    for (const el of banner.querySelectorAll('*')) {
      if (!isTopBar(el)) continue;
      const bottom = el.getBoundingClientRect().bottom;
      if (bottom > bestBottom) { best = el; bestBottom = bottom; }
    }
    return best;
  }

  function measure() {
    if (!/^\/messages/.test(location.pathname)) return { px: 0, how: 'not-messages' };
    const banner = document.querySelector('[role="banner"]');
    if (!banner) return { px: 0, how: 'no-banner' };

    if (!cachedBar || !cachedBar.isConnected || !banner.contains(cachedBar) || !isTopBar(cachedBar)) {
      cachedBar = findBar(banner);
    }
    if (cachedBar) return { px: Math.round(cachedBar.getBoundingClientRect().bottom), how: 'bar-element' };

    // Fallback: the height Facebook's own layout reserves for the bar.
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-height'));
    if (v >= 30 && v <= 120) return { px: Math.round(v), how: 'css-variable' };
    return { px: 0, how: 'not-found' };
  }

  // ---------- Unread count for the dock badge ----------
  // On facebook.com the page title's "(N)" counts general notifications as
  // well as messages, so count unread chats instead:
  //   1. chat list: conversation rows marked unread (screen-reader text or a
  //      "Mark as read" control), counted directly
  //   2. title minus the number on the Notifications bell in the top bar
  //   3. the title alone (old behaviour) if neither can be read
  const CHAT_LINK = 'a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"]';
  let lastUnreadKey = '';

  function titleCount() {
    const m = document.title.match(/^\((\d+)\+?\)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  function digitsIn(text) {
    const m = (text || '').match(/\d+/);
    return m ? parseInt(m[0], 10) : null;
  }

  // Number on the Notifications bell, or null if the bell can't be found.
  function notificationCount() {
    const banner = document.querySelector('[role="banner"]');
    if (!banner) return null;
    const bell = [...banner.querySelectorAll('[aria-label]')]
      .find((el) => /notification/i.test(el.getAttribute('aria-label')));
    if (!bell) return null;
    const fromLabel = digitsIn(bell.getAttribute('aria-label'));
    if (fromLabel !== null) return fromLabel;
    // The badge may sit next to the button rather than inside it: look in the
    // closest wrapper that holds no other labelled control.
    for (let el = bell, i = 0; el && el !== banner && i < 4; el = el.parentElement, i++) {
      const labelled = [...el.querySelectorAll('[aria-label]')].filter((x) => x !== bell && !bell.contains(x));
      if (labelled.length) break;
      const n = digitsIn(el.textContent);
      if (n !== null) return n;
    }
    return 0;
  }

  function isUnreadRow(row) {
    if (row.querySelector('[aria-label*="unread" i], [aria-label*="mark as read" i]')) return true;
    // Hidden screen-reader prefix such as "Unread message:" (short text only,
    // so a message preview that mentions "unread" doesn't count).
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (/^\s*unread( messages?)?:?\s*$/i.test(n.nodeValue)) return true;
    }
    return false;
  }

  function chatListUnread() {
    const rows = new Set();
    for (const a of document.querySelectorAll(CHAT_LINK)) {
      if (!a.closest('[role="banner"]')) rows.add(a.closest('[role="row"], [role="listitem"], li') || a);
    }
    let unread = 0;
    for (const row of rows) if (isUnreadRow(row)) unread++;
    return { rows: rows.size, unread };
  }

  function unreadCount() {
    const title = titleCount();
    const list = chatListUnread();
    if (list.unread > 0) return { count: list.unread, how: 'chat-list', title, rows: list.rows };
    const notif = notificationCount();
    if (notif !== null) return { count: Math.max(0, title - notif), how: 'title-minus-notifications', title, notif, rows: list.rows };
    return { count: title, how: 'title-only', title, rows: list.rows };
  }

  function reportUnread() {
    const u = unreadCount();
    const key = `${u.count}|${u.how}`;
    if (key !== lastUnreadKey) {
      lastUnreadKey = key;
      ipcRenderer.send('md:unread', u);
    }
  }

  function report(force) {
    queued = false;
    reportUnread();
    const m = measure();
    lastTopPx = m.px;
    runCompact();
    const key = m.px + m.how;
    if (force || key !== last) {
      last = key;
      ipcRenderer.send('md:header-height', m.px, m.how);
    }
  }

  // Run fn on the next frame, or after 200ms if frames are throttled (hidden
  // or occluded windows, headless CI), whichever comes first. Runs once.
  function soon(fn) {
    let done = false;
    const run = () => { if (!done) { done = true; fn(); } };
    requestAnimationFrame(run);
    setTimeout(run, 200);
  }

  function schedule() {
    if (queued) return;
    queued = true;
    soon(() => report(false));
  }

  // ---------- Compact layout ----------
  // Facebook draws chats as rounded "cards" inside padded wrappers with gaps
  // between them. Class names are obfuscated, so find the cards by shape:
  // probe a few points, walk up to the first large rounded element, then
  // square it off and remove the padding/gaps of the wrappers around it.
  // Only inline styles are touched, and every change is recorded so turning
  // the option off restores the original look exactly.
  let compactOn = false;
  const changed = []; // { el, prop, value, priority } originals to restore
  const MAX_SPACING = 32; // never remove larger spacing (e.g. room reserved for the top bar)

  function setStyle(el, prop, value) {
    const key = prop;
    if (!changed.some((c) => c.el === el && c.prop === key)) {
      changed.push({ el, prop: key, value: el.style.getPropertyValue(key), priority: el.style.getPropertyPriority(key) });
    }
    if (el.style.getPropertyValue(key) !== value || el.style.getPropertyPriority(key) !== 'important') {
      el.style.setProperty(key, value, 'important');
    }
  }

  function isCard(el) {
    const cs = getComputedStyle(el);
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    if (radius < 6 && el.style.getPropertyValue('border-radius') !== '0px') return false;
    const r = el.getBoundingClientRect();
    return r.width >= 120 && r.height >= window.innerHeight * 0.4; // tall panels; narrow ones count too
  }

  // Every panel-like element on the way up from each probe point, not just the
  // first: Facebook nests rounded elements (e.g. a themed chat area inside the
  // conversation panel), and the outer one is the one that leaves the gaps.
  // Dialogs and floating layers (incoming-call box, menus, image viewer) sit
  // above the chats in position:fixed containers. They must never be
  // restyled: squaring and stretching them can push them out of view.
  // The chat layout itself is in normal flow, or inside a fixed container
  // that also holds the chat list.
  function inOverlay(el) {
    if (el.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) return true;
    for (let p = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      if (getComputedStyle(p).position === 'fixed' && !p.querySelector(CHAT_LINK) && !p.contains(document.querySelector(CHAT_LINK))) {
        return true;
      }
    }
    return false;
  }

  function findCards(topPx) {
    const cards = new Set();
    const ys = [topPx + 90, topPx + (window.innerHeight - topPx) / 2, window.innerHeight - 60];
    const xs = [0.12, 0.3, 0.5, 0.7, 0.9].map((f) => window.innerWidth * f);
    for (const y of ys) {
      for (const x of xs) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || inOverlay(hit)) continue; // a dialog or overlay is covering this point
        for (let el = hit; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
          if (isCard(el)) cards.add(el);
        }
      }
    }
    return [...cards];
  }

  function chainFromBody(el) {
    const chain = [];
    for (let p = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) chain.unshift(p);
    return chain; // outermost first
  }

  function compactPass(topPx) {
    if (!compactOn || !/^\/messages/.test(location.pathname)) return 0;
    const cards = findCards(topPx);
    const cardSet = new Set(cards);

    for (const card of cards) {
      for (const el of chainFromBody(card)) {
        const cs = getComputedStyle(el);
        const isPanel = cardSet.has(el);
        for (const side of ['top', 'right', 'bottom', 'left']) {
          // Margins around panels and their wrappers; padding only on wrappers
          // (a panel's own padding belongs to its content).
          const m = parseFloat(cs.getPropertyValue(`margin-${side}`)) || 0;
          if (m > 0 && m <= MAX_SPACING) setStyle(el, `margin-${side}`, '0px');
          if (!isPanel) {
            const pad = parseFloat(cs.getPropertyValue(`padding-${side}`)) || 0;
            if (pad > 0 && pad <= MAX_SPACING) setStyle(el, `padding-${side}`, '0px');
          }
        }
        if (/flex|grid/.test(cs.display)) {
          for (const g of ['row-gap', 'column-gap']) {
            const v = parseFloat(cs.getPropertyValue(g)) || 0;
            if (v > 1 && v <= MAX_SPACING) setStyle(el, g, '1px'); // 1px hairline between panels
          }
        }
        const rad = Math.max(...['top-left', 'top-right', 'bottom-left', 'bottom-right']
          .map((c) => parseFloat(cs.getPropertyValue(`border-${c}-radius`)) || 0));
        if ((rad > 0 && rad <= MAX_SPACING) || isPanel) setStyle(el, 'border-radius', '0px');
      }
    }

    // Facebook sizes panels with a fixed height (100vh minus the spacing we just
    // removed), which leaves a strip at the bottom. Stretch anything in a panel's
    // chain that stops short of the window bottom, outermost first, using a calc
    // so it keeps tracking the window size.
    for (const card of cards) {
      for (const el of chainFromBody(card)) {
        const r = el.getBoundingClientRect();
        const short = window.innerHeight - r.bottom;
        if (short > 0.5 && short <= MAX_SPACING * 3) {
          setStyle(el, 'height', `calc(100vh - ${Math.round(r.top)}px)`);
          setStyle(el, 'max-height', 'none');
        }
      }
    }
    return cards.length;
  }

  function restoreCompact() {
    for (const c of changed.splice(0)) {
      if (c.value) c.el.style.setProperty(c.prop, c.value, c.priority);
      else c.el.style.removeProperty(c.prop);
    }
  }

  let lastCards = -1;
  function runCompact() {
    const n = compactPass(lastTopPx);
    if (n !== lastCards) {
      lastCards = n;
      ipcRenderer.send('md:compact-status', n);
    }
  }

  ipcRenderer.on('md:compact', (_e, on) => {
    compactOn = Boolean(on);
    if (!compactOn) restoreCompact();
    lastCards = -1;
    runCompact();     // apply now if the page is already laid out
    soon(runCompact); // and again once it has painted
  });

  window.addEventListener('DOMContentLoaded', () => {
    report(true);
    runCompact();
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  });
  // Resize also fires on zoom changes; always re-send so the offset tracks the zoom.
  window.addEventListener('resize', () => soon(() => report(true)));
  window.addEventListener('popstate', schedule);
  setInterval(schedule, 2000); // backstop for client-side route changes
})();
