# Changelog

## 1.0.1 (2026-12-09)

- Fixed: with Hide Facebook Header on, the page was taller than the window, which gave a second, outer scrollbar and a layout that didn't fit the window. The page's CSS is no longer modified. The web view is now offset so Facebook's top bar sits just above the visible area (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).
- Zoom in, zoom out and actual size now save the zoom level and re-fit the page.
- Added smoke tests (`npm test`) and documentation.
- GitHub Actions: tests on every push. Tagged releases build separate Apple Silicon and Intel downloads (DMG and zip).

## 1.0.0 (2026-11-01)

- First release: macOS wrapper for facebook.com/messages with native notifications, a dock badge, calls, external-link handling, spell-check, downloads, remembered window state and Open at Login.
