# Changelog

## 1.0.11 (2026-12-21)

- Fixed: incoming calls dimmed the screen but the Answer/Decline box didn't appear. Compact Layout took Facebook's call dialog for a chat panel and squared, stretched and un-padded it and its overlay, which could push it out of view. Dialogs and floating overlays are now never touched.

## 1.0.10 (2026-12-15)

- Fixed: voice and video calls. Facebook only allows calls in browsers it lists (Chrome, Edge, Opera). Besides the user-agent string, it checks "client hints", where Electron reported plain Chromium in the page and sent no client-hint headers at all. The app now reports Google Chrome of the same version in both places, as Chrome does.
- Fixed: call windows Facebook opens at an address the app didn't recognise were sent to the browser. Any window Facebook opens as a popup now opens in the app as a call window, with camera, microphone and screen sharing. Links to other Facebook pages still go to the browser.
- `app.log` records popups, call windows and camera/microphone permission results, to help diagnose calls.

## 1.0.9 (2026-12-10)

- Fixed: the dock badge counted general Facebook notifications (likes, comments, …) as unread messages. The page title's number includes them, so the badge now counts unread chats. It first counts conversations marked unread in the chat list, then falls back to the title's number minus the notifications bell, and only uses the title alone if neither can be read.
- `app.log` records how the badge count was worked out (numbers only, never names or messages).

## 1.0.8 (2026-12-10)

- Electron 45.2.1 → 45.7.0, bringing Chromium security fixes.
- Build tooling security fixes (`cross-spawn`, `tar`). Nothing that ships in the app has known vulnerabilities.

## 1.0.7 (2026-12-09)

- DMG installers for Apple Silicon and Intel, alongside the zips.
- Releases are now built, signed and published by GitHub Actions. Every push is linted (ESLint, ShellCheck) and tested.
- Hide Facebook Header and Compact Layout now re-apply on a timer as well as on screen refresh, so they also catch up while the window is hidden or covered.

## 1.0.6 (2026-12-09)

- New icon colours: the same chat bubble in Facebook's palette (Facebook blue background, white bubble, blue typing dots), replacing the dark navy and teal.

## 1.0.5 (2026-12-09)

- Fixed: Compact Layout left a strip below (and beside) the conversation panel, with rounded corners. Facebook nests a rounded, themed chat area inside the panel, and the app stopped at that inner element. It also gives panels a fixed height, which ended short of the window bottom. The app now handles every panel in the chain, removes margins around them as well as padding, and stretches anything that stops short of the bottom to the window edge.

## 1.0.4 (2026-12-09)

- **Compact Layout** (on by default, View menu or ⇧⌘L): removes the borders, padding and rounded corners around Facebook's chat panels, so the chat list and conversation fill the window edge to edge. A 1px line separates the panels. Turning it off restores Facebook's original look.
- `app.log` records how many panels Compact Layout adjusted.

## 1.0.3 (2026-12-09)

- **Chats only, like messenger.com.** Once you're logged in, Facebook's home page, Marketplace, profiles, Groups and so on can no longer be opened inside the app. Facebook's home or news feed sends you back to chats. Other Facebook pages open in your browser, and the app goes back to the chat you were in. Facebook changes pages without a full reload, so the app now watches those in-page changes too.
- Fixed: Facebook's top bar showed again on the real site. Its `role="banner"` element is a zero-height wrapper around the visible bar, so the measurement found nothing. The app now finds the bar element inside it, and falls back to Facebook's `--header-height` value.
- Fixed: an empty strip down the right edge, left by Facebook forcing a page-level scrollbar. Facebook's own panels keep their scrollbars.
- `~/Library/Logs/Facebook Messenger/app.log` records how the top bar was detected, to help diagnose layout problems.

## 1.0.2 (2026-12-09)

- Fixed: after entering a two-factor (MFA) code, Facebook could redirect to a page the app didn't recognise, which opened in the browser instead of finishing the login in the app. Every Facebook page you reach while logged out, or from inside the login/MFA flow, now stays in the app.
- Facebook pages sent to the browser are now logged (address only, without the query string) to `~/Library/Logs/Facebook Messenger/navigation.log`. Open the folder from **Help → Open Logs Folder**.

## 1.0.1 (2026-12-09)

- Renamed the app from "Messenger Desktop" to "Facebook Messenger". Window and zoom settings carry over automatically. You need to log in once more, because macOS ties the saved login to the app's name.
- Fixed: with Hide Facebook Header on, the page was taller than the window, which gave a second, outer scrollbar and a layout that didn't fit the window. The page's CSS is no longer modified. The web view is now offset so Facebook's top bar sits just above the visible area (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).
- Zoom in, zoom out and actual size now save the zoom level and re-fit the page.
- Added smoke tests (`npm test`) and documentation.
- Separate Apple Silicon and Intel downloads.

## 1.0.0 (2026-11-01)

- First release: macOS wrapper for facebook.com/messages with native notifications, a dock badge, calls, external-link handling, spell-check, downloads, remembered window state and Open at Login.
