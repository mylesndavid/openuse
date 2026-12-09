#!/bin/zsh
# Build, sign (Developer ID), notarize, staple and install Open Use.
# PUBLISH=1 also uploads the DMG, the update zip and latest-mac.yml to a GitHub release (v<version>).
# Needs ~/.config/open-use/signing/{kc-pass,notary.env,AuthKey_*.p8} on this Mac.
set -e
cd "$(dirname "$0")/.."
S=~/.config/open-use/signing; source $S/notary.env
KC=~/Library/Keychains/openuse-signing.keychain-db
security unlock-keychain -p "$(cat $S/kc-pass)" $KC
npm run native && npm run sync && scripts/fetch-agent-desktop.sh
rm -rf dist/mac-arm64
CSC_KEYCHAIN=$KC npx electron-builder --mac --dir
APP="dist/mac-arm64/Open Use.app"
ditto -c -k --keepParent "$APP" dist/notarize.zip
xcrun notarytool submit dist/notarize.zip --key $S/AuthKey_$KEY_ID.p8 --key-id $KEY_ID --issuer $ISSUER --wait
xcrun stapler staple "$APP"
spctl -a -vv "$APP"
rm -f dist/notarize.zip
# Update payload for electron-updater (stable names; served from releases/latest/download).
VER=$(node -p "require('./package.json').version")
rm -f dist/openuse-mac.zip && ditto -c -k --sequesterRsrc --keepParent "$APP" dist/openuse-mac.zip
SHA=$(openssl dgst -sha512 -binary dist/openuse-mac.zip | openssl base64 -A)
SIZE=$(stat -f%z dist/openuse-mac.zip)
cat > dist/latest-mac.yml <<YML
version: $VER
files:
  - url: openuse-mac.zip
    sha512: $SHA
    size: $SIZE
path: openuse-mac.zip
sha512: $SHA
releaseDate: '$(date -u +%Y-%m-%dT%H:%M:%S.000Z)'
YML
# DMG: app + Applications link, LZMA-compressed, signed, notarized, stapled.
ID=$(security find-identity -v -p codesigning $KC | awk '/Developer ID Application/{print $2; exit}')
rm -rf dist/dmg dist/Open-Use.dmg && mkdir -p dist/dmg && ditto "$APP" "dist/dmg/Open Use.app" && ln -s /Applications dist/dmg/Applications
hdiutil create -volname "Open Use" -srcfolder dist/dmg -fs HFS+ -format ULMO -ov dist/Open-Use.dmg
codesign --keychain $KC -s $ID --timestamp dist/Open-Use.dmg
xcrun notarytool submit dist/Open-Use.dmg --key $S/AuthKey_$KEY_ID.p8 --key-id $KEY_ID --issuer $ISSUER --wait
xcrun stapler staple dist/Open-Use.dmg
spctl -a -t open --context context:primary-signature -vv dist/Open-Use.dmg
rm -rf dist/dmg
cp dist/Open-Use.dmg dist/openuse-mac.dmg
if [[ "$PUBLISH" == 1 ]]; then
  gh release create "v$VER" dist/openuse-mac.dmg dist/openuse-mac.zip dist/latest-mac.yml --repo mylesndavid/openuse --title "openuse $VER" --notes-file "${NOTES:-/dev/null}" --latest
fi
osascript -e 'tell application id "dev.openuse.app" to quit' 2>/dev/null || true; sleep 2
rm -rf "/Applications/Open Use.app" && ditto "$APP" "/Applications/Open Use.app" && open "/Applications/Open Use.app"
