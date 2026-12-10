# openuse-mcp

End-to-end encrypted MCP bridge for [Open Use](https://openuse.sh). It lets an agent see and use
a computer while the relay in between only passes sealed envelopes: it never sees screenshots,
page text, or what the agent types.

## Setup

The computer's owner creates an invite in the Open Use app and gives you the whole link,
including the part after `#`. Then:

```sh
npx -y https://openuse.sh/mcp.tgz claim '<invite link>' "Your agent name"
claude mcp add open-use -- npx -y https://openuse.sh/mcp.tgz
```

Other MCP clients:

```json
{ "mcpServers": { "open-use": { "command": "npx", "args": ["-y", "https://openuse.sh/mcp.tgz"] } } }
```

Keys are stored in `~/.config/openuse/agent.json` (mode 600). Set `OPEN_USE_CONFIG` to use
another file. `openuse-mcp status` lists pairings without showing secrets.

## How it works

| Step | What happens |
| --- | --- |
| Invite | The computer makes a 32-byte pairing secret and puts it, with its public key fingerprint, in the link's `#fragment`. Fragments are never sent to servers. |
| Each call | The bridge checks the computer's key against the fingerprint, then seals the call with X-Wing (ML-KEM-768 + X25519) and AES-256-GCM, mixing in the pairing secret. |
| On the computer | Open Use opens the call, refuses replays, tampering and unknown pairings, and checks scopes and arguments itself. |
| Result | Sealed back to a one-time key the bridge made for that call, so results stay private even if long-term keys leak later. |

The relay still sees metadata: which tool was called, when, and by which agent key.

In the app, **Settings → Safety → Encrypted agents only** makes the computer refuse every plain,
unencrypted call, so even a compromised relay can't inject one.
