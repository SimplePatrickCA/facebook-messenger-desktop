# Architecture

Facebook Messenger is a small Electron app. It has no UI of its own: it hosts `https://www.facebook.com/messages/` in a window and adds the desktop behaviour around it. Messenger.com stopped working for messaging in April 2026 and redirects to that URL.

## Processes and files

| File | Runs in | Role |
|---|---|---|
| `src/main.js` | Main (Node) process | Window, menus, dock badge, link rules, permissions, downloads, settings |
| `src/preload.js` | Facebook's page, isolated world | Exposes `messengerDesktop.focus()` and reports the height of Facebook's top bar |

The page runs with `contextIsolation`, `sandbox` and no Node integration. The only thing the page can reach is `window.messengerDesktop.focus()`.

## Window structure

```
BaseWindow (native macOS window, title bar, traffic lights)
└── WebContentsView (facebook.com, persistent session "persist:messenger")
```

The page lives in a `WebContentsView` rather than a plain `BrowserWindow` so the view can be positioned independently of the window. That is what makes **Hide Facebook Header** work.

### Hide Facebook Header (⇧⌘H)

Hiding the bar with CSS doesn't work: Facebook sizes its content to `100vh` minus the bar, so the page ends up taller than the window and grows a second, outer scrollbar. So the page's layout is never restyled:

1. On `/messages` pages, `preload.js` finds the bar and sends its height in CSS pixels over IPC (`md:header-height`). Facebook's `[role="banner"]` is a zero-height wrapper, so the preload looks inside it for the element that is pinned to the top, nearly full width and 30–120 px tall, and caches that element. If it can't find one, it falls back to Facebook's `--header-height` CSS variable. It re-measures on DOM mutations, resize, zoom and client-side route changes. Each re-measure waits for the next frame, or 200ms if the window isn't painting (hidden, covered or headless). Each change in how the bar was found is written to `app.log`.
2. `layoutView()` in `main.js` turns that into device pixels (`height × zoomFactor`). It then places the view at `y = -offset` and makes it `offset` pixels taller than the window.
3. Facebook lays out for a viewport that is exactly one bar taller than the window. The bar ends up above the visible area and everything else fills the window.

Facebook also forces a page-level scrollbar (`html { overflow-y: scroll }`), which leaves an empty strip down the right edge. Because the page always fits the window, `PAGE_CSS` removes the page scrollbar only. Facebook's own panels keep theirs.

If the bar isn't found, or isn't pinned to the top, or has an implausible height, the offset is 0. The page then simply shows as Facebook draws it. Turning the option off also sets the offset to 0.

### Compact Layout (⇧⌘L)

Facebook draws the chat list and conversation as rounded "cards" inside padded flex wrappers with gaps between them. The class names are obfuscated and change with every Facebook deploy, so `preload.js` finds the cards by shape instead:

1. It probes a grid of points with `document.elementFromPoint`, including one near the bottom, and walks up from each hit to `<body>`. A hit inside a dialog (`role="dialog"`/`alertdialog`, `aria-modal`), or inside a `position: fixed` layer that doesn't hold the chat list, is skipped. Those are overlays such as the incoming-call box, menus and the image viewer, and restyling them can push them out of view. *Every* element on the way that is rounded (radius ≥ 6px), at least 120px wide and 40% of the window tall counts as a panel. Facebook nests panels (a themed chat area inside the conversation panel), and stopping at the first one misses the outer one.
2. For each panel and every ancestor, it removes margins of up to 32px and rounded corners. It also removes padding of up to 32px on the ancestors (a panel's own padding belongs to its content), and turns flex/grid gaps of up to 32px into a 1px hairline. Larger spacing, such as the room reserved for the top bar, is left alone.
3. Facebook gives panels a fixed height (`100vh` minus the spacing that was just removed). Anything in a panel's chain that stops short of the window bottom (by up to 96px) gets `height: calc(100vh - <top>px)`, outermost first, so it keeps tracking the window size.
4. Only inline styles are changed, and every original value is recorded. Turning the option off restores them exactly.

It re-runs on the same triggers as the top-bar measurement, so panels Facebook re-renders are fixed again. The number of panels adjusted is written to `app.log`.

## Navigation rules

`isInternal(url)` decides what stays in the app:

- Stays in the app: `facebook.com` paths for messages, login, checkpoints/2FA, account recovery, consent dialogs and calls. Also other `*.facebook.com` hosts (account centre, etc.), `messenger.com`, `meta.com` auth, and the `fbcdn.net`/`fbsbx.com` CDNs. HTTPS only.
- Opens in the default browser: everything else, including other Facebook pages (profiles, Marketplace, feed).
- `l.facebook.com/l.php?u=…` tracking links are unwrapped by `unwrapLink()` before opening.
- New windows: `popupAction(url, disposition, fromUrl, loggedIn)` decides. Facebook opens calls with `window.open(url, name, 'width=…')`, which arrives with disposition `new-window`, often as an empty window it fills afterwards. Any Facebook/Meta popup of that kind, and any empty popup, opens as an in-app call window, whatever its path, because call URLs change over time. Known call paths (`/groupcall`, `/videocall`, …) also open as call windows. `/messages` links load in the main view. Links with `target=_blank` to other Facebook pages, and all other sites, go to the browser. Inside a call window, every Facebook/Meta navigation stays in the window.
- The login flow is the exception. While logged out (no `c_user` cookie), or when navigating *from* a login/MFA/checkpoint page (`AUTH_PATHS`, or hosts like `accountscenter.facebook.com` and `auth.meta.com`), every Facebook/Meta page stays in the app. Facebook's MFA redirects use paths that change often, so a fixed list would miss some of them. `shouldStayInApp(url, fromUrl, loggedIn)` makes the decision.
- Facebook pages that are sent to the browser get logged to `~/Library/Logs/Facebook Messenger/navigation.log` (origin + path only; the query string can carry tokens). That helps spot pages that should be added to `INTERNAL_PATHS`.
- **Chats only.** Facebook is a single-page app: its header links (home, Marketplace, Groups, …) change the URL with `pushState`, which never fires `will-navigate`. `did-navigate-in-page` and `did-navigate` run `inPageAction(url, loggedIn)`. Once logged in, `/messages`, call and login/checkpoint pages are allowed. `/` and `/home.php` go back to chats. Anything else opens in the browser, and the app returns to the previous chat (or to `/messages/`).
- After login Facebook lands on `/`. If the `c_user` login cookie exists, the app redirects to `/messages/`. The cookie check prevents a redirect loop on the logged-out home page.

## Notifications and badge

- Facebook uses the web `Notification` API. The permission handler grants it to Facebook origins, and Electron shows the notifications natively.
- A small script patches `window.Notification` so that clicking a notification calls `messengerDesktop.focus()`, which shows and focuses the window.
- The dock badge shows unread **chats**. On facebook.com the page title's `(N)` also counts general notifications, so `preload.js` works the count out itself and sends it over IPC (`md:unread`):
  1. **Chat list:** rows linking to `/messages/t/…` that are marked unread, either by an element labelled "unread"/"Mark as read" or by short screen-reader text such as "Unread message:". Message previews that happen to contain the word don't count.
  2. **Title minus notifications:** the title's number minus the number on the Notifications bell in the (hidden) top bar.
  3. **Title only:** the old behaviour, if neither of the above can be read.

  The dock icon bounces when the count goes up while the window isn't focused. Each change in method is written to `app.log` with the numbers involved, never names or message text.
- `backgroundThrottling: false` keeps the page live while the window is hidden, so messages and notifications keep arriving.

## Permissions

Only Facebook/Meta origins get anything, and only these permissions: notifications, camera/microphone (`media`), clipboard, fullscreen, screen capture and speaker selection. For camera and microphone, macOS's own prompt is triggered through `systemPreferences.askForMediaAccess`. Screen sharing uses the macOS system picker (`useSystemPicker`, macOS 15+). The usage strings live in `package.json → build.mac.extendInfo`.

## User agent

Electron's default user agent includes `Electron/x` and the app name, and Facebook may serve a degraded page to it. `cleanUserAgent()` strips every product token except the ones Chrome sends (`Mozilla`, `AppleWebKit`, `Chrome`, `Safari`).

Facebook only offers voice and video calls in browsers it lists (Chrome, Edge, Opera), and also checks **client hints**:

- **Headers.** Once the user agent is overridden, Chromium sends no `Sec-CH-UA*` headers at all, while Chrome sends `Sec-CH-UA`, `Sec-CH-UA-Mobile` and `Sec-CH-UA-Platform` on every HTTPS request. `fixClientHints()`, run from `webRequest.onBeforeSendHeaders`, adds them with Google Chrome's brand list for this Chromium version, and rewrites any brand headers Chromium does send.
- **Page.** `navigator.userAgentData` reports plain "Chromium". `preload.js` replaces it before any page script runs (`contextBridge.executeInMainWorld`) with the same brands, including in `getHighEntropyValues()`. Mobile, platform and the other values pass through unchanged.

The smoke test checks both: the page's `userAgentData`, and the headers a local HTTPS server receives.

## Data on disk

| What | Where |
|---|---|
| Settings (window bounds, zoom, header option) | `~/Library/Application Support/Facebook Messenger/settings.json` |
| Login session, cookies, cache | `~/Library/Application Support/Facebook Messenger/Partitions/messenger/` |
| Downloads | `~/Downloads` (a number is appended to avoid overwriting) |

**Log Out and Clear Data…** in the app menu clears the session partition. Deleting the whole `Facebook Messenger` folder resets everything.

## Things that depend on Facebook's markup

Facebook can change these at any time. If something breaks after a Facebook update, look here first:

- the browser allowlist for calls (Chrome brand in the user agent and client hints): calls (`main.js`, `preload.js`)
- `div[role="banner"]`: the top bar measured for Hide Facebook Header (`preload.js`)
- chat panels being rounded and tall: how Compact Layout finds them (`preload.js`)
- unread markers on chat rows, the Notifications bell's label/badge and the title's `(N)`: the dock badge (`preload.js`)
- URL paths in `INTERNAL_PATHS`, `AUTH_PATHS` and `CALL_PATH` (`main.js`)
