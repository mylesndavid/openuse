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
      this._rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'open-use', version: '0.2.0' } }, 15_000)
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
    await this._start();
    const timeout = Math.min(Math.max(Number(clean.timeout_ms || clean.timeout || 0) + 15_000, 45_000), 85_000);
    const r = await this._rpc('tools/call', { name, arguments: clean }, timeout);
    return trimLists(name, clean, r); // { content: [...], isError? }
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

module.exports = { AgentDesktop };
