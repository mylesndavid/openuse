#!/usr/bin/env bash
# Build Linux release artifacts (AppImage + deb) into dist/.
# Both are unsigned: Linux has no notarization step, so there is nothing to staple.
set -euo pipefail
cd "$(dirname "$0")/.."

scripts/build-native.sh
npm run sync --silent
scripts/fetch-agent-desktop.sh

VER=$(node -p "require('./package.json').version")
npx electron-builder --linux AppImage deb

echo
echo "Built:"
ls -lh dist/*.AppImage dist/*.deb 2>/dev/null || true
echo
echo "Install the deb with:  sudo apt install ./dist/open-use_${VER}_amd64.deb"
echo "Or run the AppImage:   chmod +x dist/Open\ Use-${VER}.AppImage && ./dist/Open\ Use-${VER}.AppImage"
