#!/bin/zsh
# Fetch the pinned agent-desktop (Vercel Labs, Apache-2.0) macOS arm64 binaries into build/agent-desktop.
set -e
cd "$(dirname "$0")/.."
VERSION=1.4.0
CLI_SHA=66bd2ee63fcf7a8dfe489ee001aeb44e6b1b75831412038daa7dfa0011c8ee0b
HELPER_SHA=e0b0bfdc0d6ed061ffc6566debd5cf8fadb5ab1deed5e6f450fd94698c8eff80
OUT=build/agent-desktop
if [ -x $OUT/agent-desktop ] && [ "$(shasum -a 256 $OUT/agent-desktop | cut -d' ' -f1)" = "$CLI_SHA" ]; then exit 0; fi
TMP=$(mktemp -d)
(cd $TMP && npm pack agent-desktop@$VERSION --silent >/dev/null && tar xzf agent-desktop-$VERSION.tgz)
B=$TMP/package/bin
[ "$(shasum -a 256 $B/agent-desktop-darwin-arm64 | cut -d' ' -f1)" = "$CLI_SHA" ] || { echo "agent-desktop checksum mismatch" >&2; exit 1; }
[ "$(shasum -a 256 $B/agent-desktop-macos-helper-darwin-arm64 | cut -d' ' -f1)" = "$HELPER_SHA" ] || { echo "helper checksum mismatch" >&2; exit 1; }
mkdir -p $OUT
cp $B/agent-desktop-darwin-arm64 $OUT/agent-desktop
cp $B/agent-desktop-macos-helper-darwin-arm64 $OUT/agent-desktop-macos-helper
chmod +x $OUT/agent-desktop $OUT/agent-desktop-macos-helper
curl -fsSL https://raw.githubusercontent.com/vercel-labs/agent-desktop/v$VERSION/LICENSE -o $OUT/LICENSE 2>/dev/null || curl -fsSL https://raw.githubusercontent.com/vercel-labs/agent-desktop/main/LICENSE -o $OUT/LICENSE
rm -rf $TMP
echo "agent-desktop $VERSION ready"
