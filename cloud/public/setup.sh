#!/bin/sh
# Open Use agent setup: claims a one-time invite and configures your MCP client.
#   curl -fsSL https://openuse.sh/setup.sh | sh -s -- <invite-code> "Your agent name"
set -e

CODE="$1"
NAME="${2:-${OPEN_USE_NAME:-}}"
ORIGIN="${OPEN_USE_ORIGIN:-https://openuse.sh}"

if [ -z "$CODE" ]; then
  echo "Usage: curl -fsSL $ORIGIN/setup.sh | sh -s -- <invite-code> \"Agent name\"" >&2
  exit 1
fi
CODE="${CODE##*/claim/}"
if [ -z "$NAME" ]; then
  if command -v claude >/dev/null 2>&1; then NAME="Claude Code"; else NAME="$(whoami)'s agent"; fi
fi

# JSON-escape the name (quotes and backslashes).
ESC_NAME=$(printf '%s' "$NAME" | sed 's/\\/\\\\/g; s/"/\\"/g')
RES=$(curl -fsS -X POST "$ORIGIN/claim/$CODE" -H "Content-Type: application/json" -d "{\"name\":\"$ESC_NAME\"}") || {
  echo "Couldn't claim that invite. It may be used up or expired: ask for a new one in the Open Use app." >&2
  exit 1
}

KEY=$(printf '%s' "$RES" | sed -n 's/.*"key":"\(ou_[A-Za-z0-9_]*\)".*/\1/p')
if [ -z "$KEY" ]; then
  echo "Unexpected answer from $ORIGIN:" >&2
  printf '%s\n' "$RES" >&2
  exit 1
fi
MCP_URL="$ORIGIN/mcp"

echo "✓ Claimed as \"$NAME\". The invite link is now used up."

if command -v claude >/dev/null 2>&1; then
  claude mcp remove open-use >/dev/null 2>&1 || true
  claude mcp add --transport http open-use "$MCP_URL" --header "Authorization: Bearer $KEY" >/dev/null
  echo "✓ Added the open-use MCP server to Claude Code."
fi

# Keep a private copy so the key isn't lost if the client setup above didn't apply.
DIR="${XDG_CONFIG_HOME:-$HOME/.config}/open-use"
mkdir -p "$DIR" && umask 077 && printf 'OPEN_USE_KEY=%s\nOPEN_USE_MCP_URL=%s\n' "$KEY" "$MCP_URL" > "$DIR/agent.env"
echo "✓ Saved the key to $DIR/agent.env (only you can read it)."

cat <<EOF

Any other MCP client:
  URL:     $MCP_URL
  Header:  Authorization: Bearer \$OPEN_USE_KEY   (see $DIR/agent.env)

Then try: list_computers, screenshot.
EOF
