// End-to-end test: self-hosted relay + simulated computer (real Link + E2EDevice) + the
// openuse-mcp bridge over stdio. Also records every byte the relay sends to the computer
// and back to the agent, and checks the secret text never appears there.
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');
const appDir = path.join(__dirname, '../app');
const { createRelay } = require(path.join(appDir, 'src/relay/relay'));
const { Link } = require(path.join(appDir, 'src/link'));
const { E2EDevice } = require(path.join(appDir, 'src/e2e-device'));

const SECRET = 'hunter2-very-secret-password';
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) bad++; };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ou-e2e-'));
  const ownerKey = 'ouk_test_' + 'x'.repeat(30);
  const relay = createRelay({ dataDir: path.join(tmp, 'relay'), ownerKey, log: { info() {}, error() {}, warn() {} } });
  const addr = await relay.listen(0, '127.0.0.1');
  const server = `http://127.0.0.1:${addr.port}`;
  const api = async (m, p, b) => (await fetch(server + p, { method: m, headers: { Authorization: `Bearer ${ownerKey}`, 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) })).json();

  // Computer
  const dev = await new E2EDevice({ file: path.join(tmp, 'keys.json') }).load();
  const seenByComputer = [];
  let requireE2E = false;
  const link = new Link({
    getDevice: () => ({ id: 'mac_test', name: 'Test Mac', model: 'Mac', os: 'macOS', capabilities: ['desktop', 'browser'], displays: [] }),
    isEnabled: () => true,
    e2e: dev,
    requireE2E: () => requireE2E,
    execute: async (msg) => {
      seenByComputer.push(msg);
      if (msg.tool === 'type_text') return { content: [{ type: 'text', text: `typed ${msg.args.text}` }] };
      if (msg.tool === 'screenshot') return { content: [{ type: 'image', data: Buffer.from('PNG ' + SECRET).toString('base64'), mimeType: 'image/png' }] };
      throw new Error('boom ' + SECRET);
    },
  });
  // Spy on what the relay sends to the computer and gets back.
  const wire = [];
  const origOpen = link._open.bind(link);
  link._open = () => { origOpen(); const ws = link.ws; const send = ws.send.bind(ws); ws.send = (d, ...r) => { wire.push(String(d)); return send(d, ...r); }; ws.on('message', (d) => wire.push(String(d))); };
  link.connect(server, ownerKey);
  await new Promise((r) => { const t = setInterval(() => { if (link.status === 'online') { clearInterval(t); r(); } }, 50); });

  // Owner makes an agent key + pairing (what the app's invite does).
  const tok = await api('POST', '/api/tokens', { name: 'Test Agent' });
  const frag = dev.createPairing({});
  const E = require(path.join(appDir, 'src/e2e'));
  const pair = E.parseInviteFragment('x#' + frag);
  const cfg = path.join(tmp, 'agent.json');
  fs.writeFileSync(cfg, JSON.stringify({ pairings: [{ server, key: tok.secret, secret: pair.secret, fp: pair.fp, name: 'Test Agent', pairedAt: Date.now() }] }));

  // Bridge over stdio, with a spy on what it receives from the relay (via fetch)
  const bridge = spawn(process.execPath, [path.join(__dirname, '../agent/bin.js')], { env: { ...process.env, OPEN_USE_CONFIG: cfg } });
  let out = '', waiting = new Map(), nextId = 1;
  bridge.stdout.on('data', (d) => { out += d; let i; while ((i = out.indexOf('\n')) >= 0) { const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1); waiting.get(m.id)?.(m); } });
  bridge.stderr.on('data', (d) => process.stderr.write('[bridge] ' + d));
  const rpc = (method, params) => new Promise((r) => { const id = nextId++; waiting.set(id, r); bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });

  const init = await rpc('initialize', { protocolVersion: '2025-06-18' });
  check(init.result.serverInfo.title.includes('encrypted'), 'bridge initializes');
  const tools = await rpc('tools/list', {});
  check(tools.result.tools.some((t) => t.name === 'type_text'), 'tools list comes through');
  const list = await rpc('tools/call', { name: 'list_computers', arguments: {} });
  check(JSON.parse(list.result.content[0].text)[0].encrypted === true, 'computer shows as encrypted (fingerprint matches invite)');

  const typed = await rpc('tools/call', { name: 'type_text', arguments: { text: SECRET } });
  check(typed.result.content[0].text === `typed ${SECRET}`, 'type_text round trip, decrypted result');
  const shot = await rpc('tools/call', { name: 'screenshot', arguments: {} });
  check(shot.result.content[0].type === 'image' && Buffer.from(shot.result.content[0].data, 'base64').toString().includes(SECRET), 'screenshot comes back sealed and opens');
  const err = await rpc('tools/call', { name: 'click', arguments: { x: 1, y: 2 } });
  check(err.result.isError && err.result.content[0].text.includes('boom'), 'computer errors come back sealed');
  check(seenByComputer.some((m) => m.tool === 'type_text' && m.args.text === SECRET && m.e2e === true), 'computer got the real arguments');

  const activity = (await api('GET', '/api/activity')).activity;
  check(activity.every((a) => !JSON.stringify(a).includes(SECRET)), 'relay activity log has no secret');
  check(activity.filter((a) => a.e2e).length >= 3, 'relay logs calls as encrypted');
  check(wire.length > 3 && wire.every((w) => !w.includes(SECRET)), `nothing on the relay<->computer wire contains the secret (${wire.length} frames)`);

  // A malicious relay injecting a plain call is refused once "encrypted only" is on.
  requireE2E = true;
  const plain = await fetch(server + '/mcp', { method: 'POST', headers: { Authorization: `Bearer ${tok.secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'type_text', arguments: { text: 'injected' } } }) }).then((r) => r.json());
  check(plain.result.isError && /only accepts end-to-end/.test(plain.result.content[0].text), 'plain call refused when encrypted-only is on');
  const still = await rpc('tools/call', { name: 'type_text', arguments: { text: 'ok' } });
  check(still.result.content[0].text === 'typed ok', 'encrypted call still works when encrypted-only is on');

  // Scope enforcement on the computer: a pairing made for browser only can't type.
  const tok2 = await api('POST', '/api/tokens', { name: 'Browser Agent' });
  const p2 = E.parseInviteFragment('x#' + dev.createPairing({ scopes: ['browser'] }));
  fs.writeFileSync(cfg, JSON.stringify({ pairings: [{ server, key: tok2.secret, secret: p2.secret, fp: p2.fp, name: 'B', pairedAt: Date.now() }] }));
  const b2 = spawn(process.execPath, [path.join(__dirname, '../agent/bin.js')], { env: { ...process.env, OPEN_USE_CONFIG: cfg } });
  const one = (method, params) => new Promise((r) => { let o = ''; b2.stdout.on('data', (d) => { o += d; if (o.includes('\n')) r(JSON.parse(o.split('\n')[0])); }); b2.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n'); });
  const denied = await one('tools/call', { name: 'type_text', arguments: { text: 'x' } });
  check(denied.result.isError && /allowed desktop/.test(denied.result.content[0].text), 'computer enforces the invite scopes');
  b2.kill();

  // The pairing is bound to the first key that used it: another key can't reuse it.
  const tok3 = await api('POST', '/api/tokens', { name: 'Thief' });
  fs.writeFileSync(cfg, JSON.stringify({ pairings: [{ server, key: tok3.secret, secret: pair.secret, fp: pair.fp, name: 'T', pairedAt: Date.now() }] }));
  const b3 = spawn(process.execPath, [path.join(__dirname, '../agent/bin.js')], { env: { ...process.env, OPEN_USE_CONFIG: cfg } });
  const one3 = (method, params) => new Promise((r) => { let o = ''; b3.stdout.on('data', (d) => { o += d; if (o.includes('\n')) r(JSON.parse(o.split('\n')[0])); }); b3.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n'); });
  const stolen = await one3('tools/call', { name: 'type_text', arguments: { text: 'x' } });
  check(stolen.result.isError && /another agent key/.test(stolen.result.content[0].text), 'pairing secret is useless with another agent key');
  b3.kill();

  bridge.kill(); link.close(); await relay.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(bad ? `${bad} FAILED` : 'all passed');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
