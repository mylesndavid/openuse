// Same flow against the Cloudflare Worker (wrangler dev), including the real invite claim
// through `openuse-mcp claim`. Usage: node test/e2e-cloud.js http://localhost:8799
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn, execFileSync } = require('child_process');
const appDir = path.join(__dirname, '../app');
const { Link } = require(path.join(appDir, 'src/link'));
const { E2EDevice } = require(path.join(appDir, 'src/e2e-device'));
const server = process.argv[2] || 'http://localhost:8799';
const SECRET = 'cloud-secret-' + Math.random().toString(36).slice(2);
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) bad++; };
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ou-e2e-cloud-'));
  const acct = await (await fetch(server + '/api/accounts', { method: 'POST' })).json();
  const api = async (m, p, b) => (await fetch(server + p, { method: m, headers: { Authorization: `Bearer ${acct.ownerKey}`, 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) })).json();
  const dev = await new E2EDevice({ file: path.join(tmp, 'keys.json') }).load();
  const link = new Link({
    getDevice: () => ({ id: 'mac_cloudtest', name: 'Cloud Test Mac', model: 'Mac', os: 'macOS', capabilities: ['desktop', 'browser'], displays: [{ index: 1, width: 1512, height: 982 }] }),
    isEnabled: () => true, e2e: dev,
    execute: async (msg) => ({ content: [{ type: 'text', text: `${msg.tool} ${JSON.stringify(msg.args)}` }] }),
  });
  link.connect(server, acct.ownerKey);
  await new Promise((r) => { const t = setInterval(() => { if (link.status === 'online') { clearInterval(t); r(); } }, 50); });
  link.pushState(); // also checks the state message doesn't overflow the socket attachment

  const inv = await api('POST', '/api/invites', {});
  const url = `${inv.url.replace(/^https?:\/\/[^/]+/, server)}#${dev.createPairing({ scopes: inv.scopes, inviteId: inv.id })}`;
  const cfg = path.join(tmp, 'agent.json');
  const env = { ...process.env, OPEN_USE_CONFIG: cfg };
  const claimOut = execFileSync(process.execPath, [path.join(__dirname, '../agent/bin.js'), 'claim', url, 'Cloud Agent'], { env }).toString();
  check(/Paired as "Cloud Agent"/.test(claimOut), 'claim with the invite link pairs the agent');
  check((fs.statSync(cfg).mode & 0o777) === 0o600, 'agent key file is private (600)');

  const bridge = spawn(process.execPath, [path.join(__dirname, '../agent/bin.js')], { env });
  let out = ''; const waiting = new Map(); let nextId = 1;
  bridge.stdout.on('data', (d) => { out += d; let i; while ((i = out.indexOf('\n')) >= 0) { const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1); waiting.get(m.id)?.(m); } });
  bridge.stderr.on('data', (d) => process.stderr.write('[bridge] ' + d));
  const rpc = (method, params) => new Promise((r) => { const id = nextId++; waiting.set(id, r); bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  await rpc('initialize', {});
  const list = JSON.parse((await rpc('tools/call', { name: 'list_computers', arguments: {} })).result.content[0].text);
  check(list[0] && list[0].encrypted, 'cloud lists the computer with its key, fingerprint matches');
  const r = await rpc('tools/call', { name: 'type_text', arguments: { text: SECRET } });
  check(r.result.content[0].text.includes(SECRET), 'encrypted call through the cloud relay');
  const b = await rpc('tools/call', { name: 'batch', arguments: { steps: [{ tool: 'click', args: { x: 1, y: 1 } }, { tool: 'type_text', args: { text: 'hi' } }] } });
  check(!b.result.isError, 'encrypted batch call');
  const act = (await api('GET', '/api/activity')).activity;
  check(act.length >= 2 && act.every((a) => !JSON.stringify(a).includes(SECRET) && a.e2e), 'cloud activity: encrypted, no secret');
  const tokens = (await api('GET', '/api/tokens')).tokens;
  check(dev.pairedTokenIds().includes(tokens[0].id), 'pairing bound to the claimed agent key');
  bridge.kill(); link.close(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
