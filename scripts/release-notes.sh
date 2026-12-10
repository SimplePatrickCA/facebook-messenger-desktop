#!/usr/bin/env bash
# Print GitHub release notes for a version: download table, install steps,
# and that version's CHANGELOG.md section.
#
#   scripts/release-notes.sh 1.0.7 [--with-dmg] > notes.md
set -euo pipefail

cd "$(dirname "$0")/.."
VERSION=${1:?usage: release-notes.sh <version> [--with-dmg]}
WITH_DMG=${2:-}
REPO=SimplePatrickCA/facebook-messenger-desktop
DL="https://github.com/$REPO/releases/download/v$VERSION"

changes=$(awk -v v="$VERSION" '
  $0 ~ "^## " v "( |$)" { on = 1; next }
  on && /^## / { exit }
  on { print }
' CHANGELOG.md | sed -e '/./,$!d' -e "s#](docs/#](https://github.com/$REPO/blob/v$VERSION/docs/#g")

if [[ -z "${changes//[[:space:]]/}" ]]; then
  echo "error: no '## $VERSION' section in CHANGELOG.md" >&2
  exit 1
fi

cat <<NOTES
## Download

Pick the one that matches your Mac. Not sure? Apple menu → **About This Mac**: **Chip: Apple M…** means Apple Silicon, **Processor: Intel** means Intel.

NOTES

if [[ "$WITH_DMG" == "--with-dmg" ]]; then
  cat <<NOTES
| Your Mac | Installer | Zip |
|---|---|---|
| **Apple Silicon** (M1 and newer, 2020+) | [Facebook-Messenger-AppleSilicon.dmg]($DL/Facebook-Messenger-AppleSilicon.dmg) | [zip]($DL/Facebook-Messenger-AppleSilicon.zip) |
| **Intel** (older Macs) | [Facebook-Messenger-Intel.dmg]($DL/Facebook-Messenger-Intel.dmg) | [zip]($DL/Facebook-Messenger-Intel.zip) |

Open the DMG and drag **Facebook Messenger** to Applications (or unzip and move the app there), then run this once, since the app isn't notarized:
NOTES
else
  cat <<NOTES
| Your Mac | Download |
|---|---|
| **Apple Silicon** (M1 and newer, 2020+) | [Facebook-Messenger-AppleSilicon.zip]($DL/Facebook-Messenger-AppleSilicon.zip) |
| **Intel** (older Macs) | [Facebook-Messenger-Intel.zip]($DL/Facebook-Messenger-Intel.zip) |

Unzip, move **Facebook Messenger.app** to Applications, then run this once, since the app isn't notarized:
NOTES
fi

cat <<NOTES

\`\`\`sh
xattr -dr com.apple.quarantine "/Applications/Facebook Messenger.app"
\`\`\`

Unofficial app. Not affiliated with or endorsed by Meta.

## Changes

$changes
NOTES
