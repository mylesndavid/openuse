#!/usr/bin/env bash
# Fetch the pinned agent-desktop (Vercel Labs, Apache-2.0) binary for this OS into
# build/agent-desktop, with its clipboard helper beside it under the name the binary looks for.
#
# The npm package ships one binary per platform plus a .sha256 for each, so verify against
# those instead of hardcoding digests here: bumping AGENT_DESKTOP_VERSION is then one line.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=${AGENT_DESKTOP_VERSION:-1.4.0}
OUT=build/agent-desktop

case "$(uname -s)" in
  Darwin) OS=darwin ;;
  Linux) OS=linux ;;
  *) echo "agent-desktop: unsupported OS $(uname -s)" >&2; exit 1 ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) ARCH=arm64 ;;
  x86_64 | amd64) ARCH=x64 ;;
  *) echo "agent-desktop: unsupported architecture $(uname -m)" >&2; exit 1 ;;
esac

BIN=agent-desktop-${OS}-${ARCH}
if [ "$OS" = darwin ]; then
  HELPER_SRC=agent-desktop-macos-helper-darwin-${ARCH}
  HELPER_DST=agent-desktop-macos-helper
else
  HELPER_SRC=agent-desktop-linux-clipboard-owner-linux-${ARCH}
  HELPER_DST=agent-desktop-linux-clipboard-owner
fi

sha() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

STAMP="$OUT/.version"
if [ -x "$OUT/agent-desktop" ] && [ -x "$OUT/$HELPER_DST" ] && [ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$VERSION" ]; then
  exit 0
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
(cd "$TMP" && npm pack "agent-desktop@$VERSION" --silent >/dev/null && tar xzf "agent-desktop-$VERSION.tgz")
SRC="$TMP/package/bin"

mkdir -p "$OUT"
for f in "$BIN" "$HELPER_SRC"; do
  [ -f "$SRC/$f" ] || { echo "agent-desktop: $f missing from the package" >&2; exit 1; }
  want=$(awk 'NR==1{print $1}' "$SRC/$f.sha256" 2>/dev/null || true)
  got=$(sha "$SRC/$f")
  if [ -n "$want" ] && [ "$want" != "$got" ]; then
    echo "agent-desktop: checksum mismatch for $f" >&2
    exit 1
  fi
done

# The binary resolves its helper by a fixed name in its own directory, so rename on install.
install -m 0755 "$SRC/$BIN" "$OUT/agent-desktop"
install -m 0755 "$SRC/$HELPER_SRC" "$OUT/$HELPER_DST"
printf '%s' "$VERSION" > "$STAMP"
curl -fsSL "https://raw.githubusercontent.com/vercel-labs/agent-desktop/v$VERSION/LICENSE" -o "$OUT/LICENSE" 2>/dev/null || true
echo "agent-desktop $VERSION ready for $OS-$ARCH"
