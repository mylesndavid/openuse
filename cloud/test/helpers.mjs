// Test rig: the real Worker under wrangler dev (local Durable Objects), a fake Configure
// we control, and a fake computer on the WebSocket.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const KEY = 'sk_test_openuse_rig';

// ---------- fake Configure ----------
export function fakeConfigure() {
  const f = {
    calls: [],
    sessions: new Map(), // id -> { status, ref, failure }
    profiles: new Map(), // partner_ref -> profile JSON
    mode: {}, // { mint, session, profile }: 'ok' | '500' | '401' | 'hang' | 'text'; delays in ms
    profileReads: (ref) => f.calls.filter((c) => c.path === '/v1/profile' && (!ref || c.userId === ref)).length,
    reset() { f.calls.length = 0; f.mode = {}; },
  };
  const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const behave = (res, m) => {
    if (m === 'hang') return true; // never answer
    if (m === '500') { send(res, 500, { error: { message: 'boom' } }); return true; }
    if (m === '401') { send(res, 401, { error: { message: 'bad key' } }); return true; }
    if (m === 'text') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html>oops</html>'); return true; }
    return false;
  };
  f.server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    const u = new URL(req.url, 'http://x');
    const call = { method: req.method, path: u.pathname, key: req.headers['x-api-key'], userId: req.headers['x-user-id'], body, at: Date.now() };
    f.calls.push(call);
    if (call.key !== KEY) return send(res, 401, { error: { message: 'No API key provided.' } });
    if (req.method === 'POST' && u.pathname === '/v1/flows/sessions') {
      if (f.mode.mintDelay) await new Promise((r) => setTimeout(r, f.mode.mintDelay));
      if (behave(res, f.mode.mint)) return;
      const id = f.mode.mintId || randomUUID();
      f.sessions.set(id, { status: 'created', ref: body.partner_ref, failure: null });
      return send(res, 201, { id, status: 'created', partner_ref: body.partner_ref, url: f.mode.mintUrl || `https://accounts.configure.dev/f/cfgfh_${id}`, expires_at: new Date(Date.now() + 15 * 60_000).toISOString() });
    }
    const sm = u.pathname.match(/^\/v1\/flows\/sessions\/([^/]+)$/);
    if (req.method === 'GET' && sm) {
      if (f.mode.sessionDelay) await new Promise((r) => setTimeout(r, f.mode.sessionDelay));
      if (behave(res, f.mode.session)) return;
      const s = f.sessions.get(sm[1]);
      if (!s) return send(res, 404, { error: { message: 'Flow session not found.' } });
      return send(res, 200, { id: sm[1], status: s.status, failure: s.failure, partner_ref: s.ref });
    }
    if (req.method === 'GET' && u.pathname === '/v1/profile') {
      if (f.mode.profileDelay) await new Promise((r) => setTimeout(r, f.mode.profileDelay));
      if (behave(res, f.mode.profile)) return;
      return send(res, 200, f.profiles.get(call.userId) || { linked: false, identity: {}, preferences: [], imports: {} });
    }
    send(res, 404, { error: { message: 'Not found' } });
  });
  return new Promise((r) => f.server.listen(0, '127.0.0.1', () => { f.url = `http://127.0.0.1:${f.server.address().port}`; r(f); }));
}

// ---------- the Worker ----------
export async function startWorker({ vars = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'openuse-test-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const args = ['-y', 'wrangler@4', 'dev', '--port', String(port), '--ip', '127.0.0.1', '--persist-to', dir, '--show-interactive-dev-session=false', '--inspector-port', String(port + 1)];
  for (const [k, v] of Object.entries(vars)) args.push('--var', `${k}:${v}`);
  const proc = spawn('npx', args, { cwd: path.join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 240; i++) {
    try { if ((await fetch(base + '/health')).ok) break; } catch {}
    if (proc.exitCode !== null) throw new Error('wrangler exited:\n' + log);
    await new Promise((r) => setTimeout(r, 250));
    if (i === 239) throw new Error('wrangler never came up:\n' + log);
  }
  return { base, log: () => log, stop: async () => { proc.kill('SIGTERM'); await new Promise((r) => setTimeout(r, 300)); rmSync(dir, { recursive: true, force: true }); } };
}

// ---------- clients ----------
export async function newAccount(base) {
  // The Worker allows 20 accounts per IP per hour; give each test account its own.
  const r = await fetch(base + '/api/accounts', { method: 'POST', headers: { 'CF-Connecting-IP': '10.0.' + Math.floor(Math.random() * 250) + '.' + Math.floor(Math.random() * 250) } });
  if (r.status !== 201) throw new Error('account: ' + r.status + ' ' + (await r.text()));
  return r.json(); // { account, ownerKey }
}
export async function owner(base, key, method, p, body) {
  const r = await fetch(base + p, { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  let json = null;
  try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
export async function agentKey(base, ownerKey, name = 'Test Agent') {
  const r = await owner(base, ownerKey, 'POST', '/api/tokens', { name });
  return r.json.secret;
}
let rpcId = 1;
export async function mcp(base, secret, method, params = {}) {
  const r = await fetch(base + '/mcp', { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }) });
  const j = await r.json();
  return j.result ?? j;
}
export const callTool = (base, secret, name, args = {}) => mcp(base, secret, 'tools/call', { name, arguments: args });
export const toolNames = async (base, secret) => (await mcp(base, secret, 'tools/list')).tools.map((t) => t.name);
export const textOf = (r) => (r.content || []).map((c) => c.text).join('\n');

// A computer on the WebSocket, as the Mac app would be.
export function device(base, ownerKey, { enabled = true, id = 'mac-' + Math.random().toString(36).slice(2, 8), name = 'Test Mac' } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/device?key=' + encodeURIComponent(ownerKey));
    ws.onerror = (e) => reject(new Error('ws error ' + (e.message || '')));
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', device: { id, name, model: 'Mac', os: 'macOS', capabilities: ['desktop', 'browser'] }, enabled }));
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.type === 'welcome') resolve({ ws, id, setEnabled: (on) => ws.send(JSON.stringify({ type: 'state', enabled: on })), close: () => ws.close() });
    };
  });
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
