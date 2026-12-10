'use strict';

// End-to-end encryption between an agent's bridge (openuse-mcp) and a computer.
// The relay in between only ever sees sealed envelopes.
//
// Key exchange: X-Wing (ML-KEM-768 + X25519 hybrid, post-quantum). Data: AES-256-GCM.
//
// Pairing: when the owner creates an invite, the computer makes a 32-byte pairing secret
// and puts it, with the fingerprint of its public key, in the invite URL's #fragment.
// Fragments are never sent to servers, so the relay can't learn the secret or swap keys.
//
// Request (agent -> computer):
//   (ct, ss) = XWing.encapsulate(computerPublicKey)
//   key      = HKDF-SHA256(ss || pairingSecret, salt = fingerprint, info = label || pid || ct)
//   body     = AES-256-GCM(key, {tool, args, rid, ts, rpk}), AAD = header
// Response (computer -> agent), forward-secret: rpk is a fresh X-Wing key the bridge made
// for this one call, so a later leak of long-term keys can't open recorded results.
//   (ct2, ss2) = XWing.encapsulate(rpk);  key2 = HKDF(ss2 || key, info = label || rid || ct2)
//
// This file is shared byte-for-byte with agent/e2e.js (the bridge package).

const crypto = require('crypto');

const V = 1;
const LABEL_REQ = 'openuse e2e v1 request';
const LABEL_RES = 'openuse e2e v1 response';
const MAX_SKEW_MS = 10 * 60_000;

let kemPromise = null;
function kem() {
  // @noble/post-quantum is ESM-only; load it once, lazily.
  if (!kemPromise) kemPromise = import('@noble/post-quantum/hybrid.js').then((m) => m.ml_kem768_x25519);
  return kemPromise;
}

const b64 = (u8) => Buffer.from(u8).toString('base64url');
const unb64 = (s, len) => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad encoding');
  const b = Buffer.from(s, 'base64url');
  if (len !== undefined && b.length !== len) throw new Error('bad length');
  return b;
};
const sha256 = (...parts) => { const h = crypto.createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
// The info binds the KEM ciphertext, which is too long for HKDF's info, so it is hashed first.
const hkdf = (ikm, salt, info) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, sha256(info), 32));

function aesSealWithNonce(key, n, plaintext, aad) {
  const c = crypto.createCipheriv('aes-256-gcm', key, unb64(n, 12));
  c.setAAD(aad);
  return b64(Buffer.concat([c.update(plaintext), c.final(), c.getAuthTag()]));
}
function aesOpen(key, n, c, aad) {
  const nb = unb64(n, 12), cb = unb64(c);
  if (cb.length < 16) throw new Error('bad ciphertext');
  const d = crypto.createDecipheriv('aes-256-gcm', key, nb);
  d.setAAD(aad);
  d.setAuthTag(cb.subarray(cb.length - 16));
  return Buffer.concat([d.update(cb.subarray(0, cb.length - 16)), d.final()]);
}

// ---------- keys ----------
async function generateIdentity() {
  const K = await kem();
  const seed = crypto.randomBytes(32);
  const { publicKey } = K.keygen(seed);
  return { secret: b64(seed), public: b64(publicKey) };
}
// Fingerprint: SHA-256 of the raw public key, base64url (43 chars).
const fingerprint = (publicB64) => b64(sha256(Buffer.from('openuse-fp'), unb64(publicB64)));
const newPairingSecret = () => b64(crypto.randomBytes(32));
// Pairing id: lets the computer find the right secret without revealing it.
const pairingId = (secretB64) => b64(sha256(Buffer.from('openuse-pid'), unb64(secretB64, 32))).slice(0, 22);

// The invite fragment: #e2e=<pairing secret>.<fingerprint>
const inviteFragment = (secretB64, fp) => `e2e=${secretB64}.${fp}`;
function parseInviteFragment(url) {
  const hash = String(url).split('#')[1] || '';
  const m = hash.match(/(?:^|&)e2e=([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})(?:&|$)/);
  return m ? { secret: m[1], fp: m[2] } : null;
}

const reqAad = (h) => Buffer.from(`${LABEL_REQ}|${h.v}|${h.pid}|${h.k}|${h.n}`);
const resAad = (h, rid) => Buffer.from(`${LABEL_RES}|${h.v}|${rid}|${h.k}|${h.n}`);

// ---------- agent side ----------
// Returns { envelope, open(responseEnvelope) -> {content, isError} }.
async function sealRequest({ computerPublic, pairingSecret, tool, args }) {
  const K = await kem();
  const pub = unb64(computerPublic);
  const fp = fingerprint(computerPublic);
  const psk = unb64(pairingSecret, 32);
  const pid = pairingId(pairingSecret);
  const { cipherText, sharedSecret } = K.encapsulate(pub);
  const key = hkdf(Buffer.concat([Buffer.from(sharedSecret), psk]), unb64(fp), Buffer.concat([Buffer.from(LABEL_REQ), Buffer.from(pid), Buffer.from(cipherText)]));
  const replySeed = crypto.randomBytes(32);
  const reply = K.keygen(replySeed);
  const rid = b64(crypto.randomBytes(16));
  const body = Buffer.from(JSON.stringify({ tool, args: args || {}, rid, ts: Date.now(), rpk: b64(reply.publicKey) }));
  // The AAD covers the whole header, nonce included.
  const hdr = { v: V, pid, k: b64(cipherText), n: b64(crypto.randomBytes(12)) };
  const envelope = { ...hdr, c: aesSealWithNonce(key, hdr.n, body, reqAad(hdr)) };

  async function open(res) {
    if (!res || res.v !== V) throw new Error('The computer sent an unencrypted or unknown reply.');
    const ss2 = K.decapsulate(unb64(res.k), replySeed);
    const key2 = hkdf(Buffer.concat([Buffer.from(ss2), key]), unb64(fp), Buffer.concat([Buffer.from(LABEL_RES), Buffer.from(rid), unb64(res.k)]));
    return JSON.parse(aesOpen(key2, res.n, res.c, resAad(res, rid)).toString());
  }
  return { envelope, open };
}

// ---------- computer side ----------
// findPairing(pid) -> { secret, ... } or null. seen: Map(rid -> ts) for replay protection.
async function openRequest({ identity, envelope, findPairing, seen }) {
  const K = await kem();
  const e = envelope || {};
  if (e.v !== V || typeof e.pid !== 'string') throw new Error('Unknown encryption version.');
  const pairing = findPairing(e.pid);
  if (!pairing) throw new Error('This agent isn’t paired with this computer. Create a new invite in Open Use.');
  const ct = unb64(e.k);
  const ss = K.decapsulate(ct, unb64(identity.secret, 32));
  const fp = fingerprint(identity.public);
  const key = hkdf(Buffer.concat([Buffer.from(ss), unb64(pairing.secret, 32)]), unb64(fp), Buffer.concat([Buffer.from(LABEL_REQ), Buffer.from(e.pid), ct]));
  let body;
  try { body = JSON.parse(aesOpen(key, e.n, e.c, reqAad(e)).toString()); } catch { throw new Error('Couldn’t decrypt this call. It was changed in transit or sealed for another computer.'); }
  if (typeof body.tool !== 'string' || typeof body.rid !== 'string' || typeof body.ts !== 'number') throw new Error('Malformed encrypted call.');
  const now = Date.now();
  if (Math.abs(now - body.ts) > MAX_SKEW_MS) throw new Error('Encrypted call is too old (or the clocks differ by over 10 minutes).');
  if (seen) {
    for (const [r, t] of seen) if (now - t > 2 * MAX_SKEW_MS) seen.delete(r);
    if (seen.has(body.rid)) throw new Error('Replayed call refused.');
    seen.set(body.rid, now);
  }
  const rpk = unb64(body.rpk);

  // Seal the result for this call only.
  async function sealResponse(result) {
    const { cipherText, sharedSecret } = K.encapsulate(rpk);
    const key2 = hkdf(Buffer.concat([Buffer.from(sharedSecret), key]), unb64(fp), Buffer.concat([Buffer.from(LABEL_RES), Buffer.from(body.rid), Buffer.from(cipherText)]));
    const hdr = { v: V, k: b64(cipherText), n: b64(crypto.randomBytes(12)) };
    return { ...hdr, c: aesSealWithNonce(key2, hdr.n, Buffer.from(JSON.stringify(result)), resAad(hdr, body.rid)) };
  }
  return { pairing, tool: body.tool, args: body.args || {}, rid: body.rid, sealResponse };
}

module.exports = { generateIdentity, fingerprint, newPairingSecret, pairingId, inviteFragment, parseInviteFragment, sealRequest, openRequest };
