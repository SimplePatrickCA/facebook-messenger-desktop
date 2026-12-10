#!/usr/bin/env bash
# Sign and package the unpacked apps from `electron-builder --mac dir --arm64 --x64`
# into separate Apple Silicon and Intel downloads:
#
#   release/Facebook-Messenger-AppleSilicon.dmg   release/Facebook-Messenger-AppleSilicon.zip
#   release/Facebook-Messenger-Intel.dmg          release/Facebook-Messenger-Intel.zip
#   release/SHA256SUMS.txt
#
# Asset names carry no version on purpose, so the README can link to
# https://github.com/<owner>/<repo>/releases/latest/download/<name> permanently.
#
# On macOS: ad-hoc signs with codesign, builds DMGs with hdiutil and zips with ditto.
# On Linux: ad-hoc signs with rcodesign (cargo install apple-codesign) and builds zips only.
set -euo pipefail

cd "$(dirname "$0")/.."
APP_NAME="Facebook Messenger"
OUT=release
rm -rf "$OUT"
mkdir -p "$OUT"

# electron-builder output folder -> download label -> expected CPU architecture
TARGETS=(
  "dist/mac-arm64|AppleSilicon|arm64"
  "dist/mac|Intel|x86_64"
)

check_arch() { # <binary> <expected arch>
  local bin=$1 want=$2 got
  if command -v lipo >/dev/null; then
    got=$(lipo -archs "$bin")
  else
    case "$(file -b "$bin")" in
      *arm64*) got=arm64 ;;
      *x86_64*) got=x86_64 ;;
      *) got=unknown ;;
    esac
  fi
  if [[ "$got" != "$want" ]]; then
    echo "error: $bin is '$got', expected '$want'" >&2
    exit 1
  fi
}

for t in "${TARGETS[@]}"; do
  IFS='|' read -r dir label arch <<<"$t"
  app="$dir/$APP_NAME.app"
  base="$OUT/Facebook-Messenger-$label"
  [[ -d "$app" ]] || { echo "error: $app not found; run electron-builder first" >&2; exit 1; }

  echo "==> $label ($arch)"
  check_arch "$app/Contents/MacOS/$APP_NAME" "$arch"

  # Packaging changes Electron's bundle, so its original signature is invalid.
  # Apple Silicon won't launch an app without a valid signature; ad-hoc is enough.
  if [[ "$(uname)" == "Darwin" ]]; then
    codesign --force --deep --sign - "$app"
    codesign --verify --deep --strict "$app"
    ditto -c -k --keepParent "$app" "$base.zip"

    stage=$(mktemp -d)
    cp -R "$app" "$stage/"
    ln -s /Applications "$stage/Applications"
    for _ in 1 2 3; do # hdiutil is occasionally "busy" on CI runners
      hdiutil create -volname "$APP_NAME" -srcfolder "$stage" -ov -format UDZO "$base.dmg" && break
      sleep 5
    done
    rm -rf "$stage"
    [[ -f "$base.dmg" ]] || { echo "error: DMG creation failed" >&2; exit 1; }
  else
    command -v rcodesign >/dev/null || { echo "error: rcodesign not found (cargo install apple-codesign)" >&2; exit 1; }
    rcodesign sign "$app" >/tmp/rcodesign.log 2>&1 || { tail -20 /tmp/rcodesign.log >&2; exit 1; }
    (cd "$dir" && zip -qry "$OLDPWD/$base.zip" "$APP_NAME.app")
    echo "note: DMG skipped (needs macOS)"
  fi
done

(
  cd "$OUT"
  if command -v shasum >/dev/null; then
    shasum -a 256 Facebook-Messenger-* > SHA256SUMS.txt
  else
    sha256sum Facebook-Messenger-* > SHA256SUMS.txt
  fi
)
ls -lh "$OUT"
