// Open Use Cloud — Cloudflare Worker + Durable Objects.
//
//   POST /api/accounts            create an account → { ownerKey }   (key: ouk_<account>_<secret>)
//   /api/*                        owner API (Bearer owner key)
//   GET  /device  (WebSocket)     computers connect here (Bearer owner key)
//   POST /mcp                     MCP Streamable HTTP for agents (Bearer ou_<account>_<secret>)
//   /api/context                  the owner's context from Configure (see context.js)
//   everything else               static site (public/)
//
// Each account is one Durable Object. It holds its computers' WebSockets (hibernating),
// agent keys (hashed), and recent activity. Wire protocol matches the self-hosted relay.

import { DurableObject } from 'cloudflare:workers';
import toolsModule from '../../server/src/tools.js';
import { CONTEXT_TOOL, CONTEXT_HINT, MAX_PENDING, PENDING_GRACE_MS, ConfigureError, configureClient, emptyContext, applySessions, profileView, contextText } from './context.js';

const { TOOLS, toolsFor, validateArgs, INSTRUCTIONS } = toolsModule;
const VERSION = '0.1.0';
const BUILD = '2026-12-09a';
const REPO = 'https://github.com/mylesndavid/openuse';

// One data point per conversion step. Country and referrer host only; nothing personal.
function track(env, req, event, src = '') {
  try {
    const url = new URL(req.url);
    let ref = '';
    try { ref = new URL(req.headers.get('Referer') || '').hostname; } catch {}
    env.EVENTS?.writeDataPoint({
      indexes: [event],
      blobs: [event, src || url.searchParams.get('src') || '', ref, req.cf?.country || '', url.searchParams.get('utm_source') || ''],
      doubles: [1],
    });
  } catch {}
}
const CALL_TIMEOUT_MS = 90_000;
const MAX_RPC_BATCH = 30;
const PROFILE_TTL_MS = 30_000;
const ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';


const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};

function rand(len) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}
async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...headers } });
}
function bearer(req) {
  const h = req.headers.get('Authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}
// ouk_<acct>_<secret> or ou_<acct>_<secret>
function accountOf(key, prefix) {
  if (!key || !key.startsWith(prefix + '_')) return null;
  const parts = key.split('_');
  return parts.length === 3 && /^[A-Za-z0-9]{12}$/.test(parts[1]) ? parts[1] : null;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.hostname === 'www.openuse.sh') return Response.redirect(`https://openuse.sh${url.pathname}${url.search}`, 301);

    // Stable links: the latest signed DMG on GitHub Releases, and the repo.
    if (url.pathname === '/download' || url.pathname === '/download/') { track(env, req, 'download'); return Response.redirect(`${REPO}/releases/latest/download/openuse-mac.dmg`, 302); }
    if (url.pathname === '/github') { track(env, req, 'github'); return Response.redirect(REPO, 302); }

    if (url.pathname === '/health') return json({ name: 'open-use', version: VERSION, build: BUILD, edge: req.cf?.colo });

    // One-time agent invites: GET reads instructions, POST claims the key (once).
    const claim = url.pathname.match(/^\/claim\/(oui_[A-Za-z0-9]{12}_[A-Za-z0-9]+)\/?$/);
    if (claim) {
      const account = accountOf(claim[1], 'oui');
      if (!account) return json({ error: 'Invalid invite link.' }, 404);
      const res = await env.ACCOUNT.get(env.ACCOUNT.idFromName(account)).fetch(req);
      if (req.method === 'POST' && res.ok) track(env, req, 'agent_connected');
      return res;
    }

    if (url.pathname === '/api/accounts' && req.method === 'POST') {
      // Light abuse guard: per-IP rate limit via the account-creation limiter object.
      const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
      const limiter = env.ACCOUNT.get(env.ACCOUNT.idFromName('limiter'));
      if (!(await limiter.allow(ip))) return json({ error: 'Too many accounts from this network. Try again later.' }, 429);
      const account = rand(12);
      const ownerKey = `ouk_${account}_${rand(40)}`;
      const stub = env.ACCOUNT.get(env.ACCOUNT.idFromName(account));
      await stub.init(account, await sha256(ownerKey));
      track(env, req, 'install');
      return json({ account, ownerKey }, 201);
    }

    if (url.pathname === '/mcp' || url.pathname === '/mcp/') {
      if (req.method === 'GET') return json({ error: 'This server answers with JSON; no SSE stream.' }, 405, { Allow: 'POST' });
      if (req.method === 'DELETE') return json({});
      const key = bearer(req) || url.searchParams.get('token');
      const account = accountOf(key, 'ou');
      if (!account) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing or invalid Open Use agent key.' } }, 401, { 'WWW-Authenticate': 'Bearer realm="open-use"' });
      return env.ACCOUNT.get(env.ACCOUNT.idFromName(account)).fetch(req);
    }

    if (url.pathname === '/device' || url.pathname.startsWith('/api/')) {
      const key = bearer(req) || url.searchParams.get('key');
      const account = accountOf(key, 'ouk');
      if (!account) return json({ error: 'Owner key required' }, 401);
      return env.ACCOUNT.get(env.ACCOUNT.idFromName(account)).fetch(req);
    }

    return env.ASSETS.fetch(req);
  },
};

function setupGuide({ origin, code, mcpUrl, mins }) {
  return `# Connect to Open Use

The owner of a computer invited you to use it through Open Use: you can see the
screen, click, type, open apps and drive a browser, while they have Use switched on.

This link works **once** and expires in about ${mins} min. Reading this page doesn't use it up.

## 1. Claim your key (one time)

Pick a short name for yourself, so the owner recognizes you (e.g. "Claude Code", "Devin", "Codex").

\`\`\`sh
curl -s -X POST ${origin}/claim/${code} \\
  -H "Content-Type: application/json" \\
  -d '{"name": "YOUR NAME"}'
\`\`\`

The JSON response has \`key\`. It is shown only this once. **Save it as a secret right away**
(for example \`OPEN_USE_KEY\`). A second POST to this link fails.

## 2. Add the MCP server

- URL: \`${mcpUrl}\` (Streamable HTTP)
- Header: \`Authorization: Bearer <key>\`

Claude Code:

\`\`\`sh
claude mcp add --transport http open-use ${mcpUrl} --header "Authorization: Bearer $OPEN_USE_KEY"
\`\`\`

JSON config (Cursor and most MCP clients):

\`\`\`json
{ "mcpServers": { "open-use": { "url": "${mcpUrl}", "headers": { "Authorization": "Bearer <key>" } } } }
\`\`\`

Shortcut in a terminal, claims and configures Claude Code if it's installed:

\`\`\`sh
curl -fsSL ${origin}/setup.sh | sh -s -- ${code} "YOUR NAME"
\`\`\`

## 3. Check it works

Call \`list_computers\`, then \`screenshot\`. If a call says Use is off, your user gets a prompt on their Mac to turn it on: tell them, wait about 30 seconds, and try again.
`;
}

class UserError extends Error {}
const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });

export class Account extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.pending = new Map(); // call id -> { resolve, reject, timer, socket }
    this.activity = null;
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
  }

  // ---------- RPC ----------
  async init(account, ownerHash) {
    await this.ctx.storage.put({ account, ownerHash, tokens: [], devices: {}, createdAt: Date.now() });
  }

  // Used only by the "limiter" instance.
  async allow(ip) {
    const key = `rl:${ip}`;
    const now = Date.now();
    const rec = (await this.ctx.storage.get(key)) || { n: 0, since: now };
    if (now - rec.since > 3600_000) { rec.n = 0; rec.since = now; }
    rec.n += 1;
    await this.ctx.storage.put(key, rec);
    return rec.n <= 20;
  }

  // ---------- helpers ----------
  async checkOwner(key) {
    const h = await this.ctx.storage.get('ownerHash');
    return !!h && !!key && h === (await sha256(key));
  }

  sockets() {
    return this.ctx.getWebSockets('device').map((ws) => ({ ws, a: ws.deserializeAttachment() || {} })).filter((s) => s.a.info);
  }

  async loadActivity() {
    if (!this.activity) this.activity = (await this.ctx.storage.get('activity')) || [];
    return this.activity;
  }
  async pushActivity(entry) {
    const list = await this.loadActivity();
    const i = list.findIndex((e) => e.id === entry.id);
    if (i >= 0) list[i] = entry;
    else list.push(entry);
    if (list.length > 150) list.splice(0, list.length - 150);
    if (entry.status !== 'running') await this.ctx.storage.put('activity', list);
  }

  async listComputers(token) {
    const known = (await this.ctx.storage.get('devices')) || {};
    const live = new Map(this.sockets().map((s) => [s.a.info.id, s]));
    for (const [id, s] of live) known[id] = { ...known[id], ...s.a.info };
    return Object.values(known)
      .filter((d) => !token || !token.computers || token.computers.includes(d.id))
      .map((d) => {
        const s = live.get(d.id);
        return {
          id: d.id,
          name: d.name,
          model: d.model,
          os: d.os,
          online: !!s,
          use_on: !!(s && s.a.enabled),
          capabilities: (s && s.a.info.capabilities) || d.capabilities || [],
          displays: s && s.a.info.displays,
          last_seen: s ? Date.now() : d.lastSeenAt,
        };
      });
  }

  async resolveComputer(token, requested) {
    const visible = await this.listComputers(token);
    if (requested) {
      const q = String(requested).toLowerCase();
      const hit = visible.find((c) => c.id === requested) || visible.find((c) => (c.name || '').toLowerCase() === q) || visible.find((c) => (c.name || '').toLowerCase().includes(q));
      if (!hit) throw new UserError(`No computer named "${requested}". Available: ${visible.map((c) => c.name).join(', ') || 'none'}.`);
      return hit;
    }
    const on = visible.filter((c) => c.use_on);
    if (on.length === 1) return on[0];
    if (!on.length) throw this.useOffError(visible, token);
    throw new UserError(`Several computers have Use on: ${on.map((c) => c.name).join(', ')}. Pass "computer".`);
  }

  useOffError(visible, token) {
    if (!visible.length) return new UserError('No computers are registered with Open Use yet.');
    const pinged = this.askToTurnOn(visible.filter((c) => c.online).map((c) => c.id), token);
    if (pinged) return new UserError(`Use is off on ${visible.filter((c) => c.online).map((c) => c.name).join(', ')}. Your user just got a prompt on their Mac to turn it on. Tell them you're waiting, then try again in about 30 seconds.`);
    return new UserError(`Use is off on every computer (${visible.map((c) => `${c.name}: ${c.online ? 'online, Use off' : 'offline'}`).join('; ')}). Ask the owner to turn Use on in the Open Use app.`);
  }

  // Tell the Mac an agent is blocked because Use is off, so the owner gets a "Turn on" prompt.
  askToTurnOn(ids, token) {
    let n = 0;
    for (const s of this.sockets()) if (ids.includes(s.a.info.id)) { try { s.ws.send(JSON.stringify({ type: 'wants-use', agent: token.name })); n++; } catch {} }
    return n;
  }

  async callDevice(computer, tool, args, token, known) {
    const s = this.sockets().find((x) => x.a.info.id === computer.id);
    if (!s) throw new UserError(`${computer.name} is offline.`);
    if (!s.a.enabled) {
      this.askToTurnOn([computer.id], token);
      throw new UserError(`Use is off on ${computer.name}. Your user just got a prompt on their Mac to turn it on. Tell them you're waiting, then try again in about 30 seconds.`);
    }
    const def = known || TOOLS.find((t) => t.name === tool) || { scope: 'desktop' };
    if (def.scope && !(s.a.info.capabilities || []).includes(def.scope)) throw new UserError(`${computer.name} does not offer ${def.scope} control.`);

    const id = rand(12);
    const started = Date.now();
    const shown = { ...args };
    if (typeof shown.text === 'string' && shown.text.length > 120) shown.text = shown.text.slice(0, 117) + '…';
    const entry = { id, at: started, tool, args: shown, agent: token.name, tokenId: token.id, computer: computer.name, computerId: computer.id, status: 'running' };
    await this.pushActivity(entry);

    const finish = (status, error) => {
      entry.status = status;
      entry.ms = Date.now() - started;
      if (error) entry.error = String(error).slice(0, 300);
      return this.pushActivity(entry);
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        finish('error', 'Timed out');
        reject(new UserError(`${computer.name} did not answer within ${CALL_TIMEOUT_MS / 1000}s.`));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, {
        socket: s.ws,
        resolve: async (msg) => {
          clearTimeout(timer);
          if (msg.ok) { await finish(msg.isError ? 'error' : 'ok'); resolve(msg.isError ? { content: msg.content, isError: true } : msg.content); }
          else { await finish('error', msg.error); reject(new UserError(msg.error || 'The computer reported an error.')); }
        },
        reject: async (err) => { clearTimeout(timer); await finish('error', err.message); reject(err); },
      });
      s.ws.send(JSON.stringify({ type: 'call', id, tool, args, agent: { name: token.name, tokenId: token.id } }));
    });
  }

  // Union of tools advertised by the computers this token can reach.
  async extraTools(token) {
    const comps = await this.listComputers(token);
    const out = new Map();
    for (const c of comps) {
      const list = (await this.ctx.storage.get(`tools:${c.id}`)) || [];
      for (const t of list) if (!out.has(t.name)) out.set(t.name, { ...t, scope: 'desktop' });
    }
    return [...out.values()];
  }

  async findToken(secret) {
    if (!secret) return null;
    const h = await sha256(secret);
    const tokens = (await this.ctx.storage.get('tokens')) || [];
    return tokens.find((t) => t.hash === h) || null;
  }

  async touchToken(id) {
    const tokens = (await this.ctx.storage.get('tokens')) || [];
    const t = tokens.find((x) => x.id === id);
    if (!t) return;
    t.lastUsedAt = Date.now();
    t.calls = (t.calls || 0) + 1;
    await this.ctx.storage.put('tokens', tokens);
  }

  // ---------- HTTP ----------
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/mcp' || url.pathname === '/mcp/') return this.mcp(req, url);
    if (url.pathname.startsWith('/claim/')) return this.claim(req, url);
    const key = bearer(req) || url.searchParams.get('key');
    if (!(await this.checkOwner(key))) return json({ error: 'Owner key required' }, 401);
    if (url.pathname === '/device') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected WebSocket' }, 426);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], ['device']);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return this.api(req, url);
  }

  async api(req, url) {
    const parts = url.pathname.split('/').filter(Boolean);
    const m = req.method;
    if (parts[1] === 'devices' && parts.length === 2 && m === 'GET') return json({ devices: await this.listComputers(null) });
    if (parts[1] === 'devices' && parts[3] === 'disable' && m === 'POST') {
      const s = this.sockets().find((x) => x.a.info.id === parts[2]);
      if (s) s.ws.send(JSON.stringify({ type: 'set-enabled', enabled: false, reason: 'remote' }));
      return json({ ok: !!s });
    }
    if (parts[1] === 'devices' && parts.length === 3 && m === 'DELETE') {
      if (this.sockets().some((x) => x.a.info.id === parts[2])) return json({ error: 'Computer is online' }, 409);
      const devices = (await this.ctx.storage.get('devices')) || {};
      delete devices[parts[2]];
      await this.ctx.storage.put('devices', devices);
      return json({ ok: true });
    }
    if (parts[1] === 'tokens' && m === 'GET') {
      const tokens = (await this.ctx.storage.get('tokens')) || [];
      return json({ tokens: tokens.map(({ hash, ...t }) => t) });
    }
    if (parts[1] === 'tokens' && m === 'POST') {
      const body = await req.json().catch(() => ({}));
      const account = await this.ctx.storage.get('account');
      const secret = `ou_${account}_${rand(36)}`;
      const scopes = (Array.isArray(body.scopes) && body.scopes.length ? body.scopes : ['desktop', 'browser']).filter((s) => ['desktop', 'browser'].includes(s));
      const token = { id: 'tok_' + rand(10), name: String(body.name || 'Agent').slice(0, 60), prefix: secret.slice(0, 9), hash: await sha256(secret), scopes, computers: Array.isArray(body.computers) && body.computers.length ? body.computers : null, createdAt: Date.now(), lastUsedAt: null, calls: 0 };
      const tokens = (await this.ctx.storage.get('tokens')) || [];
      tokens.push(token);
      await this.ctx.storage.put('tokens', tokens);
      const { hash, ...pub } = token;
      return json({ token: pub, secret }, 201);
    }
    if (parts[1] === 'tokens' && parts.length === 3 && m === 'DELETE') {
      const tokens = (await this.ctx.storage.get('tokens')) || [];
      const next = tokens.filter((t) => t.id !== parts[2]);
      await this.ctx.storage.put('tokens', next);
      return json({ ok: next.length !== tokens.length }, next.length !== tokens.length ? 200 : 404);
    }
    if (parts[1] === 'invites' && m === 'POST') {
      const body = await req.json().catch(() => ({}));
      const account = await this.ctx.storage.get('account');
      const code = `oui_${account}_${rand(32)}`;
      const minutes = Math.min(Math.max(Number(body.ttlMinutes) || 60, 5), 7 * 24 * 60);
      const scopes = (Array.isArray(body.scopes) && body.scopes.length ? body.scopes : ['desktop', 'browser']).filter((x) => ['desktop', 'browser'].includes(x));
      const invite = { id: 'inv_' + rand(10), hash: await sha256(code), scopes, createdAt: Date.now(), expiresAt: Date.now() + minutes * 60_000 };
      const invites = ((await this.ctx.storage.get('invites')) || []).filter((i) => i.expiresAt > Date.now());
      invites.push(invite);
      await this.ctx.storage.put('invites', invites);
      const origin = url.origin;
      return json({ id: invite.id, code, url: `${origin}/claim/${code}`, expiresAt: invite.expiresAt, scopes }, 201);
    }
    if (parts[1] === 'invites' && m === 'GET') {
      const invites = ((await this.ctx.storage.get('invites')) || []).filter((i) => i.expiresAt > Date.now());
      return json({ invites: invites.map(({ hash, ...i }) => i) });
    }
    if (parts[1] === 'invites' && parts.length === 3 && m === 'DELETE') {
      const invites = (await this.ctx.storage.get('invites')) || [];
      await this.ctx.storage.put('invites', invites.filter((i) => i.id !== parts[2]));
      return json({ ok: true });
    }
    if (parts[1] === 'activity' && m === 'GET') return json({ activity: (await this.loadActivity()).slice(-150) });
    if (parts[1] === 'context') return this.contextApi(req, parts, m);
    return json({ error: 'Not found' }, 404);
  }

  // ---------- Context (Configure) ----------
  async configure() {
    return configureClient(this.env, await this.ctx.storage.get('account'));
  }
  async contextState() {
    return { ...emptyContext(), ...((await this.ctx.storage.get('context')) || {}) };
  }

  async contextApi(req, parts, m) {
    const cfg = await this.configure();
    if (!cfg) return json({ available: false, error: 'Context isn’t set up on this server.' }, parts.length === 2 && m === 'GET' ? 200 : 501);
    try {
      if (parts.length === 2 && m === 'GET') return json(await this.contextStatus(cfg));
      if (parts.length === 3 && parts[2] === 'session' && m === 'POST') {
        const s = await cfg.mint();
        // Re-read: the object served other requests while Configure answered.
        const c = await this.contextState();
        c.pending = [...c.pending.filter((p) => Date.now() < p.expiresAt + PENDING_GRACE_MS), { id: s.id, expiresAt: s.expiresAt }].slice(-MAX_PENDING);
        await this.ctx.storage.put('context', c);
        return json({ url: s.url, expiresAt: s.expiresAt }, 201);
      }
      if (parts.length === 2 && m === 'PATCH') {
        const body = await req.json().catch(() => ({}));
        if (typeof body.shared !== 'boolean') return json({ error: 'Send {"shared": true} or {"shared": false}.' }, 400);
        const c = await this.contextState();
        if (body.shared && !c.readyAt) return json({ error: 'Import your context first.' }, 409);
        // Stopping also drops imports still in progress, so finishing one later doesn't turn sharing back on.
        await this.ctx.storage.put('context', body.shared ? { ...c, shared: true } : { ...c, shared: false, pending: [] });
        return json({ ok: true, shared: body.shared });
      }
    } catch (err) {
      if (err instanceof ConfigureError) return json({ error: err.message }, 502);
      throw err;
    }
    return json({ error: 'Not found' }, 404);
  }

  async contextStatus(cfg) {
    let c = await this.contextState();
    let failure = null, error = null;
    if (c.pending.length) {
      const checked = await Promise.all(c.pending.map((p) => cfg.session(p.id).then((s) => ({ p, s }), (err) => ({ p, err }))));
      const r = applySessions(await this.contextState(), checked);
      if (r.ready) this.profileCache = null;
      c = r.next;
      ({ failure, error } = r);
      await this.ctx.storage.put('context', c);
    }
    const out = {
      available: true,
      shared: c.shared,
      imported: !!c.readyAt,
      pending: c.pending.length > 0,
      pendingUntil: c.pending.length ? Math.max(...c.pending.map((p) => p.expiresAt)) : null,
      failure,
      error,
    };
    // Never read a profile before an import finished: Configure creates the user on first read.
    if (c.readyAt) {
      try {
        Object.assign(out, profileView(await cfg.profile()));
        out.summaryPending = !out.summary && Date.now() - c.readyAt < 2 * 60_000;
      } catch (err) {
        if (!(err instanceof ConfigureError)) throw err;
        out.error = err.message;
      }
    }
    return out;
  }

  async userContext(token) {
    const cfg = await this.configure();
    if (!cfg || !(await this.contextState()).shared) throw new UserError('The owner hasn’t shared their context with agents. They can do it in the Open Use app, under Context.');
    const visible = await this.listComputers(token);
    if (!visible.some((c) => c.use_on)) throw this.useOffError(visible, token);
    const entry = { id: rand(12), at: Date.now(), tool: CONTEXT_TOOL.name, args: {}, agent: token.name, tokenId: token.id, computer: 'Context', status: 'running' };
    await this.pushActivity(entry);
    const finish = (status, error) => this.pushActivity({ ...entry, status, ms: Date.now() - entry.at, ...(error ? { error: String(error).slice(0, 300) } : {}) });
    let profile;
    try {
      profile = await this.agentProfile(cfg);
    } catch (err) {
      await finish('error', err.message);
      throw err instanceof ConfigureError ? new UserError(`Couldn’t read the owner’s context: ${err.message}`) : err;
    }
    // The object took other requests while Configure answered: the owner may have stopped
    // sharing, turned Use off or revoked this key in the meantime. Check all three again.
    const why = !(await this.contextState()).shared ? 'The owner stopped sharing their context.'
      : !((await this.ctx.storage.get('tokens')) || []).some((t) => t.id === token.id) ? 'This agent key was revoked.'
      : !(await this.listComputers(token)).some((c) => c.use_on) ? 'Use was turned off.'
      : null;
    if (why) {
      await finish('error', why);
      throw new UserError(why);
    }
    await finish('ok');
    return contextText(profile);
  }

  // Agents share one read per account for a short while: one agent key can't turn into a
  // flood of reads on the relay's Configure key. A new import starts a fresh read.
  agentProfile(cfg) {
    const c = this.profileCache;
    if (c && Date.now() - c.at < PROFILE_TTL_MS) return c.promise;
    const promise = cfg.profile();
    this.profileCache = { at: Date.now(), promise };
    promise.catch(() => { if (this.profileCache && this.profileCache.promise === promise) this.profileCache = null; });
    return promise;
  }

  // ---------- One-time invites ----------
  async claim(req, url) {
    const code = url.pathname.split('/')[2];
    const origin = url.origin;
    const mcpUrl = `${origin}/mcp`;
    const h = await sha256(code);
    const invites = (await this.ctx.storage.get('invites')) || [];
    const inv = invites.find((i) => i.hash === h);
    const gone = (msg) => json({ error: msg }, 410);
    if (!inv) return gone('This invite link was already used or doesn’t exist. Ask the owner for a new one in the Open Use app (Agents → Invite an agent).');
    if (inv.expiresAt <= Date.now()) {
      await this.ctx.storage.put('invites', invites.filter((i) => i !== inv));
      return gone('This invite link expired. Ask the owner for a new one in the Open Use app.');
    }

    if (req.method === 'GET') {
      const mins = Math.max(1, Math.round((inv.expiresAt - Date.now()) / 60000));
      const text = setupGuide({ origin, code, mcpUrl, mins });
      const wantsJson = (req.headers.get('Accept') || '').includes('application/json');
      return wantsJson ? json({ instructions: text, expiresAt: inv.expiresAt }) : new Response(text, { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });
    }
    if (req.method !== 'POST') return json({ error: 'GET for instructions, POST {"name": "..."} to claim.' }, 405);

    // Burn first: the code works exactly once, even if the rest fails.
    await this.ctx.storage.put('invites', invites.filter((i) => i !== inv));
    let body = {};
    try { body = await req.json(); } catch {}
    const name = String(body.name || url.searchParams.get('name') || 'Agent').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || 'Agent';
    const account = await this.ctx.storage.get('account');
    const secret = `ou_${account}_${rand(36)}`;
    const token = { id: 'tok_' + rand(10), name, prefix: secret.slice(0, 9), hash: await sha256(secret), scopes: inv.scopes, computers: null, createdAt: Date.now(), lastUsedAt: null, calls: 0, via: 'invite' };
    const tokens = (await this.ctx.storage.get('tokens')) || [];
    tokens.push(token);
    await this.ctx.storage.put('tokens', tokens);
    return json({
      ok: true,
      name,
      key: secret,
      note: 'This key is shown once and the invite link is now used up. Save the key as a secret (for example OPEN_USE_KEY) before doing anything else.',
      mcp: { url: mcpUrl, transport: 'streamable-http', headers: { Authorization: `Bearer ${secret}` } },
      setup: {
        env: `OPEN_USE_KEY=${secret}`,
        claude_code: `claude mcp add --transport http open-use ${mcpUrl} --header "Authorization: Bearer ${secret}"`,
        mcp_json: { mcpServers: { 'open-use': { url: mcpUrl, headers: { Authorization: `Bearer ${secret}` } } } },
      },
      next: 'Add the MCP server, then call list_computers and screenshot to check it works.',
      scopes: inv.scopes,
    }, 201, { 'Cache-Control': 'no-store' });
  }

  async mcp(req, url) {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const token = await this.findToken(bearer(req) || url.searchParams.get('token'));
    if (!token) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing or invalid Open Use agent key.' } }, 401, { 'WWW-Authenticate': 'Bearer realm="open-use"' });
    let body;
    try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
    const batch = Array.isArray(body);
    // MCP dropped JSON-RPC batches in 2025-06-18; keep the old ones small.
    if (batch && body.length > MAX_RPC_BATCH) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `At most ${MAX_RPC_BATCH} messages per request.` } }, 400);
    const results = (await Promise.all((batch ? body : [body]).map((m) => this.rpc(m, token)))).filter(Boolean);
    if (!results.length) return new Response(null, { status: 202, headers: CORS });
    const headers = !batch && body.method === 'initialize' ? { 'Mcp-Session-Id': rand(24) } : {};
    return json(batch ? results : results[0], 200, headers);
  }

  async rpc(msg, token) {
    const { id, method, params = {} } = msg || {};
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    switch (method) {
      case 'initialize':
        return reply({ protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'open-use', title: 'Open Use', version: VERSION }, instructions: INSTRUCTIONS + ((await this.contextShared()) ? CONTEXT_HINT : '') });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: [...toolsFor(token.scopes, await this.extraTools(token)), ...((await this.contextShared()) ? [CONTEXT_TOOL] : [])] });
      case 'tools/call': {
        const name = params.name;
        const args = params.arguments || {};
        if (name === CONTEXT_TOOL.name) {
          this.ctx.waitUntil(this.touchToken(token.id));
          try {
            return reply({ content: [{ type: 'text', text: await this.userContext(token) }] });
          } catch (err) {
            if (err instanceof UserError) return reply(toolError(err.message));
            return reply(toolError('Internal error: ' + err.message));
          }
        }
        const extra = name.startsWith('desktop_') || name === 'batch' ? await this.extraTools(token) : [];
        const lookup = (n) => TOOLS.find((t) => t.name === n) || extra.find((t) => t.name === n);
        const def = lookup(name);
        if (!def) return fail(-32602, `Unknown tool: ${name}`);
        if (def.scope && !token.scopes.includes(def.scope)) return reply(toolError(`This agent key does not allow ${def.scope} control.`));
        const invalid = validateArgs(def, args);
        if (invalid) return reply(toolError(invalid));
        if (name === 'batch') {
          // Every step must be a known tool this key is allowed to use.
          for (const [i, st] of (args.steps || []).entries()) {
            const sd = lookup(st && st.tool);
            if (!sd || sd.name === 'batch' || sd.name === 'list_computers') return reply(toolError(`Step ${i + 1}: unknown tool ${st && st.tool}. Nothing was done.`));
            if (sd.scope && !token.scopes.includes(sd.scope)) return reply(toolError(`Step ${i + 1}: this agent key does not allow ${sd.scope} control. Nothing was done.`));
            const bad = validateArgs(sd, st.args || {});
            if (bad) return reply(toolError(`Step ${i + 1}: ${bad}`));
          }
        }
        this.ctx.waitUntil(this.touchToken(token.id));
        try {
          if (name === 'list_computers') return reply({ content: [{ type: 'text', text: JSON.stringify(await this.listComputers(token), null, 2) }] });
          const computer = await this.resolveComputer(token, args.computer);
          const { computer: _c, ...rest } = args;
          const out = await this.callDevice(computer, name, rest, token, def);
          const content = out && out.content ? out.content : out;
          return reply({ content: Array.isArray(content) && content.length ? content : [{ type: 'text', text: 'Done.' }], ...(out && out.isError ? { isError: true } : {}) });
        } catch (err) {
          if (err instanceof UserError) return reply(toolError(err.message));
          return reply(toolError('Internal error: ' + err.message));
        }
      }
      default:
        if (id === undefined || id === null) return null;
        return fail(-32601, `Method not found: ${method}`);
    }
  }

  async contextShared() {
    return !!(await this.configure()) && (await this.contextState()).shared;
  }

  // ---------- WebSocket (hibernation API) ----------
  async webSocketMessage(ws, raw) {
    let msg;
    try { msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { return; }
    const a = ws.deserializeAttachment() || {};
    if (msg.type === 'hello') {
      const d = msg.device || {};
      const info = { id: String(d.id), name: d.name, model: d.model, os: d.os, capabilities: d.capabilities || [], displays: d.displays };
      for (const s of this.sockets()) if (s.ws !== ws && s.a.info.id === info.id) s.ws.close(4000, 'Replaced by a newer connection');
      ws.serializeAttachment({ info, enabled: !!msg.enabled });
      const devices = (await this.ctx.storage.get('devices')) || {};
      devices[info.id] = { ...devices[info.id], id: info.id, name: info.name, model: info.model, os: info.os, capabilities: info.capabilities, lastSeenAt: Date.now(), firstSeenAt: devices[info.id]?.firstSeenAt || Date.now() };
      await this.ctx.storage.put('devices', devices);
      ws.send(JSON.stringify({ type: 'welcome', version: VERSION }));
      return;
    }
    if (!a.info) return;
    if (msg.type === 'state') {
      a.enabled = !!msg.enabled;
      if (msg.device) Object.assign(a.info, msg.device);
      ws.serializeAttachment(a);
      if (!a.enabled) {
        for (const [id, p] of this.pending) if (p.socket === ws) { this.pending.delete(id); p.reject(new UserError(`Use was turned off on ${a.info.name}.`)); }
      }
    } else if (msg.type === 'tools') {
      // Tools this computer offers itself (desktop apps via accessibility). Kept in storage:
      // socket attachments are too small for schemas.
      const tools = (Array.isArray(msg.tools) ? msg.tools : []).filter((t) => t && /^desktop_[a-z_]+$/.test(t.name || '')).slice(0, 120);
      await this.ctx.storage.put(`tools:${a.info.id}`, tools.map((t) => ({ name: t.name, description: String(t.description || '').slice(0, 600), inputSchema: t.inputSchema || { type: 'object', properties: {} }, annotations: t.annotations })));
    } else if (msg.type === 'result') {
      const p = this.pending.get(msg.id);
      if (p) { this.pending.delete(msg.id); p.resolve(msg); }
    }
  }

  async webSocketClose(ws) {
    const a = ws.deserializeAttachment() || {};
    for (const [id, p] of this.pending) if (p.socket === ws) { this.pending.delete(id); p.reject(new UserError(`${a.info?.name || 'The computer'} disconnected.`)); }
    if (a.info) {
      const devices = (await this.ctx.storage.get('devices')) || {};
      if (devices[a.info.id]) { devices[a.info.id].lastSeenAt = Date.now(); await this.ctx.storage.put('devices', devices); }
    }
  }
  async webSocketError(ws) { return this.webSocketClose(ws); }
}
