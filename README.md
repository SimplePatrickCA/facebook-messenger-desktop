# Facebook Messenger for Mac (unofficial)

An unofficial macOS app for Facebook Messenger: chats only, in its own window, like messenger.com used to be. It has a dock icon, an unread badge and native notifications.

Meta discontinued the official Messenger desktop app in December 2025 and retired messenger.com in April 2026. Web messaging now lives at **facebook.com/messages**, so this app loads that page. It is not affiliated with or endorsed by Meta.

## Download

Pick the build that matches your Mac. Not sure which you have? Apple menu → **About This Mac**: **Chip: Apple M…** means Apple Silicon, **Processor: Intel** means Intel.

| Your Mac | Installer | Zip |
|---|---|---|
| **Apple Silicon** (M1 and newer, 2020+) | [Facebook-Messenger-AppleSilicon.dmg](https://github.com/SimplePatrickCA/facebook-messenger-desktop/releases/latest/download/Facebook-Messenger-AppleSilicon.dmg) | [zip](https://github.com/SimplePatrickCA/facebook-messenger-desktop/releases/latest/download/Facebook-Messenger-AppleSilicon.zip) |
| **Intel** (older Macs) | [Facebook-Messenger-Intel.dmg](https://github.com/SimplePatrickCA/facebook-messenger-desktop/releases/latest/download/Facebook-Messenger-Intel.dmg) | [zip](https://github.com/SimplePatrickCA/facebook-messenger-desktop/releases/latest/download/Facebook-Messenger-Intel.zip) |

These links always point at the latest release. Older versions are on the [Releases](https://github.com/SimplePatrickCA/facebook-messenger-desktop/releases) page.

## Install

1. Open the `.dmg` and drag **Facebook Messenger** into **Applications**. If you downloaded the zip, unzip it and move the app into `/Applications`.
2. The app is ad-hoc signed but not notarized, so Gatekeeper blocks the first launch. Clear the download quarantine flag once:

   ```sh
   xattr -dr com.apple.quarantine "/Applications/Facebook Messenger.app"
   ```

   Or open it, dismiss the warning, then go to **System Settings → Privacy & Security** and click **Open Anyway**.
3. Log in with your Facebook account. The session is kept in the app's own storage and is separate from your browser.

If macOS says the app "is damaged", you probably have the wrong build for your Mac, or the signature got stripped. Check that the build matches your chip, then re-sign it locally:

```sh
codesign --force --deep --sign - "/Applications/Facebook Messenger.app"
```

## Features

- Opens straight to your chats. After you log in, it sends you back to Messages instead of the news feed.
- Native macOS notifications for new messages. Clicking one brings the window forward.
- Unread chat count on the dock icon (messages only, not general Facebook notifications). The icon also bounces when a new message arrives while the app is in the background.
- Closing the window hides it but keeps the app running, so notifications keep coming (the usual macOS behaviour). Quit with ⌘Q.
- Voice and video calls, including camera, microphone and screen sharing. macOS asks for each permission the first time.
- Links to other sites open in your default browser. Facebook's `l.facebook.com` tracking redirect is stripped first.
- **Compact Layout** (⇧⌘L): Facebook's padded, rounded panels are squared off and fill the window edge to edge. It's on by default; turn it off in the View menu for Facebook's original look.
- **Chats only.** Facebook's news feed, Marketplace, profiles, Groups and other pages can't be opened in the app. The feed sends you back to chats, and anything else opens in your browser.
- **Hide Facebook Header** (⇧⌘H): Facebook's blue top bar (with its links to the feed, Marketplace and so on) is slid just out of view, so the window shows only Messenger. The page still fits the window edge to edge and resizes with it. It's on by default and can be turned off from the View menu.
- Spell-check with suggestions, plus a right-click menu for copying links and images and saving images.
- Downloads go straight to `~/Downloads`.
- Remembers window size, position and zoom level. Can be set to open at login (app menu → Open at Login).
- **Log Out and Clear Data…** in the app menu wipes this app's cookies and cache.

### Shortcuts

| Shortcut | Action |
|---|---|
| ⌘1 | Go to chats |
| ⌘[ / ⌘] | Back / forward |
| ⌘R | Reload |
| ⌘+ / ⌘− / ⌘0 | Zoom in / out / reset |
| ⇧⌘H | Toggle Facebook header |
| ⇧⌘L | Toggle compact layout |
| ⇧⌘O | Open current page in browser |
| ⇧⌘C | Copy current URL |
| ⌥⌘I | Developer tools |

## Development

You need Node.js 20 or newer.

```sh
npm install
npm start           # run the app from source
npm run lint        # ESLint
npm test            # smoke tests (URL rules + window layout against a mock page)
npm run build:mac   # signed Apple Silicon + Intel downloads in release/ (zips; DMGs too on a Mac)
```

Every push and pull request runs lint and tests on GitHub Actions. To release, bump the version in `package.json`, add a CHANGELOG entry and push to `main`: the release is built and published automatically (see [docs/BUILDING.md](docs/BUILDING.md#releasing)).

## Documentation

- [docs/BUILDING.md](docs/BUILDING.md): building, signing, CI and releasing
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the app works and where each feature lives in the code
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md): Gatekeeper, permissions, layout and login problems
- [CHANGELOG.md](CHANGELOG.md)

## Project layout

```
src/main.js        app: window, menus, notifications, badge, link rules, permissions
src/preload.js     notification-click bridge, top-bar measurement, Compact Layout
build/             icon.svg (source), icon.icns (generated), make-icns.py
test/smoke.js      smoke tests; test/mock/ is a stand-in for facebook.com/messages
scripts/           package-mac.sh (sign + package per architecture), release-notes.sh
.github/workflows/ ci.yml (lint + test on every push/PR), release.yml (build + publish when the version changes)
eslint.config.js   lint rules
docs/              documentation
```

## Notes

- This uses Chromium (via Electron), so expect around 250 MB on disk and a similar memory footprint to a browser tab.
- No auto-update. Download or build a new version to update.
- No data leaves your machine except your normal traffic to Facebook.
- "Facebook" and "Messenger" are trademarks of Meta Platforms, Inc. This project uses its own icon (in Facebook's colours, but not Meta's logos) and isn't affiliated with Meta.

## License

[MIT](LICENSE)
