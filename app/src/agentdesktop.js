'use strict';

// Desktop apps through the macOS accessibility tree, powered by Vercel's agent-desktop
// (Apache-2.0, bundled in Resources/agent-desktop). It runs as an MCP server over stdio.
// Every action is headless: it uses accessibility actions, so it never moves the
// user's pointer or takes focus. Open Use re-exposes its tools to agents.

const { spawn } = require('child_process');
const readline = require('readline');
const fs = require('fs');

// Not offered to agents: VM sandboxes, permission prompts, held keys/buttons (unsupported),
// trace export to disk, its own cursor overlay (Open Use draws its own), session GC.
const BLOCKED = new Set([
  'desktop_permissions', 'desktop_key_down', 'desktop_key_up', 'desktop_mouse_down', 'desktop_mouse_up',
  'desktop_trace_export', 'desktop_skills_path', 'desktop_session_gc',
  'desktop_cursor_overlay_enable', 'desktop_cursor_overlay_disable',
]);
const isBlocked = (name) => BLOCKED.has(name) || name.startsWith('desktop_sandbox_');
// Arguments stripped before a call: an unauthenticated DevTools port, writing files anywhere.
const STRIP = ['cdp', 'out', 'output_path'];

const READ_ONLY = /^desktop_(snapshot|find|screenshot|get|is|list_|wait|status|version|skills_|session_list|trace_show)/;

class AgentDesktop {
  constructor({ binPath, log = console }) {
    this.binPath = binPath;
    this.log = log;
    this.proc = null;
    this.seq = 0;
    this.waiting = new Map();
    this.ready = null;
    this.tools = [];
  }

  available() {
    return !!this.binPath && fs.existsSync(this.binPath);
  }

  _start() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const proc = spawn(this.binPath, ['mcp'], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1' } });
      this.proc = proc;
      proc.stderr.on('data', () => {}); // keep the pipe drained
      readline.createInterface({ input: proc.stdout }).on('line', (line) => {
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        const w = msg.id !== undefined && this.waiting.get(msg.id);
        if (!w) return;
        this.waiting.delete(msg.id);
        clearTimeout(w.timer);
        msg.error ? w.reject(new Error(msg.error.message || 'agent-desktop error')) : w.resolve(msg.result);
      });
      proc.on('error', (err) => { this.ready = null; reject(err); });
      proc.on('exit', () => {
        for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Error('agent-desktop exited')); }
        this.waiting.clear();
        this.proc = null;
        this.ready = null;
      });
      this._rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'open-use', version: '0.1.0' } }, 15_000)
        .then(() => { this._notify('notifications/initialized'); resolve(); })
        .catch((err) => { this.ready = null; try { proc.kill(); } catch {} reject(err); });
    });
    return this.ready;
  }

  _notify(method, params) {
    if (this.proc) this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }) + '\n');
  }

  _rpc(method, params, ms = 60_000) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiting.delete(id)) reject(new Error(`agent-desktop timed out on ${params?.name || method}`));
      }, ms);
      this.waiting.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  // Tool definitions to advertise to agents (filtered, with annotations).
  async listTools() {
    if (!this.available()) return [];
    await this._start();
    const r = await this._rpc('tools/list', {}, 15_000);
    this.tools = (r.tools || [])
      .filter((t) => !isBlocked(t.name))
      .map((t) => {
        const schema = JSON.parse(JSON.stringify(t.inputSchema || { type: 'object', properties: {} }));
        for (const k of STRIP) if (schema.properties) delete schema.properties[k];
        if (Array.isArray(schema.required)) schema.required = schema.required.filter((k) => !STRIP.includes(k));
        schema.properties = { ...(schema.properties || {}), verbose: { type: 'boolean', description: 'Return the full report (timings, internal steps). Default: a short result.' } };
        const ro = READ_ONLY.test(t.name);
        return {
          name: t.name,
          description: t.description.replace(/^agent-desktop /, 'Desktop app (accessibility tree, runs in the background) · '),
          inputSchema: schema,
          annotations: { readOnlyHint: ro, destructiveHint: !ro && /close_app|clear|set_value|type|clipboard_set|clipboard_clear|dismiss/.test(t.name), idempotentHint: ro, openWorldHint: false },
        };
      });
    return this.tools;
  }

  has(name) {
    return this.tools.some((t) => t.name === name);
  }

  async call(name, args = {}) {
    if (isBlocked(name) || !this.has(name)) throw new Error(`${name} isn’t available on this computer.`);
    const clean = { ...args };
    for (const k of STRIP) delete clean[k];
    const verbose = clean.verbose === true;
    delete clean.verbose;
    await this._start();
    let r = await this._callRetrying(name, clean);
    if (name === 'desktop_type' && !r.isError && clean.ref_id && typeof clean.text === 'string') r = await this._confirmTyped(clean, r);
    r = trimLists(name, clean, r);
    return verbose ? r : compact(name, r); // { content: [...], isError? }
  }

  // Accessibility reads fail transiently right after an app changes (e.g. desktop_get just
  // after desktop_type). Retry briefly when nothing was delivered and agent-desktop says a
  // retry is safe; read-only tools are always safe to retry.
  async _callRetrying(name, args) {
    const timeout = Math.min(Math.max(Number(args.timeout_ms || args.timeout || 0) + 15_000, 45_000), 85_000);
    const waits = [150, 400, 900];
    for (let i = 0; ; i++) {
      const r = await this._rpc('tools/call', { name, arguments: args }, timeout);
      if (!r.isError || i >= waits.length) return r;
      const env = envelope(r);
      const sem = env?.error?.disposition || {};
      const transient = sem.retry === 'safe' && (READ_ONLY.test(name) || sem.delivery === 'not_delivered');
      const code = env?.error?.code || '';
      if (!transient || /INVALID|UNKNOWN_ARG|NOT_FOUND|PERMISSION|STALE_REF|ACTION_NOT_SUPPORTED/.test(code)) return r;
      await new Promise((ok) => setTimeout(ok, waits[i]));
    }
  }

  // desktop_type's own report can disagree with itself (top level "verified", inner step
  // verified:false). Read the field back and report one answer.
  async _confirmTyped(args, r) {
    let value = null;
    try {
      const g = await this._callRetrying('desktop_get', { ref_id: args.ref_id, property: 'value' });
      const d = envelope(g)?.data;
      value = typeof d === 'string' ? d : d?.value ?? d?.text ?? null;
    } catch {}
    const env = envelope(r);
    if (!env) return r;
    const verified = typeof value === 'string' ? value.includes(args.text) : null;
    env.verified = verified;
    env.readback = verified === null ? 'Couldn’t read the field back; check it with desktop_get before relying on it.'
      : verified ? 'Read back: the field contains the typed text.'
      : 'Read back: the typed text is not in the field. The app may have changed or rejected it; check before typing again.';
    if (typeof value === 'string') env.value = value.length > 2000 ? value.slice(0, 2000) + '…' : value;
    stripVerified(env.data);
    return setEnvelope(r, env);
  }

  stop() {
    if (this.proc) try { this.proc.kill(); } catch {}
  }
}

// Unfiltered window/app lists run to 50K+ characters (helper windows, background
// processes). By default keep what a person can see and use; say what was left out.
function trimLists(name, args, r) {
  if (r.isError || (name !== 'desktop_list_windows' && name !== 'desktop_list_apps') || args.app) return r;
  try {
    const c = (r.content || []).find((x) => x.type === 'text');
    const env = JSON.parse(c.text);
    const list = Array.isArray(env.data) ? env.data : env.data?.apps || env.data?.windows;
    if (!Array.isArray(list)) return r;
    let keep;
    if (name === 'desktop_list_windows') {
      keep = list.filter((w) => w.visible !== false && (w.title || '').trim() && (!w.bounds || (w.bounds.width >= 120 && w.bounds.height >= 80)));
      keep = keep.slice(0, 60);
    } else {
      keep = list.filter((a) => a.presentation !== 'background' && a.presentation !== 'accessory');
    }
    const omitted = list.length - keep.length;
    if (Array.isArray(env.data)) env.data = keep; else if (env.data.apps) env.data.apps = keep; else env.data.windows = keep;
    if (omitted > 0) env.data_note = `${omitted} ${name === 'desktop_list_windows' ? 'small, hidden or untitled windows' : 'background processes'} left out. Pass app to see everything for one app.`;
    c.text = JSON.stringify(env);
  } catch {}
  return r;
}

function envelope(r) {
  try { return JSON.parse((r.content || []).find((x) => x.type === 'text').text); } catch { return null; }
}
function setEnvelope(r, env) {
  const c = (r.content || []).find((x) => x.type === 'text');
  if (c) c.text = JSON.stringify(env);
  delete r.structuredContent;
  return r;
}
function stripVerified(o) {
  if (!o || typeof o !== 'object') return;
  for (const k of Object.keys(o)) {
    if (k === 'verified' || k === 'verification') delete o[k];
    else stripVerified(o[k]);
  }
}

// Action results carry timings, phases and internal step logs agents don't need. Keep
// whether it worked, the new value/state, refs, and whether a retry is safe.
// Pass verbose: true for the full report. structuredContent repeats the text, so drop it.
const NOISY = /^(timings?|elapsed(_ms)?|duration(_ms)?|.*_ms|trace(_id)?|tracing|diagnostics?|debug|attempts?|steps|phases|internal|perf|metrics|state_root.*|candidates|resolution|strategy|adapter|platform|version)$/;
const KEEP = /^(timeout_ms|interval_ms)$/;
function prune(o, depth = 0) {
  if (Array.isArray(o)) return o.map((x) => prune(x, depth + 1));
  if (!o || typeof o !== 'object') return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (NOISY.test(k) && !KEEP.test(k)) continue;
    if (v === null || (Array.isArray(v) && !v.length)) continue;
    out[k] = prune(v, depth + 1);
  }
  return out;
}
function compact(name, r) {
  delete r.structuredContent;
  delete r._meta;
  const env = envelope(r);
  if (!env) return r;
  if (env.error) {
    const e = env.error;
    const out = { ok: false, error: { code: e.code, message: e.message, suggestion: e.suggestion, delivered: e.disposition?.delivery, retry: e.disposition?.retry } };
    if (e.details?.post_state) out.error.post_state = e.details.post_state;
    return setEnvelope(r, out);
  }
  // Snapshots, finds and lists are the content itself; only drop the envelope noise.
  const reads = READ_ONLY.test(name);
  const { command, version, ...rest } = env;
  return setEnvelope(r, reads ? rest : prune(rest));
}

module.exports = { AgentDesktop, _test: { compact, envelope } };
