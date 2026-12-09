# Building and releasing

## Requirements

- Node.js 20 or newer
- macOS or Linux. Builds for both Mac architectures can be made on either. A `.dmg` needs macOS.
- Optional, to regenerate the icon: `rsvg-convert` (librsvg) and Python 3

## Run from source

```sh
npm install
npm start
```

## Tests

```sh
npm test
```

`test/smoke.js` loads the real main process with a throwaway settings folder and checks:

- the in-app vs. browser URL rules, link unwrapping and the user-agent cleanup
- the window layout against `test/mock/messages/`, a local page that copies Facebook's layout pattern. It checks that the page never overflows the window (no outer scrollbar) and that the top bar is fully out of view with Hide Facebook Header on. It covers a normal window, a narrow window, 120% zoom, and the option turned off.

On headless Linux (for example in CI):

```sh
xvfb-run -a npx electron --no-sandbox test/smoke.js
SCREENSHOT_DIR=/tmp xvfb-run -a npx electron --no-sandbox test/smoke.js   # also saves screenshots (needs ImageMagick)
```

The tests don't contact Facebook. Login, real notifications and the real dock badge still need a manual check on a Mac.

## Build the app

```sh
npm run dist          # dist/Messenger-Desktop-<version>-mac-arm64.zip and -mac-x64.zip
npm run dist:arm64    # Apple Silicon only
npm run dist:x64      # Intel only
npm run dist:dmg      # universal .dmg, macOS only
```

The unpacked apps are in `dist/mac-arm64/` and `dist/mac/`.

## Signing

The app isn't notarized (that needs a paid Apple Developer ID). It does need at least an **ad-hoc** signature: Apple Silicon refuses to launch an arm64 app with a missing or broken signature, and packaging modifies Electron's original one.

On a Mac:

```sh
codesign --force --deep --sign - "dist/mac-arm64/Messenger Desktop.app"
codesign --force --deep --sign - "dist/mac/Messenger Desktop.app"
```

On Linux, use [`rcodesign`](https://github.com/indygreg/apple-platform-rs) (`cargo install apple-codesign`). Running `sign` without a key makes an ad-hoc signature:

```sh
rcodesign sign "dist/mac-arm64/Messenger Desktop.app"
rcodesign sign "dist/mac/Messenger Desktop.app"
```

electron-builder's own zips are created before you sign. Re-zip the signed bundles yourself:

- **macOS:** use `ditto`, which keeps the symlinks inside the Electron framework:

  ```sh
  cd dist/mac-arm64 && ditto -c -k --keepParent "Messenger Desktop.app" ../Messenger-Desktop-<version>-mac-arm64.zip
  ```

- **Linux:** use `zip -ry`, which also keeps the symlinks:

  ```sh
  cd dist/mac-arm64 && zip -qry ../Messenger-Desktop-<version>-mac-arm64.zip "Messenger Desktop.app"
  ```

## Releasing

1. Bump `version` in `package.json` and add an entry to `CHANGELOG.md`.
2. Run `npm test`.
3. Run `npm run dist`, sign both bundles, and re-zip them (see above).
4. Tag and publish the zips as a GitHub release:

   ```sh
   git tag v<version> && git push origin v<version>
   gh release create v<version> dist/Messenger-Desktop-<version>-mac-*.zip --title "v<version>" --notes-file <notes>
   ```

Don't commit build output. `dist/`, zips and `node_modules/` are git-ignored.

## Icon

The icon is an original design (a chat bubble on a dark rounded square), not Meta's logo. To change it, edit `build/icon.svg`, then run:

```sh
python3 build/make-icns.py
```

This writes `build/icon.icns` (all macOS sizes) and `build/icon.png` (1024 px). No macOS tools are needed.
