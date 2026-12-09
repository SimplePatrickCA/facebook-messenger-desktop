# Building and releasing

## Requirements

- Node.js 20 or newer
- macOS or Linux. Builds for both Mac architectures can be made on either. A `.dmg` needs macOS. Releases are normally built by GitHub Actions, so you don't need a Mac to publish one.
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

## Releasing (GitHub Actions)

Two workflows live in `.github/workflows/`:

| Workflow | Runs on | What it does |
|---|---|---|
| `ci.yml` | every push to `main` and every pull request | Smoke tests on Ubuntu under a virtual display |
| `release.yml` | pushing a `v*` tag, or **Run workflow** by hand | Tests, then builds both Mac versions on a macOS runner, signs them, and publishes a GitHub release |

To cut a release:

1. Bump `version` in `package.json` and add a `## <version>` section to `CHANGELOG.md`.
2. Commit, then tag and push:

   ```sh
   git tag v1.2.3
   git push origin main v1.2.3
   ```

3. `release.yml` checks that the tag matches `package.json`, then builds and publishes the release. The release notes are the download table plus your CHANGELOG section.

Running **Actions → Release → Run workflow** by hand builds everything and attaches the files to the run as an artifact, without publishing a release. Use it to try a build before tagging.

### Release assets

Each architecture is a separate download, so nobody installs the wrong one:

| File | For |
|---|---|
| `Messenger-Desktop-AppleSilicon.dmg` / `.zip` | Apple Silicon Macs (M1 and newer), arm64 only |
| `Messenger-Desktop-Intel.dmg` / `.zip` | Intel Macs, x86_64 only |
| `SHA256SUMS.txt` | Checksums |

The file names have no version number on purpose. That lets the README link to `releases/latest/download/<file>`, which always gets the newest release. `scripts/package-mac.sh` checks each binary's CPU architecture before packaging, so a mix-up fails the build instead of shipping.

## Building by hand

```sh
npm run build:mac
```

This runs electron-builder for both architectures (`dist/mac-arm64/` and `dist/mac/`), then `scripts/package-mac.sh` signs and packages them into `release/`:

- **On macOS:** it ad-hoc signs with `codesign`, builds DMGs with `hdiutil` and zips with `ditto`.
- **On Linux:** it ad-hoc signs with [`rcodesign`](https://github.com/indygreg/apple-platform-rs) (`cargo install apple-codesign`) and builds the zips only. DMGs need macOS.

`npm run dist` (electron-builder's own unsigned zips) also still works. Its output won't launch on Apple Silicon until it's signed.

### Why signing matters

The app isn't notarized (that needs a paid Apple Developer ID). It does need at least an **ad-hoc** signature: Apple Silicon refuses to launch an arm64 app with a missing or broken signature, and packaging modifies Electron's original one. `package-mac.sh` takes care of this. To re-sign an installed copy by hand:

```sh
codesign --force --deep --sign - "/Applications/Messenger Desktop.app"
```

## Icon

The icon is an original design (a chat bubble on a dark rounded square), not Meta's logo. To change it, edit `build/icon.svg`, then run:

```sh
python3 build/make-icns.py
```

This writes `build/icon.icns` (all macOS sizes) and `build/icon.png` (1024 px). No macOS tools are needed.
