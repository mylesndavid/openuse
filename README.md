<p align="center">
  <img src=".github/assets/banner.png" alt="openuse: computer use for any agent, anywhere" width="100%" />
</p>

<h3 align="center">Computer use for any agent, anywhere.</h3>

<p align="center">
  <a href="https://openuse.sh/download"><b>Download for macOS</b></a> ·
  <a href="https://openuse.sh">Website</a> ·
  <a href="#connect-an-agent">Connect an agent</a> ·
  <a href="#self-host">Self-host</a>
</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3d5cff" />
  <img alt="macOS, Apple silicon" src="https://img.shields.io/badge/macOS-Apple%20silicon-111" />
  <img alt="MCP" src="https://img.shields.io/badge/MCP-streamable%20HTTP-111" />
</p>

Every lab ships computer use for its own agent. openuse works with all of them. Claude Code on your laptop, Grok Bot or Devin in the cloud, Hermes, Cursor, anything that speaks MCP: they connect to one endpoint and use your Mac, in the background, while you keep working. Only while the switch is on.

<p align="center">
  <img src=".github/assets/demo.gif" alt="Agents using one Mac through openuse" width="720" />
</p>

## What you get

- **Any agent, anywhere.** One MCP endpoint, `https://openuse.sh/mcp`. Local agents, cloud agents and agents on your phone all reach the same Mac.
- **Works in the background.** Desktop apps are driven through the macOS accessibility tree, so the agent doesn't take your cursor or your focus. Screen-position clicks are there as a fallback.
- **The browser too.** A dedicated Chrome profile the agent can open, read, click and type in.
- **You stay in charge.** Use is off by default. `⌘⇧esc` turns it off from anywhere, mid-action. Each agent gets its own key you can revoke, and its own labeled cursor so you see who's working.
- **Agents that already know you.** Optional: import what ChatGPT and Claude know about you, once, and every agent you connect can look it up instead of asking. [More below](#context).
- **Free and open source.** MIT. Use the hosted relay or run your own.

## Install

1. [Download openuse for macOS](https://openuse.sh/download) (Apple silicon). It's signed and notarized, and it updates itself.
2. Open it, allow Accessibility and Screen Recording, and flip **Use** on.

## Connect an agent

Click **Connect agent** in the menu bar. It copies a short prompt with a one-time link. Paste it into any agent: it names itself, claims its own key and adds the MCP server. The link works once and expires in an hour.

What the agent runs:

```sh
curl -s -X POST https://openuse.sh/claim/oui_… -d '{"name":"Grok Bot"}'
# → its key, shown once, plus the exact MCP config
```

Or add it by hand with a key from the app:

```sh
claude mcp add --transport http openuse https://openuse.sh/mcp \
  --header "Authorization: Bearer ou_…"
```

```json
{
  "mcpServers": {
    "openuse": {
      "url": "https://openuse.sh/mcp",
      "headers": { "Authorization": "Bearer ou_…" }
    }
  }
}
```

Agents that only take a URL can use `https://openuse.sh/mcp?token=ou_…`.

## Tools

78 tools over one endpoint. The main ones:

| Group | Tools |
| --- | --- |
| Desktop apps, in the background | `desktop_snapshot` `desktop_find` `desktop_click` `desktop_type` `desktop_set_value` `desktop_toggle` `desktop_wait` `desktop_get` `desktop_screenshot` `desktop_list_windows` `desktop_list_apps` and more |
| Screen | `screenshot` `zoom` `click` `type_text` `press_keys` `scroll` `drag` `move_mouse` `open_app` `list_windows` |
| Browser | `browser_open` `browser_snapshot` `browser_click` `browser_type` `browser_press` `browser_scroll` `browser_screenshot` `browser_tabs` `browser_back` |
| Context, once you share it | `user_context` |
| Everything else | `list_computers`, `batch` (up to 30 steps in one call) |

Agents should start with `desktop_*` (fast, exact, no pointer) and fall back to the screen tools for apps that don't expose their controls.

## Context

Every agent you connect starts from zero: it doesn't know your apps, the people you work with, or how you like things done, so it asks, or guesses. Open **Context** in the app and import what ChatGPT or Claude already know about you. It takes about thirty seconds on [Configure](https://configure.dev)'s page, with no account to make. After that, any agent you connect can call `user_context` before a task where the right choice depends on you.

<p align="center">
  <img src=".github/assets/context-before-after.png" alt="The same agent filling a lunch order: without context it stops and asks five questions; with context it picks the vegetarian bowl, avoids peanuts, enters the office address and leaves the order for the owner to place" width="100%" />
</p>

- Off until you import it, and you can stop sharing any time.
- Agents can read it only while Use is on, and every read shows in Activity.
- Open Use doesn't store it. It stays with Configure, and the relay fetches it when an agent asks.

The hosted relay holds the Configure key. On your own Cloudflare deploy, set it with `npx wrangler secret put CONFIGURE_SECRET_KEY`; without it, Context stays off. The Node relay in `server/` doesn't offer it.

## How it works

```mermaid
flowchart LR
  A1[Claude Code] --> R
  A2[Grok Bot / Devin<br/>in the cloud] --> R
  A3[Any MCP agent] --> R
  R[openuse relay<br/>openuse.sh/mcp] <-->|outbound WebSocket| M[openuse on your Mac]
  M --> D[Desktop apps<br/>accessibility tree]
  M --> S[Screen and input]
  M --> B[Chrome profile]
```

- The Mac app keeps one outbound connection to the relay. Nothing listens on your Mac, and calls only reach it while Use is on.
- The relay is a Cloudflare Worker with one Durable Object per account. The app creates your account on first launch; there's nothing to sign up for.
- Agent keys are stored hashed. One-time invite links burn on first claim.

## Repo

| Folder | What it is |
| --- | --- |
| [`app/`](app) | The Mac app (Electron). Desktop control through [agent-desktop](https://github.com/vercel-labs/agent-desktop) and a small Swift input helper, browser control through playwright-core, the overlay and the agent cursor. |
| [`cloud/`](cloud) | The hosted relay and the website at openuse.sh (Cloudflare Worker and Durable Objects). Context lives in `cloud/src/context.js`; `npm test` runs it against the real Worker. |
| [`server/`](server) | The same relay as a Node server you can run yourself. Also built into the app for "This Mac" mode. |

## Self-host

```sh
cd server && npm install && npm start   # prints an owner key once
# or
docker build -t openuse-relay server && docker run -p 7171:7171 -v ou:/data openuse-relay
```

Then in the app: **Settings → Server → Self-hosted**, and paste the URL and owner key. Point agents at `https://your-host/mcp`.

## Build from source

```sh
cd app && npm install && npm start      # run in dev
cd app && npm run dist                  # unsigned build in dist/
cd cloud && npx wrangler deploy         # your own relay on Cloudflare
```

## Safety

- Off by default, with timers (15 minutes, 1 hour, 4 hours) and `⌘⇧esc` to stop instantly.
- A visible ring and a labeled cursor show which agent is working. Both are hidden from the agent's screenshots.
- Refuses to act while the screen is locked.
- Per-agent keys with desktop and browser scopes, revocable any time, and an activity log of every call.
- Context is off until you import it, readable only while Use is on, and logged on every read.

## Credits

- [agent-desktop](https://github.com/vercel-labs/agent-desktop) by Vercel Labs (Apache-2.0) powers background desktop control. It ships inside the app with its license.
- [playwright-core](https://github.com/microsoft/playwright) (Apache-2.0) drives the browser.

## License

[MIT](LICENSE)
