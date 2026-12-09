'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Tiny bridge so notification clicks in the page can bring the window forward.
contextBridge.exposeInMainWorld('messengerDesktop', {
  focus: () => ipcRenderer.send('md:focus'),
});

// Report the height of Facebook's top bar on the Messages page so the main
// process can slide it out of view. We only read the DOM, never restyle it.
(() => {
  if (window.top !== window) return; // main frame only

  let last = '';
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

  function report(force) {
    queued = false;
    const m = measure();
    const key = m.px + m.how;
    if (force || key !== last) {
      last = key;
      ipcRenderer.send('md:header-height', m.px, m.how);
    }
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => report(false));
  }

  window.addEventListener('DOMContentLoaded', () => {
    report(true);
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  });
  // Resize also fires on zoom changes; always re-send so the offset tracks the zoom.
  window.addEventListener('resize', () => requestAnimationFrame(() => report(true)));
  window.addEventListener('popstate', schedule);
  setInterval(schedule, 2000); // backstop for client-side route changes
})();
