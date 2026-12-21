# Troubleshooting

## "Facebook Messenger can't be opened" / "unidentified developer"

The app isn't notarized. Clear the download quarantine flag once:

```sh
xattr -dr com.apple.quarantine "/Applications/Facebook Messenger.app"
```

Or try to open it, then go to **System Settings → Privacy & Security** and click **Open Anyway**.

## "Facebook Messenger is damaged and can't be opened"

First check that you downloaded the build for your Mac: **AppleSilicon** for M-series chips, **Intel** for Intel Macs (Apple menu → About This Mac). An Intel build will still run on Apple Silicon through Rosetta, but an Apple Silicon build won't run on an Intel Mac at all.

On Apple Silicon this message can also mean the code signature is missing or broken. Re-sign it locally:

```sh
codesign --force --deep --sign - "/Applications/Facebook Messenger.app"
xattr -dr com.apple.quarantine "/Applications/Facebook Messenger.app"
```

## Two scrollbars, or the page doesn't fit the window

The app is built to fit Facebook's page to the window exactly. If you still see a second scrollbar or a gap:

1. Press **⇧⌘H** to turn off Hide Facebook Header.
2. If the problem goes away, the top-bar detection is misjudging Facebook's current layout. If it stays, it's Facebook's own page (it would look the same in Chrome at that window size).

Either way, a screenshot and the window size help when you report it. Also include the `header bar:` lines from `app.log` (**Help → Open Logs Folder**), which say how the bar was detected. The relevant code is described under "Hide Facebook Header" in [ARCHITECTURE.md](ARCHITECTURE.md).

## Layout looks broken or panels are cut off

Press **⇧⌘L** to turn off Compact Layout. If that fixes it, a Facebook update has changed how its panels are built. Send the `compact layout:` lines from `app.log` (**Help → Open Logs Folder**) with a screenshot. If the page doesn't fit the window, see the next section too.

## No notifications

- Check **System Settings → Notifications → Facebook Messenger** and make sure notifications are allowed.
- Focus modes and Do Not Disturb suppress them.
- Facebook needs its own notification setting on too. In the Messages page, check the chat settings (gear or ⋯ menu) for desktop notifications or sounds.
- Closing the window is fine, because the app keeps running. Quitting (⌘Q) stops notifications.

## Dock badge count is wrong or missing

The badge counts unread chats, not general Facebook notifications. Facebook doesn't label its page for apps, so the count is worked out from the chat list and the notifications bell, and a Facebook update can throw it off. Go to **Help → Open Logs Folder** and look for the latest `unread badge:` line in `app.log`. It shows the method used and the numbers: the title's total, the bell, and how many chat rows were found. No names or messages are logged.

- `via title-only` means the app couldn't find the notifications bell or any unread markers, so general notifications are counted again. Send that line and it can be fixed.
- `via chat-list` with a wrong number means the unread markers on chat rows have changed.

## Calls don't work

If the screen dims for an incoming call but no Answer/Decline box appears, press **⇧⌘L** (Compact Layout) and **⇧⌘H** (Hide Facebook Header) to turn both off, then try again. If the box shows up, the layout code is interfering with Facebook's call overlay; please report it.

Otherwise, go to **Help → Open Logs Folder** and check `app.log` after trying a call:

- **`popup call:` / `call window:` lines** mean the call window opened in the app. If there are none, and `navigation.log` shows a call address that went to the browser, send that line.
- **`permission media (…): DENIED by macOS privacy settings`** means macOS blocked the camera or microphone. See the next section.
- **Facebook says your browser isn't supported**, with no `DENIED` line: Facebook's browser check has changed. Send the log lines and the exact message.

## Camera, microphone or screen sharing doesn't work

Check **System Settings → Privacy & Security → Camera / Microphone / Screen & System Audio Recording** and allow Facebook Messenger. Restart the app after changing screen-recording permission.

If it's already allowed there but still blocked, the permission is probably stale. The app is ad-hoc signed, so every new version has a different signature, and macOS can keep an old grant that no longer matches the app. Reset it, then start a call again and allow access when asked:

```sh
tccutil reset Camera local.patrick.messenger-desktop
tccutil reset Microphone local.patrick.messenger-desktop
tccutil reset ScreenCapture local.patrick.messenger-desktop
```

## Login or MFA opens in the browser

Every page you reach during login, including after entering an MFA code, should stay in the app. If one opens in your browser anyway, your login has usually still gone through in the app. Press **⌘1** (Go → Chats) to get to your chats.

If a Facebook page still opens in your browser when it shouldn't:

1. Go to **Help → Open Logs Folder** and open `navigation.log`. Every Facebook page sent to the browser is listed with the page it came from. Only the address is logged, never the query string.
2. Add the path to `INTERNAL_PATHS` (or `AUTH_PATHS` for login steps) in `src/main.js`, or open an issue with the log line.

## The Dock still shows the old icon

macOS caches app icons. Remove the app from the Dock, then run `killall Dock` in Terminal and add it again. If Finder still shows the old icon, run `touch "/Applications/Facebook Messenger.app"`.

## Start fresh

App menu → **Log Out and Clear Data…** clears the login, cookies and cache. To also reset window size, zoom and settings, quit the app and delete:

```
~/Library/Application Support/Facebook Messenger
```

## A Facebook page I want opens in the browser

That's deliberate: the app is chats only, like messenger.com. Only Messages, login and calls stay in the app. Use **⇧⌘O** to open the current page in your browser, or add the path to `INTERNAL_PATHS` if you want it in the app.
