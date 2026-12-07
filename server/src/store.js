'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomString(len) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

class Store {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'open-use-relay.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.data = { ownerKeyHash: null, tokens: [], devices: {} };
    try {
      this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {}
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  // Owner key: the account key. Apps on your computers use it to register and
  // manage agent keys. Returns the plaintext only when it is first created.
  ensureOwnerKey(preset) {
    if (preset) {
      if (this.data.ownerKeyHash !== hash(preset)) {
        this.data.ownerKeyHash = hash(preset);
        this.save();
      }
      return preset;
    }
    if (this.data.ownerKeyHash) return null;
    const key = 'ouk_' + randomString(40);
    this.data.ownerKeyHash = hash(key);
    this.save();
    return key;
  }

  checkOwner(key) {
    return !!key && !!this.data.ownerKeyHash && safeEqual(hash(key), this.data.ownerKeyHash);
  }

  createToken({ name, scopes, computers }) {
    const secret = 'ou_' + randomString(36);
    const token = {
      id: 'tok_' + randomString(10),
      name: String(name || 'Agent').slice(0, 60),
      prefix: secret.slice(0, 9),
      hash: hash(secret),
      scopes: (scopes && scopes.length ? scopes : ['desktop', 'browser']).filter((s) => ['desktop', 'browser'].includes(s)),
      computers: Array.isArray(computers) && computers.length ? computers : null, // null = all
      createdAt: Date.now(),
      lastUsedAt: null,
      calls: 0,
    };
    this.data.tokens.push(token);
    this.save();
    return { token: publicToken(token), secret };
  }

  findToken(secret) {
    if (!secret) return null;
    const h = hash(secret);
    return this.data.tokens.find((t) => safeEqual(t.hash, h)) || null;
  }

  touchToken(token) {
    token.lastUsedAt = Date.now();
    token.calls = (token.calls || 0) + 1;
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.save(), 1500);
  }

  revokeToken(id) {
    const before = this.data.tokens.length;
    this.data.tokens = this.data.tokens.filter((t) => t.id !== id);
    this.save();
    return this.data.tokens.length !== before;
  }

  listTokens() {
    return this.data.tokens.map(publicToken);
  }

  rememberDevice(info) {
    const prev = this.data.devices[info.id] || {};
    this.data.devices[info.id] = { ...prev, ...info, lastSeenAt: Date.now(), firstSeenAt: prev.firstSeenAt || Date.now() };
    this.save();
  }

  forgetDevice(id) {
    delete this.data.devices[id];
    this.save();
  }
}

function publicToken(t) {
  const { hash: _h, ...rest } = t;
  return rest;
}

module.exports = { Store, randomString };
