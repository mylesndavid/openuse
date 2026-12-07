# Open Use

Let any agent use your computer — on your terms.

Open Use is a Mac app plus a relay. The app keeps an outbound connection to the relay; agents call one MCP endpoint (`/mcp`, Streamable HTTP) with an agent key. Calls only reach a computer while its owner has **Use** turned on. `⌘⇧⎋` turns it off instantly.

## Pieces

| Folder | What it is |
| --- | --- |
| `app/` | Electron app (macOS). Desktop control via `native/ou-input.swift` (CGEvent) + `screencapture`; browser control via playwright-core on a dedicated Chrome profile; overlay that shows agent activity (hidden from screenshots). |
| `cloud/` | Open Use Cloud on Cloudflare: Worker + one Durable Object per account (hibernating WebSockets). Serves https://openuse.sh. |
| `server/` | Self-hosted relay (Node, same protocol). Also embedded in the app for “This Mac” mode. Dockerfile included. |

## Run

```sh
cd app && npm install && npm start      # dev
cd app && npm run dist                  # dist/mac-arm64/Open Use.app (unsigned)
cd cloud && npx wrangler deploy         # needs CLOUDFLARE_API_TOKEN
cd server && npm install && npm start   # self-hosted relay, prints an owner key once
```

## Connect an agent

Create a key in the app (Agents → New agent key), then:

```sh
claude mcp add --transport http open-use https://openuse.sh/mcp --header "Authorization: Bearer ou_…"
```

Tools: `list_computers`, `screenshot`, `click`, `move_mouse`, `drag`, `scroll`, `type_text`, `press_keys`, `open_app`, `list_windows`, `browser_open`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_press`, `browser_scroll`, `browser_screenshot`, `browser_tabs`, `browser_back`.

## Keys

- Owner key `ouk_<account>_<secret>`: the app's account credential (manage computers, agent keys).
- Agent key `ou_<account>_<secret>`: MCP access, scoped to desktop and/or browser. Stored hashed.
