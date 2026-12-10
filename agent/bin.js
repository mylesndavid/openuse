#!/usr/bin/env node
'use strict';

// openuse-mcp: a local MCP server (stdio) for agents. It seals every tool call for the
// target computer with post-quantum end-to-end encryption, so the relay only passes boxes.
//
//   openuse-mcp claim '<invite link with #e2e=...>' "Agent name"   pair once
//   openuse-mcp                                                     run the MCP server (stdio)
//   openuse-mcp status                                              show pairings

const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('./e2e');

const CONFIG = process.env.OPEN_USE_CONFIG || path.join(os.homedir(), '.config', 'openuse', 'agent.json');
const VERSION = require('./package.json').version;

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return { pairings: [] }; }
}
function saveConfig(c) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2), { mode: 0o600 });
  fs.chmodSync(CONFIG, 0o600);
}
const die = (msg) => { process.stderr.write(msg + '\n'); process.exit(1); };

// ---------------- claim ----------------
async function claim(link, name) {
  if (!link) die('Usage: openuse-mcp claim \'<invite link>\' "Agent name"');
  const pair = E.parseInviteFragment(link);
  if (!pair) die('This link has no end-to-end part (#e2e=...). Copy the whole invite link, including everything after #.');
  const url = new URL(link.split('#')[0]);
  const res = await fetch(url.href, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name || 'Agent' }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.key) die(body.error || `Claim failed (${res.status}).`);
  const c = loadConfig();
  c.pairings.push({ server: url.origin, key: body.key, secret: pair.secret, fp: pair.fp, name: body.name || name || 'Agent', pairedAt: Date.now() });
  saveConfig(c);
  process.stdout.write(`Paired as "${body.name}". Keys saved in ${CONFIG} (keep that file private).

Add the MCP server to your client. It runs locally and needs no headers:
  Claude Code:  claude mcp add open-use -- npx -y https://openuse.sh/mcp.tgz
  Codex:        codex mcp add open-use -- npx -y https://openuse.sh/mcp.tgz
  JSON config:  { "mcpServers": { "open-use": { "command": "npx", "args": ["-y", "https://openuse.sh/mcp.tgz"] } } }

Then call list_computers and screenshot to check it works.
`);
}

function status() {
  const c = loadConfig();
  if (!c.pairings.length) return process.stdout.write('Not paired yet. Run: openuse-mcp claim \'<invite link>\' "Agent name"\n');
  for (const p of c.pairings) process.stdout.write(`${p.name}  ${p.server}  computer key ${p.fp.slice(0, 12)}  paired ${new Date(p.pairedAt).toLocaleString()}\n`);
}

// ---------------- relay calls ----------------
async function relayRpc(server, key, method, params) {
  const res = await fetch(server.replace(/\/+$/, '') + '/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await res.json().catch(() => null);
  if (!body) throw new Error(`Relay answered ${res.status}.`);
  if (body.error) throw new Error(body.error.message || 'Relay error.');
  return body.result;
}

// Each pairing may use its own key (one per invite); group them by account.
function accounts(c) {
  const seen = new Map();
  for (const p of c.pairings.slice().reverse()) {
    const id = `${p.server}|${p.key.split('_')[1]}`;
    if (!seen.has(id)) seen.set(id, p);
  }
  return [...seen.values()];
}

let cache = { at: 0, list: [] };
async function computers(c, fresh = false) {
  if (!fresh && Date.now() - cache.at < 10_000) return cache.list;
  const out = [];
  for (const a of accounts(c)) {
    try {
      const r = await relayRpc(a.server, a.key, 'tools/call', { name: 'list_computers', arguments: {} });
      const list = JSON.parse(r.content[0].text);
      for (const comp of list) {
        const fp = comp.e2e ? E.fingerprint(comp.e2e) : null;
        // Only trust a key whose fingerprint came from the invite link, never the relay alone.
        const pairing = fp && c.pairings.filter((p) => p.server === a.server && p.fp === fp).pop();
        out.push({ ...comp, e2e: undefined, encrypted: !!pairing, pairing, publicKey: comp.e2e, server: a.server });
      }
    } catch (err) {
      process.stderr.write(`[openuse-mcp] ${a.server}: ${err.message}\n`);
    }
  }
  cache = { at: Date.now(), list: out };
  return out;
}

function pick(list, requested) {
  if (requested) {
    const q = String(requested).toLowerCase();
    const hit = list.find((x) => x.id === requested) || list.find((x) => (x.name || '').toLowerCase() === q) || list.find((x) => (x.name || '').toLowerCase().includes(q));
    if (!hit) throw new Error(`No computer named "${requested}". Available: ${list.map((x) => x.name).join(', ') || 'none'}.`);
    return hit;
  }
  const paired = list.filter((x) => x.encrypted);
  const on = paired.filter((x) => x.use_on);
  if (on.length === 1) return on[0];
  if (on.length > 1) throw new Error(`Several computers have Use on: ${on.map((x) => x.name).join(', ')}. Pass "computer".`);
  if (paired.length === 1) return paired[0]; // the relay will ask the owner to turn Use on
  if (!paired.length) throw new Error('No paired computer. Ask the owner for a new invite in Open Use and run: openuse-mcp claim \'<link>\' "Your name"');
  throw new Error(`Use is off on ${paired.map((x) => x.name).join(', ')}. Ask the owner to turn it on.`);
}

const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });

async function callTool(c, name, args) {
  if (name === 'list_computers') {
    const list = await computers(c, true);
    return { content: [{ type: 'text', text: JSON.stringify(list.map(({ pairing, publicKey, server, ...x }) => x), null, 2) }] };
  }
  const { computer: requested, ...rest } = args || {};
  let target = pick(await computers(c), requested);
  if (!target.encrypted) {
    target = pick(await computers(c, true), requested); // maybe the key changed; check once more
    if (!target.encrypted) {
      return toolError(target.publicKey
        ? `${target.name}'s encryption key doesn't match the one from your invite, so nothing was sent. If the owner reinstalled Open Use, ask them for a new invite.`
        : `${target.name} isn't paired for end-to-end encryption (it may run an older Open Use). Nothing was sent.`);
    }
  }
  const p = target.pairing;
  const sealed = await E.sealRequest({ computerPublic: target.publicKey, pairingSecret: p.secret, tool: name, args: rest });
  const r = await relayRpc(p.server, p.key, 'tools/call', { name, arguments: { computer: target.id }, _e2e: sealed.envelope });
  if (!r || !r._e2e) {
    // Not from the computer: the relay answered by itself (Use off, offline, key revoked...).
    const text = (r && r.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n') || 'No answer.';
    return toolError(`Relay: ${text}`);
  }
  const out = await sealed.open(r._e2e);
  if (out.ok === false) return toolError(out.error || 'The computer reported an error.');
  const content = Array.isArray(out.content) && out.content.length ? out.content : [{ type: 'text', text: 'Done.' }];
  return { content, ...(out.isError ? { isError: true } : {}) };
}

// ---------------- MCP over stdio ----------------
async function serve() {
  const c = loadConfig();
  const primary = c.pairings[c.pairings.length - 1];
  const write = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

  async function handle(msg) {
    const { id, method, params = {} } = msg;
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    if (id === undefined || id === null) return null; // notifications
    try {
      switch (method) {
        case 'initialize': {
          let instructions = '';
          if (primary) { try { instructions = (await relayRpc(primary.server, primary.key, 'initialize', params)).instructions || ''; } catch {} }
          else instructions = 'Not paired yet. Ask your user for an Open Use invite link, then run: npx -y https://openuse.sh/mcp.tgz claim \'<link>\' "Your name"';
          return reply({ protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'open-use', title: 'Open Use (end-to-end encrypted)', version: VERSION }, instructions });
        }
        case 'ping': return reply({});
        case 'tools/list':
          if (!primary) return reply({ tools: [] });
          return reply(await relayRpc(primary.server, primary.key, 'tools/list', {}));
        case 'tools/call':
          if (!primary) return reply(toolError('Not paired yet. Run: npx -y https://openuse.sh/mcp.tgz claim \'<invite link>\' "Your name"'));
          return reply(await callTool(c, params.name, params.arguments));
        default:
          return fail(-32601, `Method not found: ${method}`);
      }
    } catch (err) {
      return method === 'tools/call' ? reply(toolError(err.message)) : fail(-32603, err.message);
    }
  }

  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
      Promise.resolve(handle(msg)).then((r) => r && write(r));
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'claim') claim(rest[0], rest[1]).catch((e) => die(e.message));
else if (cmd === 'status') status();
else if (cmd === '--version' || cmd === '-v') process.stdout.write(VERSION + '\n');
else if (!cmd) serve();
else die('Usage: openuse-mcp [claim <invite link> "name" | status]');
