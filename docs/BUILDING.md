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

The tests never contact Facebook: they block Facebook and Meta hosts in the app's session before it starts, so they behave the same locally and on CI runners (where Facebook is reachable). Login, real notifications and the real dock badge still need a manual check on a Mac.

## Building by hand

```sh
npm run build:mac
```

This runs electron-builder for both architectures (`dist/mac-arm64/` and `dist/mac/`), then `scripts/package-mac.sh` signs and packages them into `release/`:

- **On macOS:** it ad-hoc signs with `codesign`, builds DMGs with `hdiutil` and zips with `ditto`.
- **On Linux:** it ad-hoc signs with [`rcodesign`](https://github.com/indygreg/apple-platform-rs) (`cargo install apple-codesign`) and builds the zips only. DMGs need macOS.

## CI

`.github/workflows/ci.yml` runs on every push to `main` and every pull request, on Ubuntu:

1. `npm run lint`: ESLint (`eslint.config.js`: recommended rules plus no unused variables, `const` over `let` where possible, no `var`, strict equality)
2. `shellcheck scripts/*.sh`
3. The smoke tests, under a virtual display (`xvfb-run`)

Run the same checks locally with `npm run lint`, `shellcheck scripts/*.sh` and `npm test`.

## Releasing

Releases are driven by the version in `package.json`. `.github/workflows/release.yml` runs on every push to `main`:

1. Bump `version` in `package.json` and add a `## <version>` section to `CHANGELOG.md`.
2. Commit and push to `main`.

That's it. The workflow sees there's no GitHub release for `v<version>` yet. It runs lint and tests, builds both versions on a macOS runner, signs them, and makes the DMGs and zips. It then publishes the release, which also creates the `v<version>` tag on that commit. The notes come from `scripts/release-notes.sh`: a download table plus your CHANGELOG section. If that section is missing, the run fails before building.

Pushes that don't change the version find the release already there and do nothing, so ordinary commits never release anything. Only one release run happens at a time.

Other ways to trigger it:

- **Push a tag by hand** (`git tag v1.2.3 && git push origin v1.2.3`). This works the same way, as a fallback. The tag must match `package.json`.
- **Actions → Release → Run workflow.** This builds everything and attaches the files to the run as an artifact. Tick **publish** to also release the version if it hasn't been released yet.

**Without CI:** run `npm run build:mac` and generate the notes yourself, then publish:

```sh
scripts/release-notes.sh 1.2.3 > notes.md        # add --with-dmg if you built on a Mac
gh release create v1.2.3 release/* --title "Facebook Messenger v1.2.3" --notes-file notes.md
```

### Release assets

Each architecture is a separate download, so nobody installs the wrong one:

| File | For |
|---|---|
| `Facebook-Messenger-AppleSilicon.dmg` / `.zip` | Apple Silicon Macs (M1 and newer), arm64 only |
| `Facebook-Messenger-Intel.dmg` / `.zip` | Intel Macs, x86_64 only |
| `SHA256SUMS.txt` | Checksums |

The file names have no version number on purpose. That lets the README link to `releases/latest/download/<file>`, which always gets the newest release. Keep these names if you ever upload by hand. DMGs are only made on macOS; builds made on Linux are zip-only. `scripts/package-mac.sh` checks each binary's CPU architecture before packaging, so a mix-up fails the build instead of shipping.

### Why signing matters

The app isn't notarized (that needs a paid Apple Developer ID). It does need at least an **ad-hoc** signature: Apple Silicon refuses to launch an arm64 app with a missing or broken signature, and packaging modifies Electron's original one. `package-mac.sh` takes care of this. To re-sign an installed copy by hand:

```sh
codesign --force --deep --sign - "/Applications/Facebook Messenger.app"
```

## Dependencies

- **Electron** is pinned to an exact version. This app is a browser shell, so update it regularly for Chromium security fixes (`npm install --save-dev --save-exact electron@<version>`), then run `npm test`.
- `package.json` has an `overrides` entry forcing `tar` 8 inside electron-builder, which still depends on tar 7, to pick up security fixes. Builds have been verified with it. If a future electron-builder breaks with it, remove the override.
- `npm audit --omit=dev` (what ships in the app) should report 0 vulnerabilities. The remaining moderate findings are in electron-builder's build-time tooling, and npm's only "fix" for them is downgrading electron-builder.

## Icon

The icon is an original design (a white chat bubble with typing dots on a Facebook-blue rounded square, using Facebook's palette: `#1877F2`, white, `#F0F2F5`). It deliberately isn't Meta's "f" or Messenger lightning-bolt logo. To change it, edit `build/icon.svg`, then run:

```sh
python3 build/make-icns.py
```

This writes `build/icon.icns` with all macOS sizes. No macOS tools are needed.
