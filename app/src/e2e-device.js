'use strict';

// The computer's side of end-to-end encryption: its long-term X-Wing key, and one pairing
// per invited agent. Stored encrypted with the OS keychain when available (Electron safeStorage).

const fs = require('fs');
const E = require('./e2e');
const { TOOLS, validateArgs } = require('./relay/tools');

// The relay can't see encrypted arguments, so the computer checks scopes and arguments itself.
function checkCall(tool, args, scopes, inBatch = false) {
  const def = TOOLS.find((t) => t.name === tool);
  const ax = /^desktop_[a-z_]+$/.test(tool);
  if (!def && !ax) throw new Error(`Unknown tool: ${tool}`);
  if (tool === 'list_computers' || (inBatch && tool === 'batch')) throw new Error(`${tool} can't run here.`);
  const scope = ax ? 'desktop' : def.scope;
  if (scope && !scopes.includes(scope)) throw new Error(`This agent isn't allowed ${scope} control.`);
  const bad = def ? validateArgs(def, args || {}) : null;
  if (bad) throw new Error(bad);
  if (tool === 'batch') {
    for (const [i, st] of (args.steps || []).entries()) {
      try { checkCall(st && st.tool, (st && st.args) || {}, scopes, true); } catch (err) { throw new Error(`Step ${i + 1}: ${err.message} Nothing was done.`); }
    }
  }
}

const UNUSED_PAIRING_TTL = 8 * 24 * 3600_000; // invites last up to 7 days

class E2EDevice {
  constructor({ file, protect = null, unprotect = null }) {
    this.file = file;
    this.protect = protect;
    this.unprotect = unprotect;
    this.data = null;
    this.seen = new Map();
  }

  async load() {
    if (this.data) return this;
    if (fs.existsSync(this.file)) {
      // Never overwrite keys we can't read (say, the keychain is locked): that would unpair every agent.
      const raw = fs.readFileSync(this.file);
      this.data = JSON.parse(this.unprotect ? this.unprotect(raw) : raw.toString());
    }
    if (!this.data || !this.data.identity) {
      this.data = { identity: await E.generateIdentity(), pairings: [] };
      this.save();
    }
    return this;
  }

  save() {
    const json = JSON.stringify(this.data);
    fs.writeFileSync(this.file, this.protect ? this.protect(json) : json, { mode: 0o600 });
  }

  publicKey() { return this.data.identity.public; }
  fingerprint() { return E.fingerprint(this.data.identity.public); }

  // A fresh pairing for one invite. Returns the #fragment to append to the invite URL.
  createPairing({ scopes = ['desktop', 'browser'], inviteId = null } = {}) {
    const now = Date.now();
    this.data.pairings = this.data.pairings.filter((p) => p.tokenId || now - p.createdAt < UNUSED_PAIRING_TTL);
    const secret = E.newPairingSecret();
    this.data.pairings.push({ pid: E.pairingId(secret), secret, scopes, inviteId, createdAt: now, tokenId: null });
    this.save();
    return E.inviteFragment(secret, this.fingerprint());
  }

  // Forget pairings whose agent key was revoked, so a revoked agent can't come back.
  forgetToken(tokenId) {
    const before = this.data.pairings.length;
    this.data.pairings = this.data.pairings.filter((p) => p.tokenId !== tokenId);
    if (this.data.pairings.length !== before) this.save();
  }

  // Keep only pairings whose agent key still exists (call with the server's token list).
  syncTokens(tokenIds) {
    const live = new Set(tokenIds);
    const before = this.data.pairings.length;
    const settled = Date.now() - 5 * 60_000; // a just-paired agent may be newer than the list
    this.data.pairings = this.data.pairings.filter((p) => !p.tokenId || live.has(p.tokenId) || (p.firstUsedAt || 0) > settled);
    if (this.data.pairings.length !== before) this.save();
  }

  pairedTokenIds() { return this.data.pairings.filter((p) => p.tokenId).map((p) => p.tokenId); }

  // Opens an encrypted call. The first call binds the pairing to the agent key that made it;
  // later calls through another key are refused.
  async open(msg) {
    const o = await E.openRequest({
      identity: this.data.identity,
      envelope: msg.e2e,
      findPairing: (pid) => this.data.pairings.find((p) => p.pid === pid) || null,
      seen: this.seen,
    });
    if (o.tool !== msg.tool) throw new Error('Encrypted call doesn’t match its tool name. Refused.');
    const tokenId = msg.agent && msg.agent.tokenId;
    if (!tokenId) throw new Error('Encrypted call without an agent key. Refused.');
    if (!o.pairing.tokenId) {
      o.pairing.tokenId = tokenId;
      o.pairing.agent = msg.agent.name || null;
      o.pairing.firstUsedAt = Date.now();
      this.save();
    } else if (o.pairing.tokenId !== tokenId) {
      throw new Error('This pairing belongs to another agent key. Refused.');
    }
    const scopes = o.pairing.scopes || ['desktop', 'browser'];
    try { checkCall(o.tool, o.args, scopes); } catch (err) { err.seal = o.sealResponse; throw err; }
    return { tool: o.tool, args: o.args, scopes, seal: o.sealResponse };
  }
}

module.exports = { E2EDevice };
