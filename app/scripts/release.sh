#!/bin/zsh
# Build, sign (Developer ID), notarize, staple and install Open Use.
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
ditto -c -k --keepParent "$APP" dist/Open-Use-mac-arm64.zip
# DMG: app + Applications link, LZMA-compressed, signed, notarized, stapled.
ID=$(security find-identity -v -p codesigning $KC | awk '/Developer ID Application/{print $2; exit}')
rm -rf dist/dmg dist/Open-Use.dmg && mkdir -p dist/dmg && ditto "$APP" "dist/dmg/Open Use.app" && ln -s /Applications dist/dmg/Applications
hdiutil create -volname "Open Use" -srcfolder dist/dmg -fs HFS+ -format ULMO -ov dist/Open-Use.dmg
codesign --keychain $KC -s $ID --timestamp dist/Open-Use.dmg
xcrun notarytool submit dist/Open-Use.dmg --key $S/AuthKey_$KEY_ID.p8 --key-id $KEY_ID --issuer $ISSUER --wait
xcrun stapler staple dist/Open-Use.dmg
spctl -a -t open --context context:primary-signature -vv dist/Open-Use.dmg
rm -rf dist/dmg
osascript -e 'tell application id "dev.openuse.app" to quit' 2>/dev/null || true; sleep 2
rm -rf "/Applications/Open Use.app" && ditto "$APP" "/Applications/Open Use.app" && open "/Applications/Open Use.app"
