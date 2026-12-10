'use strict';

// The computer's outbound link to a relay. Receives tool calls, runs them locally,
// and answers. Reconnects with backoff forever.

const WebSocket = require('ws');
const { EventEmitter } = require('events');

class Link extends EventEmitter {
  constructor({ getDevice, isEnabled, execute, getTools, e2e = null, requireE2E = () => false }) {
    super();
    this.getDevice = getDevice;
    this.isEnabled = isEnabled;
    this.execute = execute;
    this.getTools = getTools || (async () => []);
    this.e2e = e2e; // E2EDevice: opens end-to-end encrypted calls
    this.requireE2E = requireE2E;
    this.ws = null;
    this.status = 'idle'; // idle | connecting | online | offline | unauthorized
    this.error = null;
    this.backoff = 1000;
    this.target = null;
  }

  connect(url, key) {
    this.target = { url, key };
    this.backoff = 1000;
    this._open();
  }

  _setStatus(status, error = null) {
    this.status = status;
    this.error = error;
    this.emit('status', { status, error });
  }

  _open() {
    clearTimeout(this.retry);
    if (this.ws) {
      this.ws.removeAllListeners();
      try { this.ws.terminate(); } catch {}
      this.ws = null;
    }
    if (!this.target || !this.target.url || !this.target.key) return this._setStatus('idle');
    const wsUrl = this.target.url.replace(/^http/, 'ws').replace(/\/+$/, '') + '/device';
    this._setStatus('connecting');
    const ws = new WebSocket(wsUrl, { headers: { Authorization: `Bearer ${this.target.key}` }, handshakeTimeout: 10_000, maxPayload: 64 * 1024 * 1024 });
    this.ws = ws;

    ws.on('open', () => {
      this.backoff = 1000;
      clearInterval(this.pinger);
      this.pinger = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"ping"}'); }, 25_000);
      // The public key goes beside the device info, not in it: relays keep device info small.
      ws.send(JSON.stringify({ type: 'hello', device: this.getDevice(), enabled: this.isEnabled(), e2e: this.e2e ? { v: 1, key: this.e2e.publicKey() } : undefined }));
    });
    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.type === 'pong') return;
      if (msg.type === 'welcome') {
        this._setStatus('online');
        // Advertise extra tools this computer offers (desktop apps via accessibility).
        this.getTools().then((tools) => { if (tools.length && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'tools', tools })); });
        return;
      }
      if (msg.type === 'set-enabled') return this.emit('remote-disable', msg);
      if (msg.type === 'wants-use') return this.emit('wants-use', msg);
      if (msg.type === 'call') {
        let reply, seal = null;
        try {
          if (msg.e2e) {
            if (!this.e2e) throw new Error('This computer can’t open encrypted calls.');
            // The relay only saw a sealed envelope; the real arguments live inside it.
            let o;
            try { o = await this.e2e.open(msg); } catch (err) { if (err.seal) seal = err.seal; throw err; }
            seal = o.seal;
            msg = { ...msg, tool: o.tool, args: o.args, e2e: true, e2eScopes: o.scopes };
          } else if (this.requireE2E()) {
            throw new Error('This computer only accepts end-to-end encrypted agents. Connect with openuse-mcp (ask the owner for a new invite).');
          }
          if (!this.isEnabled()) throw new Error('Use is off on this computer.');
          const out = await this.execute(msg);
          reply = Array.isArray(out) ? { type: 'result', id: msg.id, ok: true, content: out } : { type: 'result', id: msg.id, ok: true, content: out?.content || [], isError: !!out?.isError };
        } catch (err) {
          reply = { type: 'result', id: msg.id, ok: false, error: err.message };
        }
        if (seal) {
          // Results (screenshots, page text, errors) go back sealed too.
          const { type: _t, id: _i, ...payload } = reply;
          try { reply = { type: 'result', id: msg.id, ok: true, e2e: await seal(payload) }; } catch (err) { reply = { type: 'result', id: msg.id, ok: false, error: 'Couldn’t encrypt the result.' }; }
        }
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
      }
    });
    ws.on('unexpected-response', (_req, res) => {
      this._setStatus(res.statusCode === 401 ? 'unauthorized' : 'offline', res.statusCode === 401 ? 'The server rejected the owner key.' : `Server answered ${res.statusCode}.`);
    });
    ws.on('error', (err) => {
      if (this.status !== 'unauthorized') this._setStatus('offline', err.code === 'ECONNREFUSED' ? 'Server not reachable.' : err.message);
    });
    ws.on('close', () => {
      clearInterval(this.pinger);
      if (this.ws !== ws) return;
      if (this.status === 'online') this._setStatus('offline', 'Connection lost.');
      const wait = this.status === 'unauthorized' ? 30_000 : this.backoff;
      this.backoff = Math.min(this.backoff * 2, 15_000);
      this.retry = setTimeout(() => this._open(), wait);
    });
  }

  pushState() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'state', enabled: this.isEnabled(), device: this.getDevice() }));
    }
  }

  close() {
    this.target = null;
    clearTimeout(this.retry);
    if (this.ws) {
      this.ws.removeAllListeners();
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this._setStatus('idle');
  }
}

module.exports = { Link };
