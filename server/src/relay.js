'use strict';

// Open Use relay.
//   POST /mcp            MCP (Streamable HTTP, JSON responses). Auth: Bearer <agent key>.
//   WS   /device         Computers connect here (outbound from the app). Auth: owner key.
//   /api/*               Owner API for the app: devices, agent keys, activity.

const http = require('http');
const { URL } = require('url');
const { WebSocketServer } = require('ws');
const { Store, randomString } = require('./store');
const { TOOLS, toolsFor, validateArgs, INSTRUCTIONS } = require('./tools');

const VERSION = '0.1.0';
const CALL_TIMEOUT_MS = 90_000;


function createRelay({ dataDir, ownerKey: presetOwnerKey, log = console } = {}) {
  const store = new Store(dataDir);
  const newOwnerKey = store.ensureOwnerKey(presetOwnerKey || process.env.OPEN_USE_OWNER_KEY);

  /** id -> { ws, info, enabled, pending: Map } */
  const devices = new Map();
  const activity = []; // ring buffer of recent calls, newest last
  const listeners = new Set();

  const emit = (event) => {
    for (const fn of listeners) {
      try { fn(event); } catch {}
    }
  };

  function pushActivity(entry) {
    activity.push(entry);
    if (activity.length > 300) activity.shift();
    emit({ type: 'activity', entry });
  }

  function listComputers(token) {
    const known = { ...store.data.devices };
    for (const [id, d] of devices) known[id] = { ...known[id], ...d.info };
    return Object.values(known)
      .filter((d) => !token || !token.computers || token.computers.includes(d.id))
      .map((d) => {
        const live = devices.get(d.id);
        return {
          id: d.id,
          name: d.name,
          model: d.model,
          os: d.os,
          online: !!live,
          use_on: !!(live && live.enabled),
          capabilities: (live && live.info.capabilities) || d.capabilities || [],
          displays: live && live.info.displays,
          e2e: (live && live.info.e2e) || null, // public key for end-to-end encryption
          last_seen: live ? Date.now() : d.lastSeenAt,
        };
      });
  }

  function resolveComputer(token, requested) {
    const visible = listComputers(token);
    if (requested) {
      const q = String(requested).toLowerCase();
      const hit = visible.find((c) => c.id === requested) || visible.find((c) => (c.name || '').toLowerCase() === q) || visible.find((c) => (c.name || '').toLowerCase().includes(q));
      if (!hit) throw new UserError(`No computer named "${requested}". Available: ${visible.map((c) => c.name).join(', ') || 'none'}.`);
      return hit;
    }
    const on = visible.filter((c) => c.use_on);
    if (on.length === 1) return on[0];
    if (on.length === 0) {
      if (!visible.length) throw new UserError('No computers are registered with Open Use yet.');
      throw new UserError(`Use is off on every computer (${visible.map((c) => `${c.name}: ${c.online ? 'online, Use off' : 'offline'}`).join('; ')}). Ask the owner to turn Use on in the Open Use app.`);
    }
    throw new UserError(`Several computers have Use on: ${on.map((c) => c.name).join(', ')}. Pass "computer".`);
  }

  // Union of tools advertised by the online computers this token can reach.
  function extraTools(token) {
    const out = new Map();
    for (const c of listComputers(token)) {
      const dev = devices.get(c.id);
      for (const t of (dev && dev.tools) || []) if (!out.has(t.name)) out.set(t.name, { ...t, scope: 'desktop' });
    }
    return [...out.values()];
  }

  function callDevice(computer, tool, args, token, known, sealed = null) {
    const dev = devices.get(computer.id);
    if (!dev) throw new UserError(`${computer.name} is offline.`);
    if (!dev.enabled) throw new UserError(`Use is off on ${computer.name}. Ask the owner to turn it on in the Open Use app.`);
    const caps = dev.info.capabilities || [];
    const def = known || TOOLS.find((t) => t.name === tool) || { scope: 'desktop' };
    if (def.scope && !caps.includes(def.scope)) throw new UserError(`${computer.name} does not offer ${def.scope} control.`);

    const id = randomString(12);
    const started = Date.now();
    const entry = { id, at: started, tool, args: sealed ? { encrypted: true } : redact(args), agent: token.name, tokenId: token.id, computer: computer.name, computerId: computer.id, status: 'running', ...(sealed ? { e2e: true } : {}) };
    pushActivity(entry);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        dev.pending.delete(id);
        finish('error', 'Timed out');
        reject(new UserError(`${computer.name} did not answer within ${CALL_TIMEOUT_MS / 1000}s.`));
      }, CALL_TIMEOUT_MS);

      function finish(status, error) {
        entry.status = status;
        entry.ms = Date.now() - started;
        if (error) entry.error = String(error).slice(0, 300);
        emit({ type: 'activity', entry });
      }

      dev.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          if (msg.ok && msg.e2e) {
            finish('ok');
            resolve({ e2e: msg.e2e });
          } else if (msg.ok) {
            finish(msg.isError ? 'error' : 'ok');
            resolve(msg.isError ? { content: msg.content, isError: true } : msg.content);
          } else {
            finish('error', msg.error);
            reject(new UserError(msg.error || 'The computer reported an error.'));
          }
        },
        reject: (err) => {
          clearTimeout(timer);
          finish('error', err.message);
          reject(err);
        },
      });
      dev.ws.send(JSON.stringify(sealed ? { type: 'call', id, tool, args: {}, e2e: sealed, agent: { name: token.name, tokenId: token.id } } : { type: 'call', id, tool, args, agent: { name: token.name, tokenId: token.id } }));
    });
  }

  // ---------------- MCP ----------------
  async function handleRpc(msg, token) {
    const { id, method, params = {} } = msg;
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: params.protocolVersion || '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'open-use', title: 'Open Use', version: VERSION },
          instructions: INSTRUCTIONS,
        });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: toolsFor(token.scopes, extraTools(token)) });
      case 'tools/call': {
        const name = params.name;
        const args = params.arguments || {};
        const extra = extraTools(token);
        const lookup = (n) => TOOLS.find((t) => t.name === n) || extra.find((t) => t.name === n);
        const def = lookup(name);
        if (!def) return fail(-32602, `Unknown tool: ${name}`);
        if (def.scope && !token.scopes.includes(def.scope)) return reply(toolError(`This agent key does not allow ${def.scope} control.`));
        // End-to-end encrypted call: arguments are sealed for the computer, which checks them itself.
        const sealed = params._e2e && typeof params._e2e === 'object' ? params._e2e : null;
        if (sealed && name === 'list_computers') return reply(toolError('list_computers is not encrypted.'));
        const invalid = sealed ? null : validateArgs(def, args);
        if (invalid) return reply(toolError(invalid));
        if (name === 'batch' && !sealed) {
          for (const [i, st] of (args.steps || []).entries()) {
            const sd = lookup(st && st.tool);
            if (!sd || sd.name === 'batch' || sd.name === 'list_computers') return reply(toolError(`Step ${i + 1}: unknown tool ${st && st.tool}. Nothing was done.`));
            if (sd.scope && !token.scopes.includes(sd.scope)) return reply(toolError(`Step ${i + 1}: this agent key does not allow ${sd.scope} control. Nothing was done.`));
            const bad = validateArgs(sd, st.args || {});
            if (bad) return reply(toolError(`Step ${i + 1}: ${bad}`));
          }
        }
        store.touchToken(token);
        try {
          if (name === 'list_computers') {
            return reply({ content: [{ type: 'text', text: JSON.stringify(listComputers(token), null, 2) }] });
          }
          const computer = resolveComputer(token, args.computer);
          const { computer: _c, ...rest } = args;
          const out = await callDevice(computer, name, sealed ? {} : rest, token, def, sealed);
          if (out && out.e2e) return reply({ content: [{ type: 'text', text: 'End-to-end encrypted result. Connect with openuse-mcp to read it.' }], _e2e: out.e2e });
          const content = out && out.content ? out.content : out;
          return reply({ content: Array.isArray(content) && content.length ? content : [{ type: 'text', text: 'Done.' }], ...(out && out.isError ? { isError: true } : {}) });
        } catch (err) {
          if (err instanceof UserError) return reply(toolError(err.message));
          log.error('[open-use] tool failed', err);
          return reply(toolError('Internal error: ' + err.message));
        }
      }
      default:
        if (id === undefined || id === null) return null; // notification
        return fail(-32601, `Method not found: ${method}`);
    }
  }

  async function handleMcp(req, res, url) {
    if (req.method === 'GET') return send(res, 405, { error: 'This server answers with JSON; no SSE stream.' }, { Allow: 'POST' });
    if (req.method === 'DELETE') return send(res, 200, {});
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

    const secret = bearer(req) || url.searchParams.get('token');
    const token = store.findToken(secret);
    if (!token) {
      return send(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing or invalid Open Use agent key.' } }, { 'WWW-Authenticate': 'Bearer realm="open-use"' });
    }
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const batch = Array.isArray(body);
    const results = (await Promise.all((batch ? body : [body]).map((m) => handleRpc(m, token)))).filter(Boolean);
    if (!results.length) {
      res.writeHead(202);
      return res.end();
    }
    const headers = {};
    if (!batch && body.method === 'initialize') headers['Mcp-Session-Id'] = randomString(24);
    send(res, 200, batch ? results : results[0], headers);
  }

  // ---------------- Owner API ----------------
  async function handleApi(req, res, url) {
    if (!store.checkOwner(bearer(req))) return send(res, 401, { error: 'Owner key required' });
    const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
    const method = req.method;

    if (parts[1] === 'devices' && method === 'GET' && parts.length === 2) return send(res, 200, { devices: listComputers(null) });
    if (parts[1] === 'devices' && parts[3] === 'disable' && method === 'POST') {
      const dev = devices.get(parts[2]);
      if (dev) dev.ws.send(JSON.stringify({ type: 'set-enabled', enabled: false, reason: 'remote' }));
      return send(res, 200, { ok: !!dev });
    }
    if (parts[1] === 'devices' && parts.length === 3 && method === 'DELETE') {
      if (devices.has(parts[2])) return send(res, 409, { error: 'Computer is online' });
      store.forgetDevice(parts[2]);
      return send(res, 200, { ok: true });
    }
    if (parts[1] === 'tokens' && method === 'GET') return send(res, 200, { tokens: store.listTokens() });
    if (parts[1] === 'tokens' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      return send(res, 201, store.createToken(body));
    }
    if (parts[1] === 'tokens' && parts.length === 3 && method === 'DELETE') {
      const ok = store.revokeToken(parts[2]);
      return send(res, ok ? 200 : 404, { ok });
    }
    if (parts[1] === 'activity' && method === 'GET') return send(res, 200, { activity: activity.slice(-150) });
    return send(res, 404, { error: 'Not found' });
  }

  // ---------------- HTTP + WS ----------------
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    try {
      if (url.pathname === '/mcp' || url.pathname === '/mcp/') return await handleMcp(req, res, url);
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (url.pathname === '/health' || url.pathname === '/') return send(res, 200, { name: 'open-use', version: VERSION, computers: devices.size });
      send(res, 404, { error: 'Not found' });
    } catch (err) {
      log.error('[open-use] request failed', err);
      if (!res.headersSent) send(res, 500, { error: 'Internal error' });
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/device' || !store.checkOwner(bearer(req) || url.searchParams.get('key'))) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => onDevice(ws));
  });

  function onDevice(ws) {
    let dev = null;
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.type === 'hello') {
        const info = { id: String(msg.device.id), name: msg.device.name, model: msg.device.model, os: msg.device.os, capabilities: msg.device.capabilities || [], displays: msg.device.displays };
        const old = devices.get(info.id);
        if (old && old.ws !== ws) old.ws.close(4000, 'Replaced by a newer connection');
        if (msg.e2e && typeof msg.e2e.key === 'string' && msg.e2e.key.length < 4000 && /^[A-Za-z0-9_-]+$/.test(msg.e2e.key)) info.e2e = msg.e2e.key;
        dev = { ws, info, enabled: !!msg.enabled, pending: new Map() };
        devices.set(info.id, dev);
        store.rememberDevice({ id: info.id, name: info.name, model: info.model, os: info.os, capabilities: info.capabilities });
        ws.send(JSON.stringify({ type: 'welcome', version: VERSION }));
        emit({ type: 'devices' });
        log.info?.(`[open-use] ${info.name} connected (Use ${dev.enabled ? 'on' : 'off'})`);
      } else if (!dev) {
        return;
      } else if (msg.type === 'state') {
        dev.enabled = !!msg.enabled;
        if (msg.device) Object.assign(dev.info, msg.device);
        if (!dev.enabled) {
          for (const p of dev.pending.values()) p.reject(new UserError(`Use was turned off on ${dev.info.name}.`));
          dev.pending.clear();
        }
        emit({ type: 'devices' });
      } else if (msg.type === 'tools') {
        dev.tools = (Array.isArray(msg.tools) ? msg.tools : []).filter((t) => t && /^desktop_[a-z_]+$/.test(t.name || '')).slice(0, 120);
      } else if (msg.type === 'result') {
        const p = dev.pending.get(msg.id);
        if (p) {
          dev.pending.delete(msg.id);
          p.resolve(msg);
        }
      }
    });
    ws.on('close', () => {
      if (dev && devices.get(dev.info.id) === dev) {
        devices.delete(dev.info.id);
        for (const p of dev.pending.values()) p.reject(new UserError(`${dev.info.name} disconnected.`));
        store.rememberDevice({ id: dev.info.id });
        emit({ type: 'devices' });
      }
    });
  }

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 20_000);
  server.on('close', () => clearInterval(heartbeat));

  return {
    server,
    newOwnerKey,
    listen(port, host) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve(server.address()));
      });
    },
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      return new Promise((r) => server.close(() => r()));
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

class UserError extends Error {}

function toolError(text) {
  return { content: [{ type: 'text', text }], isError: true };
}

function redact(args) {
  const out = { ...args };
  delete out.computer;
  if (typeof out.text === 'string' && out.text.length > 120) out.text = out.text.slice(0, 117) + '…';
  return out;
}

function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 4 * 1024 * 1024) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

module.exports = { createRelay, VERSION };
