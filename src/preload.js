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

  let last = -1;
  let queued = false;

  function measure() {
    if (!/^\/messages/.test(location.pathname)) return 0;
    const bar = document.querySelector('div[role="banner"]');
    if (!bar) return 0;
    const r = bar.getBoundingClientRect();
    // Only a bar pinned to the very top of the page, of a sane height.
    if (Math.abs(r.top) > 1 || r.height < 30 || r.height > 120 || r.width < window.innerWidth * 0.8) return 0;
    return Math.round(r.bottom);
  }

  function report(force) {
    queued = false;
    const h = measure();
    if (force || h !== last) {
      last = h;
      ipcRenderer.send('md:header-height', h);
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
