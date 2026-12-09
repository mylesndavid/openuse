#!/usr/bin/env bash
# Build Linux release artifacts (AppImage + deb) into dist/.
# Both are unsigned: Linux has no notarization step, so there is nothing to staple.
set -euo pipefail
cd "$(dirname "$0")/.."

scripts/build-native.sh
npm run sync --silent
scripts/fetch-agent-desktop.sh

VER=$(node -p "require('./package.json').version")
rm -f dist/*.AppImage dist/*.deb # stale names from older productName values confuse the next step
# A space in the install path breaks Chromium's sandbox helper ("failed to execvp: /opt/Open"),
# so Linux packages use a space-free product name. The UI still says "Open Use": the app
# name, the desktop entry and the window title all set it themselves.
npx electron-builder --linux AppImage deb -c.productName=openuse

echo
echo "Built:"
ls -lh dist/*.AppImage dist/*.deb 2>/dev/null || true
echo
echo "Install the deb with:  sudo apt install ./dist/open-use_${VER}_amd64.deb"
APPIMAGE=$(ls dist/*.AppImage 2>/dev/null | head -1 || true)
if [ -n "$APPIMAGE" ]; then
  echo "Or run the AppImage:   chmod +x \"$APPIMAGE\" && \"$APPIMAGE\" --no-sandbox"
  echo "  --no-sandbox is required on Ubuntu 23.10+: a squashfs image cannot carry the setuid"
  echo "  sandbox helper, and user namespaces are AppArmor-restricted. The deb has no such limit."
fi
