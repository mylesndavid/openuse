'use strict';

const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, globalShortcut, shell, clipboard, Notification, systemPreferences, nativeTheme, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { Desktop } = require('./desktop');
const { Browser } = require('./browser');
const { Link } = require('./link');
const { AgentDesktop } = require('./agentdesktop');

app.setName('Open Use');
if (process.env.OPEN_USE_DATA) app.setPath('userData', process.env.OPEN_USE_DATA); // dev: run beside the installed app
if (!app.requestSingleInstanceLock()) app.quit();

const DEV = !app.isPackaged;
const RES = DEV ? path.join(__dirname, '..', 'build') : process.resourcesPath;
const HELPER = path.join(RES, 'ou-input');
const AD_BIN = path.join(RES, 'agent-desktop', 'agent-desktop');
const ASSETS = path.join(__dirname, 'assets');
const IS_MAC = process.platform === 'darwin';
const IS_LINUX = process.platform === 'linux';
// Stop-instantly is the app's safety promise, so a key that is already taken by the
// desktop must not silently leave the user without one: try a short list and use the
// first that binds, then report the label that actually works.
const KILL_CHOICES = IS_MAC
  ? [{ keys: 'CommandOrControl+Shift+Escape', label: '⌘⇧esc', caps: ['⌘', '⇧', 'esc'] }]
  : [
      { keys: 'Control+Shift+Escape', label: 'Ctrl+Shift+Esc', caps: ['Ctrl', 'Shift', 'Esc'] },
      { keys: 'Control+Alt+Shift+Escape', label: 'Ctrl+Alt+Shift+Esc', caps: ['Ctrl', 'Alt', 'Shift', 'Esc'] },
      { keys: 'Control+Shift+Backspace', label: 'Ctrl+Shift+Backspace', caps: ['Ctrl', 'Shift', 'Backspace'] },
    ];
let killKeys = KILL_CHOICES[0].keys;
let KILL_LABEL = KILL_CHOICES[0].label;
let KILL_CAPS = KILL_CHOICES[0].caps;

// A Wayland session only hands out pixels through the desktop portal, and Chromium's
// PipeWire capturer is what speaks to it. Harmless on X11, required on Wayland.
if (IS_LINUX && (process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY)) {
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');
}
const CLOUD_URL = process.env.OPEN_USE_CLOUD || 'https://openuse.sh';

// ---------------- Config ----------------
const CONFIG_FILE = path.join(app.getPath('userData'), 'config.json');
function computerName() {
  try {
    if (IS_MAC) return require('child_process').execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName']).toString().trim();
    const pretty = require('child_process').execFileSync('hostnamectl', ['--json=short'], { timeout: 2000 }).toString();
    const name = JSON.parse(pretty).Hostname;
    if (name) return String(name);
  } catch {}
  return os.hostname().replace(/\.local$/, '').replace(/-/g, ' ');
}
const defaults = () => ({
  deviceId: (IS_MAC ? 'mac_' : IS_LINUX ? 'linux_' : 'win_') + crypto.randomBytes(6).toString('hex'),
  deviceName: computerName(),
  enabled: false,
  enabledUntil: null,
  capabilities: { desktop: true, browser: true },
  overlay: true,
  server: { mode: 'cloud', url: '', ownerKey: '' },
  cloud: { ownerKey: '', account: '' },
  builtin: { port: 7171, shareOnNetwork: false, ownerKey: '' },
  onboarded: false,
  handsOff: true,
  ownCursor: true,
  e2eOnly: false, // refuse agents that don't use end-to-end encryption (openuse-mcp)
  appManagement: false, // macOS has no API to check this one; set when the user confirms
});
let config = defaults();
try {
  const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  config = { ...config, ...saved, capabilities: { ...config.capabilities, ...saved.capabilities }, server: { ...config.server, ...saved.server }, builtin: { ...config.builtin, ...saved.builtin }, cloud: { ...config.cloud, ...saved.cloud } };
} catch {}
const saveConfig = () => {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
};
if (!config.builtin.ownerKey) config.builtin.ownerKey = 'ouk_' + crypto.randomBytes(30).toString('base64url');
saveConfig();

// ---------------- State ----------------
let win = null;
let tray = null;
let relay = null;
let relayError = null;
let offTimer = null;
const thumbs = new Map(); // call id -> data URL
const localLog = []; // calls run on this computer
let lastShot = null; // { dataUrl, at, agent }
// Recent log lines for the debug report. Keys and tokens are masked before they are kept.
const logLines = [];
const mask = (t) => String(t).replace(/\b(ouk?_[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g, '$1…').replace(/(Bearer\s+)\S+/gi, '$1…');
for (const level of ['log', 'info', 'warn', 'error']) {
  const orig = console[level].bind(console);
  console[level] = (...a) => {
    try { logLines.push(`${new Date().toISOString()} ${level} ${mask(a.map((x) => (x instanceof Error ? x.stack || x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')).slice(0, 2000)}`); if (logLines.length > 800) logLines.splice(0, logLines.length - 800); } catch {}
    orig(...a);
  };
}
let permissions = { accessibility: false, screenRecording: false, automation: false, appManagement: false };

const desktop = new Desktop({
  helperPath: HELPER,
  onPointer: (p) => showOverlayPointer(p),
  // Wayland has no window list by design; the accessibility tree can still enumerate
  // windows, so reuse the same source the desktop_* tools see.
  listWindowsFallback: async () => {
    if (!agentDesktop.has('desktop_list_windows')) await agentDesktop.listTools().catch(() => []);
    if (!agentDesktop.has('desktop_list_windows')) return null;
    const r = await agentDesktop.call('desktop_list_windows', {}).catch(() => null);
    const c = r && (r.content || []).find((x) => x.type === 'text');
    if (!c) return null;
    return `${c.text}

Windows are listed from the accessibility tree, so their bounds are approximate. Screenshot the display and use image coordinates for click and drag.`;
  },
});
desktop.ownCursor = config.ownCursor !== false;
const agentDesktop = new AgentDesktop({ binPath: AD_BIN });
const browser = new Browser({ profileDir: path.join(app.getPath('userData'), 'browser-profile'), onPointer: (p) => showOverlayPointer(p) });

// End-to-end encryption: keys live in the user data folder, sealed with the macOS keychain.
const { E2EDevice } = require('./e2e-device');
const e2eDevice = new E2EDevice({
  file: path.join(app.getPath('userData'), 'e2e-keys.bin'),
  protect: (s) => (safeStorage.isEncryptionAvailable() ? Buffer.concat([Buffer.from('OUK1'), safeStorage.encryptString(s)]) : Buffer.from(s)),
  unprotect: (b) => (b.subarray(0, 4).toString() === 'OUK1' ? safeStorage.decryptString(b.subarray(4)) : b.toString()),
});
let e2eError = null;

const linkOptions = () => ({
  getDevice: () => ({
    id: config.deviceId,
    name: config.deviceName,
    model: deviceModel(),
    os: osName(),
    capabilities: Object.entries(config.capabilities).filter(([, v]) => v).map(([k]) => k),
    displays: desktop.displays().map((d) => ({ index: d.index, width: d.width, height: d.height })),
  }),
  isEnabled: () => config.enabled,
  execute: runCall,
  getTools: () => agentDesktop.listTools().catch((err) => { console.warn('[open-use] agent-desktop unavailable:', err.message); return []; }),
});
const link = new Link({
  ...linkOptions(),
  e2e: null, // set once the keys are loaded (needs the keychain, so after app ready)
  requireE2E: () => !!config.e2eOnly,
});
// Agents on this Mac reach it through the built-in server at 127.0.0.1, whatever the main server is.
// It stays up across server changes, so switching to Cloud never cuts off a local agent mid-task.
const localLink = new Link(linkOptions());
const links = [link, localLink];
const pushLinks = () => links.forEach((l) => l.pushState());
link.on('status', () => pushState());
for (const l of links) l.on('remote-disable', () => setEnabled(false, { reason: 'Turned off from another computer' }));
// An agent tried to work while Use is off: ask the owner, once a minute per agent at most.
let waitingAgent = null; const askedAt = new Map();
const onWantsUse = ({ agent }) => {
  if (config.enabled) return;
  const name = String(agent || 'An agent').slice(0, 40);
  waitingAgent = { name, at: Date.now() }; pushState();
  if (Date.now() - (askedAt.get(name) || 0) < 60_000 || !Notification.isSupported()) return;
  askedAt.set(name, Date.now());
  const n = new Notification({ title: `${name} wants to use this ${IS_MAC ? 'Mac' : 'computer'}`, body: 'Use is off, so it’s waiting. Turn it on to let it work.', actions: [{ type: 'button', text: 'Turn on' }], closeButtonText: 'Not now' });
  n.on('action', () => setEnabled(true));
  n.on('click', () => openWindow());
  n.show();
};
for (const l of links) l.on('wants-use', onWantsUse);

function serverTarget() {
  if (config.server.mode === 'cloud') return { url: CLOUD_URL, key: config.cloud.ownerKey };
  if (config.server.mode === 'remote') return { url: config.server.url, key: config.server.ownerKey };
  return { url: `http://127.0.0.1:${config.builtin.port}`, key: config.builtin.ownerKey };
}

async function api(method, p, body) {
  const { url, key } = serverTarget();
  if (!url || !key) throw new Error('No server configured.');
  const res = await fetch(url.replace(/\/+$/, '') + p, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Server answered ${res.status}`);
  return json;
}

// ---------------- Relay (built-in) ----------------
let relayBind = null;
async function startRelay() {
  const bind = `${config.builtin.shareOnNetwork ? '0.0.0.0' : '127.0.0.1'}:${config.builtin.port}`;
  if (relay && relayBind === bind) return;
  await stopRelay();
  relayError = null;
  relayBind = bind;
  const { createRelay } = require('./relay/relay');
  relay = createRelay({ dataDir: path.join(app.getPath('userData'), 'relay'), ownerKey: config.builtin.ownerKey, log: console });
  relay.on((e) => {
    if (e.type === 'activity' || e.type === 'devices') scheduleRemotePush();
  });
  try {
    await relay.listen(config.builtin.port, config.builtin.shareOnNetwork ? '0.0.0.0' : '127.0.0.1');
  } catch (err) {
    relayError = err.code === 'EADDRINUSE' ? `Port ${config.builtin.port} is already in use.` : err.message;
    relay = null;
  }
}
async function stopRelay() {
  if (relay) await relay.close().catch(() => {});
  relay = null;
  relayBind = null;
}

// Plug-and-play: the first launch creates a private Open Use Cloud account for this person.
let cloudError = null;
async function ensureCloudAccount() {
  if (config.server.mode !== 'cloud' || config.cloud.ownerKey) return;
  try {
    const res = await fetch(CLOUD_URL + '/api/accounts', { method: 'POST', signal: AbortSignal.timeout(10000) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || `openuse.sh answered ${res.status}`);
    config.cloud = { ownerKey: body.ownerKey, account: body.account };
    saveConfig();
    cloudError = null;
  } catch (err) {
    cloudError = `Couldn't reach openuse.sh (${err.message}).`;
    setTimeout(() => connect(), 15000);
  }
}

async function loadE2E() {
  if (link.e2e) return;
  try { link.e2e = await e2eDevice.load(); e2eError = null; } catch (err) { e2eError = `End-to-end keys couldn't be opened (${err.message}).`; console.warn('[open-use]', e2eError); }
}

async function connect() {
  await loadE2E();
  await startRelay();
  await ensureCloudAccount();
  const t = serverTarget();
  link.connect(t.url, t.key);
  const local = `http://127.0.0.1:${config.builtin.port}`;
  if (config.server.mode === 'builtin' || !relay) localLink.close();
  else if (!localLink.target || localLink.target.url !== local) localLink.connect(local, config.builtin.ownerKey);
}

// ---------------- Calls ----------------
const DESKTOP_TOOLS = new Set(['screenshot', 'zoom', 'click', 'move_mouse', 'drag', 'scroll', 'type_text', 'press_keys', 'open_app', 'list_windows']);

const POINTER_FALLBACK = { desktop_click: { clicks: 1 }, desktop_double_click: { clicks: 2 }, desktop_triple_click: { clicks: 3 }, desktop_right_click: { clicks: 1, button: 'right' }, desktop_mouse_click: { clicks: 1 } };
// Finds numbers x, y, width, height anywhere in the tool's JSON answer.
function findBounds(content) {
  const texts = (content || []).filter((c) => c.type === 'text').map((c) => c.text);
  const walk = (o) => {
    if (!o || typeof o !== 'object') return null;
    if (['x', 'y', 'width', 'height'].every((k) => Number.isFinite(Number(o[k])))) return { x: +o.x, y: +o.y, width: +o.width, height: +o.height };
    for (const v of Object.values(o)) { const b = walk(v); if (b) return b; }
    return null;
  };
  for (const t of texts) { try { const b = walk(JSON.parse(t)); if (b) return b; } catch {} }
  return null;
}
async function pointerFallback(tool, args) {
  const how = POINTER_FALLBACK[tool];
  let x, y;
  if (tool === 'desktop_mouse_click') { const xy = String(args.xy || '').split(','); x = Number(xy[0] ?? args.x); y = Number(xy[1] ?? args.y); }
  else {
    const g = await agentDesktop.call('desktop_get', { ref_id: args.ref_id, property: 'bounds' });
    const b = !g.isError && findBounds(g.content);
    if (!b || b.width <= 0 || b.height <= 0) return null;
    x = Math.round(b.x + b.width / 2); y = Math.round(b.y + b.height / 2);
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  await checkHandsOff();
  try {
    desktop.onPointer({ kind: 'click', x, y });
    if (desktop.ownCursor) await new Promise((res) => setTimeout(res, 380));
    const res = await desktop.send('click', { x, y, button: args.button || how.button || 'left', clicks: Number(args.count || args.clicks) || how.clicks, modifiers: [], restore: desktop.ownCursor });
    return { content: [{ type: 'text', text: `Clicked with the real pointer at screen point (${x}, ${y})${res && res.broughtForward ? ', after bringing its window forward' : ''}. The background click wasn't allowed for this element. Take a new snapshot to see the result.` }], isError: false };
  } finally { lastInjectAt = Date.now(); }
}

async function runCall(msg) {
  if (msg.tool === 'batch') return runBatch(msg);
  const ax = msg.tool.startsWith('desktop_');
  const scope = ax || DESKTOP_TOOLS.has(msg.tool) ? 'desktop' : 'browser';
  if (!config.capabilities[scope]) throw new Error(`${scope === 'desktop' ? 'Desktop' : 'Browser'} control is turned off on this computer.`);
  const entry = { id: msg.id, at: Date.now(), tool: msg.tool, agent: msg.agent?.name || 'Agent', status: 'running', args: msg.args };
  localLog.push(entry);
  if (localLog.length > 200) localLog.shift();
  inFlight++;
  clearTimeout(calmTimer);
  showOverlay(entry.agent, describe(msg.tool, msg.args));
  pushToRenderer('activity:local', entry);
  try {
    if (scope === 'desktop' && !/^(desktop_(status|version|skills_|session_|list_apps)|list_windows)/.test(msg.tool)) {
      const sess = await desktop.send('session').catch(() => null);
      if (sess && sess.locked) throw new Error(`${config.deviceName}'s screen is locked, so ${IS_MAC ? 'macOS' : 'the desktop'} hides its apps and screenshots are blank. Ask the owner to unlock it. Browser tools still work while it's locked.`);
    }
    if (ax) {
      let r = await agentDesktop.call(msg.tool, msg.args || {});
      // The background tool runs strictly headless: when an element can't be pressed without
      // the real pointer (common in browser pages), it answers POLICY_DENIED. Click it with
      // Open Use's own pointer instead, which waits for the owner and brings the window forward.
      if (r.isError && POINTER_FALLBACK[msg.tool] && /POLICY_DENIED/.test(errorSummary(r.content) || JSON.stringify(r.content || ''))) {
        const fb = await pointerFallback(msg.tool, msg.args || {}).catch((err) => { console.warn('[open-use] pointer fallback failed:', err.message); return null; });
        if (fb) r = fb;
      }
      entry.status = r.isError ? 'error' : 'ok';
      if (r.isError) entry.error = errorSummary(r.content);
      return { content: r.content || [], isError: !!r.isError };
    }
    if (HANDS_OFF_TOOLS.has(msg.tool)) await checkHandsOff();
    const out = scope === 'desktop' ? await desktop.run(msg.tool, msg.args) : await browser.run(msg.tool, msg.args);
    if (scope === 'browser') browser.windowBounds().then((b) => { if (b && b.left !== undefined) focusDisplayAt(b.left + (b.width || 0) / 2, b.top + (b.height || 0) / 2); });
    if (out.shot) {
      const thumb = nativeImage.createFromBuffer(out.shot.image).resize({ width: 480, quality: 'good' }).toDataURL();
      thumbs.set(msg.id, thumb);
      if (thumbs.size > 120) thumbs.delete(thumbs.keys().next().value);
      lastShot = { dataUrl: thumb, at: Date.now(), agent: entry.agent, tool: msg.tool };
      entry.thumb = thumb;
    }
    entry.status = 'ok';
    return out.content;
  } catch (err) {
    entry.status = 'error';
    entry.error = err.message;
    throw err;
  } finally {
    entry.ms = Date.now() - entry.at;
    if (HANDS_OFF_TOOLS.has(msg.tool)) lastInjectAt = Date.now();
    inFlight = Math.max(0, inFlight - 1);
    if (!inFlight) { clearTimeout(calmTimer); calmTimer = setTimeout(() => session && !inFlight && sendOverlay({ type: 'calm' }), CALM_AFTER_MS); }
    clearTimeout(overlayIdle);
    overlayIdle = setTimeout(() => !inFlight && hideOverlay(), SESSION_IDLE_MS);
    pushToRenderer('activity:local', entry);
    pushState();
  }
}

function errorSummary(content) {
  try {
    const t = (content || []).find((c) => c.type === 'text');
    const j = JSON.parse(t.text);
    return (j.error && (j.error.message || j.error.code)) || 'Failed';
  } catch { return 'Failed'; }
}

// Several steps in one call: one round trip instead of one per action.
async function runBatch(msg) {
  const steps = Array.isArray(msg.args?.steps) ? msg.args.steps : [];
  if (!steps.length || steps.length > 30) throw new Error('batch needs 1 to 30 steps, each { "tool": name, "args": {...} }.');
  const out = [];
  let lastShot = null;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i] || {};
    if (!st.tool || st.tool === 'batch') throw new Error(`Step ${i + 1} needs a tool (and can't be batch).`);
    try {
      const content = await runCall({ ...msg, id: `${msg.id}.${i + 1}`, tool: st.tool, args: st.tool.startsWith('desktop_') || st.tool.startsWith('browser_') ? { ...(st.args || {}) } : { ...(st.args || {}), screenshot: false } });
      const parts = Array.isArray(content) ? content : content?.content || [];
      const isErr = !Array.isArray(content) && content?.isError;
      const text = parts.filter((c) => c.type === 'text').map((c) => c.text).join('\n').slice(0, 4000);
      if (parts.some((c) => c.type === 'image')) lastShot = parts.find((c) => c.type === 'image');
      out.push(`${i + 1}. ${st.tool}: ${isErr ? 'FAILED ' : ''}${text || 'ok'}`);
      if (isErr && msg.args.stop_on_error !== false) { out.push(`Stopped at step ${i + 1}.`); break; }
    } catch (err) {
      out.push(`${i + 1}. ${st.tool}: FAILED ${err.message}`);
      if (msg.args.stop_on_error !== false) { out.push(`Stopped at step ${i + 1}; later steps did not run.`); break; }
    }
    if (msg.args.delay_ms) await new Promise((r) => setTimeout(r, Math.min(Number(msg.args.delay_ms) || 0, 2000)));
  }
  const content = [{ type: 'text', text: out.join('\n') }];
  if (msg.args.screenshot) {
    const s = await desktop.screenshotContent(Number(msg.args.display || 1), 'After the batch.');
    content.unshift(...s.content);
  } else if (lastShot) content.unshift(lastShot);
  return content;
}

// Hands-off: pixel tools move the real pointer and type into the front app. If the owner
// is using the mouse or keyboard right now, pause and tell the agent instead of fighting them.
const HANDS_OFF_TOOLS = new Set(['click', 'move_mouse', 'drag', 'scroll', 'type_text', 'press_keys']);
let lastInjectAt = 0;
let handsOffWarned = false;
// Waits up to 8 seconds for the owner to pause before giving up, so agents don't have to retry.
async function checkHandsOff() {
  if (config.handsOff === false) return;
  const until = Date.now() + 8000;
  for (;;) {
    const r = await desktop.send('activity').catch(() => null);
    if (!r) break;
    // No idle clock (unsupported session, or the probe failed) is not evidence that
    // someone is typing: null coerces to 0 and reads as "input just now", which would
    // refuse every call forever. Treat unknown as "carry on".
    if (r.supported === false || !Number.isFinite(r.mouse) || !Number.isFinite(r.keys)) {
      if (!handsOffWarned) {
        handsOffWarned = true;
        console.warn('[open-use] idle time is unavailable here; hands-off pausing is disabled for this session');
      }
      break;
    }
    const sinceInject = (Date.now() - lastInjectAt) / 1000;
    const userMouse = r.mouse < 1.5 && r.mouse < sinceInject - 0.4;
    const userKeys = r.keys < 1.5 && r.keys < sinceInject - 0.4;
    if (!userMouse && !userKeys) break;
    sendOverlay({ type: 'driving' });
    if (Date.now() > until) throw new Error('Paused: the owner kept using the mouse or keyboard for 8 seconds, so nothing was done. Take a new screenshot before trying again, because the screen may have changed. Tip: desktop_* tools work in the background and never need the pointer.');
    await new Promise((res) => setTimeout(res, 400));
  }
  lastInjectAt = Date.now() + 5000; // our own action starts now; refined after it ends
}

function describe(tool, a = {}) {
  if (tool.startsWith('desktop_')) {
    const verb = tool.slice(8).replace(/_/g, ' ');
    const map = { snapshot: 'Reading the app', find: 'Finding a control', click: 'Clicking (background)', type: 'Typing (background)', set_value: 'Filling a field (background)', wait: 'Waiting', launch: `Opening ${a.app || a.name || 'an app'}`, press: `Pressing ${a.combo || ''}`.trim(), batch: 'Running steps' };
    return map[tool.slice(8)] || verb[0].toUpperCase() + verb.slice(1);
  }
  switch (tool) {
    case 'screenshot': return 'Looking at the screen';
    case 'click': return a.clicks > 1 ? 'Double-clicking' : a.button === 'right' ? 'Right-clicking' : 'Clicking';
    case 'move_mouse': return 'Moving the pointer';
    case 'drag': return 'Dragging';
    case 'scroll': return 'Scrolling';
    case 'type_text': return 'Typing';
    case 'press_keys': return `Pressing ${a.keys}`;
    case 'open_app': return `Opening ${a.name || a.target}`;
    case 'list_windows': return 'Reading windows';
    case 'browser_open': return `Opening ${String(a.url || '').replace(/^https?:\/\//, '').slice(0, 40)}`;
    case 'browser_snapshot': return 'Reading the page';
    case 'browser_click': return 'Clicking in the browser';
    case 'browser_type': return 'Typing in the browser';
    case 'browser_screenshot': return 'Looking at the browser';
    default: return tool.replace(/_/g, ' ');
  }
}

// ---------------- Enable / disable ----------------
function setEnabled(on, { minutes = null, reason = null } = {}) {
  config.enabled = !!on;
  clearTimeout(offTimer);
  config.enabledUntil = on && minutes ? Date.now() + minutes * 60_000 : null;
  if (config.enabledUntil) offTimer = setTimeout(() => setEnabled(false, { reason: 'Timer ended' }), minutes * 60_000);
  saveConfig();
  pushLinks();
  if (on) waitingAgent = null;
  if (!on) {
    hideOverlay(true);
    if (reason) notify('Use is off', reason);
  }
  updateTray();
  updateDockIcon();
  pushState();
}

// ---------------- Overlay ----------------
// One transparent window per display. The ring shows only on the display the agent
// is working on, and stays up for the whole session: it fades out after the agent
// has been quiet for SESSION_IDLE_MS, or right away when Use turns off.
const SESSION_IDLE_MS = 12_000; // pill fades away after this much quiet
const CALM_AFTER_MS = 1_500; // ring goes calm this long after the last action
let inFlight = 0, calmTimer = null;
const overlays = new Map(); // display id -> BrowserWindow
let overlayIdle = null;
let activeDisplayId = null;
let session = null; // { agent, label }

function makeOverlay(d) {
  const w = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    title: 'Open Use Overlay', transparent: true, frame: false, hasShadow: false, focusable: false,
    resizable: false, movable: false, show: false, skipTaskbar: true, enableLargerThanScreen: true,
    webPreferences: { preload: path.join(__dirname, 'preload-overlay.js') },
  });
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true); // never appears in screenshots the agent takes
  w.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  w.webContents.on('render-process-gone', () => setTimeout(() => !w.isDestroyed() && w.reload(), 500));
  return w;
}
function createOverlay() {
  const ids = new Set();
  for (const d of screen.getAllDisplays()) {
    ids.add(d.id);
    const w = overlays.get(d.id);
    if (w && !w.isDestroyed()) w.setBounds(d.bounds);
    else overlays.set(d.id, makeOverlay(d));
  }
  for (const [id, w] of overlays) if (!ids.has(id)) { if (!w.isDestroyed()) w.destroy(); overlays.delete(id); }
  if (!ids.has(activeDisplayId)) activeDisplayId = screen.getPrimaryDisplay().id;
}
function sendTo(w, msg) {
  try { if (w && !w.isDestroyed() && !w.webContents.isCrashed()) w.webContents.send('overlay', msg); } catch {}
}
function activeOverlay() { return overlays.get(activeDisplayId) || overlays.get(screen.getPrimaryDisplay().id); }
function sendOverlay(msg) { sendTo(activeOverlay(), msg); }

// Move the session to the display containing a global point.
function focusDisplayAt(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const d = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
  focusDisplay(d.id);
}
function focusDisplay(id) {
  if (id === activeDisplayId || !overlays.has(id)) return;
  const prev = activeOverlay();
  activeDisplayId = id;
  if (session && config.overlay) {
    sendTo(prev, { type: 'idle' });
    setTimeout(() => prev && !prev.isDestroyed() && prev !== activeOverlay() && prev.hide(), 500);
    showOverlay(session.agent, session.label, true);
  }
}

function showOverlay(agent, label, keepTimer = false) {
  if (!config.overlay) return;
  session = { agent, label };
  const w = activeOverlay();
  if (!w) return;
  if (!w.isVisible()) w.showInactive();
  sendTo(w, { type: 'active', agent, label, shortcut: KILL_LABEL, shortcutCaps: KILL_CAPS });
  if (keepTimer && overlayIdle) return;
  clearTimeout(overlayIdle);
  overlayIdle = setTimeout(() => !inFlight && hideOverlay(), SESSION_IDLE_MS);
}
function showOverlayPointer(p) {
  if (p.kind === 'look' && p.display) {
    const d = screen.getAllDisplays().find((x) => x.bounds.x === p.display.x && x.bounds.y === p.display.y);
    if (d) focusDisplay(d.id);
  } else if (p.x !== undefined) {
    focusDisplayAt(p.x, p.y);
  }
  if (!config.overlay) return;
  const w = activeOverlay();
  if (!w) return;
  const b = screen.getAllDisplays().find((d) => d.id === activeDisplayId)?.bounds || screen.getPrimaryDisplay().bounds;
  const local = p.x !== undefined ? { ...p, x: p.x - b.x, y: p.y - b.y, toX: p.toX !== undefined ? p.toX - b.x : undefined, toY: p.toY !== undefined ? p.toY - b.y : undefined } : p;
  sendTo(w, { type: 'pointer', ...local, display: undefined });
}
function hideOverlay(now = false) {
  clearTimeout(overlayIdle);
  overlayIdle = null;
  session = null;
  for (const w of overlays.values()) {
    sendTo(w, { type: 'idle' });
    setTimeout(() => !w.isDestroyed() && !session && w.hide(), now ? 50 : 700);
  }
}

// ---------------- Dock icon reflects Use ----------------
function updateDockIcon() {
  if (process.platform !== 'darwin') return;
  const file = path.join(ASSETS, config.enabled ? 'icon.png' : 'iconOff.png');
  if (fs.existsSync(file)) app.dock.setIcon(file);
}

// ---------------- Drag helper (next to System Settings) ----------------
// A small floating tile with the Open Use icon, parked beside System Settings,
// so the app can be dragged straight into a privacy list.
let dragWin = null, dragFor = null, dragTimer = null;
const appBundlePath = () => (app.isPackaged ? path.resolve(process.execPath, '../../..') : process.execPath.replace(/\/Contents\/MacOS\/.*$/, ''));
async function settingsWindowBounds() {
  for (let i = 0; i < 12; i++) {
    const r = await desktop.send('windows').catch(() => null);
    const w = r && (r.windows || []).find((x) => /^System Settings$|^System Preferences$/.test(x.app));
    if (w) return w;
    await new Promise((res) => setTimeout(res, 250));
  }
  return null;
}
async function showDragHelper(which) {
  // The drag tile exists to drop the app into a macOS privacy list. Linux grants access
  // through group membership and the portal, so there is nothing to drag onto.
  if (!IS_MAC) return;
  closeDragHelper();
  dragFor = which;
  const W = 340, H = which === 'appManagement' ? 132 : 116;
  const sw = await settingsWindowBounds();
  const area = screen.getDisplayNearestPoint(sw ? { x: sw.x, y: sw.y } : screen.getCursorScreenPoint()).workArea;
  let x, y, dir = 'left';
  if (sw) {
    x = sw.x + sw.width + 14;
    if (x + W > area.x + area.width) { x = sw.x - W - 14; dir = 'right'; }
    if (x < area.x) { x = sw.x + sw.width - W - 20; dir = 'left'; }
    y = Math.min(sw.y + sw.height - H - 30, area.y + area.height - H - 10);
  } else {
    x = area.x + area.width - W - 24; y = area.y + area.height - H - 24;
  }
  dragWin = new BrowserWindow({
    x: Math.round(x), y: Math.round(y), width: W, height: H, frame: false, transparent: true, resizable: false,
    movable: true, alwaysOnTop: true, skipTaskbar: true, hasShadow: false, focusable: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  dragWin.setAlwaysOnTop(true, 'floating');
  dragWin.setVisibleOnAllWorkspaces(true);
  dragWin.loadFile(path.join(__dirname, 'renderer', 'drag.html'), { query: { which, dir } });
  dragWin.once('ready-to-show', () => dragWin && dragWin.showInactive());
  dragWin.on('closed', () => { dragWin = null; });
  clearTimeout(dragTimer);
  dragTimer = setTimeout(closeDragHelper, 5 * 60_000);
}
function closeDragHelper() {
  clearTimeout(dragTimer);
  if (dragWin && !dragWin.isDestroyed()) dragWin.close();
  dragWin = null;
  dragFor = null;
}

// ---------------- Window ----------------
function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 880,
    minHeight: 600,
    title: 'Open Use',
    ...(IS_MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } } : {}),
    backgroundColor: '#07080b',
    show: false,
    icon: path.join(ASSETS, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.on('render-process-gone', (_e, d) => {
    console.warn('[open-use] window renderer gone:', d.reason);
    setTimeout(() => win && !win.isDestroyed() && win.reload(), 500);
  });
  win.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });
}

function pushToRenderer(channel, payload) {
  try {
    if (win && !win.isDestroyed() && !win.webContents.isCrashed()) win.webContents.send(channel, payload);
  } catch {}
}

let remoteTimer = null;
function scheduleRemotePush() {
  clearTimeout(remoteTimer);
  remoteTimer = setTimeout(pushState, 150);
}

// ---- Updates: signed builds on GitHub Releases (latest-mac.yml + openuse-mac.zip) ----
const UPDATE_FEED = 'https://github.com/mylesndavid/openuse/releases/latest/download';
let update = { status: 'idle' }; // idle | checking | none | downloading | ready | error
let autoUpdater = null;
function setUpdate(u) { update = { ...update, ...u }; lastMenuSig = ''; updateTray(); pushState(); }
function setupUpdates() {
  if (!app.isPackaged) return;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.setFeedURL({ provider: 'generic', url: UPDATE_FEED });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  autoUpdater.on('checking-for-update', () => setUpdate({ status: 'checking', error: null }));
  autoUpdater.on('update-not-available', () => setUpdate({ status: 'none', checkedAt: Date.now() }));
  autoUpdater.on('update-available', (i) => setUpdate({ status: 'downloading', version: i.version, progress: 0 }));
  autoUpdater.on('download-progress', (p) => { if (Math.round(p.percent) % 10 === 0) setUpdate({ progress: Math.round(p.percent) }); });
  autoUpdater.on('update-downloaded', (i) => {
    const manual = update.manual;
    setUpdate({ status: 'ready', version: i.version });
    notify(`Open Use ${i.version} is ready`, manual ? 'Restart to update now.' : 'It installs when you quit, or choose Restart to Update in the menu.');
  });
  autoUpdater.on('error', (err) => setUpdate({ status: 'error', error: String(err && err.message || err).split('\n')[0].slice(0, 160) }));
  setTimeout(() => checkForUpdates(false), 8000);
  setInterval(() => checkForUpdates(false), 4 * 3600_000);
}
function checkForUpdates(manual) {
  if (!autoUpdater) { if (manual) notify('Updates', app.isPackaged ? 'Updates aren’t available in this build.' : 'Dev build: updates are off.'); return; }
  if (update.status === 'ready') return installUpdate();
  if (update.status === 'checking' || update.status === 'downloading') return;
  update.manual = !!manual;
  autoUpdater.checkForUpdates().then((r) => {
    if (manual && (!r || !r.isUpdateAvailable)) notify('You’re up to date', `Open Use ${app.getVersion()} is the latest version.`);
  }).catch(() => {});
}
function installUpdate() {
  if (!autoUpdater || update.status !== 'ready') return;
  app.isQuitting = true;
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
}

let lastGood = { devices: [], tokens: [], activity: [] };
let fetchFails = 0;
async function snapshotState() {
  let { devices, tokens, activity } = lastGood, serverError = null;
  try {
    [devices, tokens, activity] = await Promise.all([
      api('GET', '/api/devices').then((r) => r.devices),
      api('GET', '/api/tokens').then((r) => r.tokens),
      api('GET', '/api/activity').then((r) => r.activity),
    ]);
    lastGood = { devices, tokens, activity };
    if (link.e2e) link.e2e.syncTokens(tokens.map((t) => t.id));
    fetchFails = 0;
  } catch (err) {
    // One blip shouldn't wipe the screen. Only report after a few misses in a row.
    if (++fetchFails >= 3) serverError = err.message;
  }
  activity = activity.map((a) => ({ ...a }));
  for (const a of activity) if (thumbs.has(a.id)) a.thumb = thumbs.get(a.id);
  // Encrypted calls reach the relay without arguments; show the ones this Mac decrypted.
  const mine = new Map(localLog.map((l) => [l.id, l]));
  for (const a of activity) if (a.e2e && mine.has(a.id)) a.args = mine.get(a.id).args;
  return {
    device: link.getDevice(),
    enabled: config.enabled,
    enabledUntil: config.enabledUntil,
    capabilities: config.capabilities,
    overlay: config.overlay,
    link: { status: link.status, error: link.error },
    server: {
      mode: config.server.mode,
      url: config.server.url,
      hasRemoteKey: !!config.server.ownerKey,
      port: config.builtin.port,
      shareOnNetwork: config.builtin.shareOnNetwork,
      relayError: relayError || cloudError,
      cloudUrl: CLOUD_URL,
      error: serverError,
      mcpUrls: mcpUrls(),
    },
    permissions,
    devices,
    tokens,
    activity: activity.slice().reverse(),
    lastShot,
    shortcut: KILL_LABEL,
    platform: process.platform,
    onboarded: !!config.onboarded,
    waitingAgent: waitingAgent && Date.now() - waitingAgent.at < 10 * 60_000 ? waitingAgent : null,
    ownCursor: config.ownCursor !== false,
    e2e: { only: !!config.e2eOnly, fingerprint: link.e2e ? link.e2e.fingerprint() : null, error: e2eError, tokens: link.e2e ? link.e2e.pairedTokenIds() : [] },
    version: app.getVersion(),
    update: { status: update.status, version: update.version, progress: update.progress, error: update.error },
  };
}

let pushing = false, pushAgain = false, lastSig = '', lastTrayOn = null;
async function pushState() {
  if (pushing) { pushAgain = true; return; }
  pushing = true;
  try {
    const s = await snapshotState();
    const sig = JSON.stringify(s);
    if (sig !== lastSig) {
      lastSig = sig;
      pushToRenderer('state', s);
    }
    updateTray(); // rebuilds only when something shown in the menus changed
  } finally {
    pushing = false;
    if (pushAgain) { pushAgain = false; pushState(); }
  }
}

function mcpUrls() {
  if (config.server.mode === 'cloud') return [{ label: 'Open Use Cloud', url: CLOUD_URL + '/mcp' }];
  if (config.server.mode === 'remote') return [{ label: 'Your server', url: config.server.url.replace(/\/+$/, '') + '/mcp' }];
  const port = config.builtin.port;
  const urls = [{ label: IS_MAC ? 'This Mac' : 'This computer', url: `http://127.0.0.1:${port}/mcp` }];
  if (config.builtin.shareOnNetwork) {
    for (const addrs of Object.values(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a.family !== 'IPv4' || a.internal) continue;
        const tail = a.address.startsWith('100.');
        urls.push({ label: tail ? 'Tailscale' : 'Local network', url: `http://${a.address}:${port}/mcp` });
      }
    }
  }
  return urls;
}

let modelCache = null;
function macModel() {
  if (modelCache) return modelCache;
  let m = '';
  try { m = require('child_process').execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model']).toString().trim(); } catch {}
  let name = '';
  try { name = require('child_process').execFileSync('/usr/sbin/system_profiler', ['SPHardwareDataType', '-detailLevel', 'mini'], { timeout: 4000 }).toString().match(/Model Name:\s*(.+)/)?.[1]?.trim() || ''; } catch {}
  modelCache = name || (/Macmini/i.test(m) ? 'Mac mini' : /MacBookPro/i.test(m) ? 'MacBook Pro' : /MacBookAir/i.test(m) ? 'MacBook Air' : /iMac/i.test(m) ? 'iMac' : /MacPro/i.test(m) ? 'Mac Pro' : 'Mac');
  return modelCache;
}

// Linux has no single "model" call: DMI gives the vendor's product name on real hardware,
// and falls back to a generic string inside most VMs.
function deviceModel() {
  if (IS_MAC) return macModel();
  if (modelCache) return modelCache;
  const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
  const vendor = read('/sys/devices/virtual/dmi/id/sys_vendor');
  const product = read('/sys/devices/virtual/dmi/id/product_name');
  const version = read('/sys/devices/virtual/dmi/id/product_version');
  let name = [vendor, product].filter(Boolean).join(' ').trim();
  if (!name || /to be filled|default string|system product/i.test(name)) {
    name = read('/sys/firmware/devicetree/base/model').replace(/\0/g, '').trim();
  }
  if (!name) name = osName();
  // DMI often reports "Version 1.0"; the word adds nothing next to the product name.
  const tidy = (v) => v.replace(/^version\s+/i, '').trim();
  modelCache = [name, version && !/to be filled|default string/i.test(version) ? tidy(version) : ''].filter(Boolean).join(' ') || 'Linux PC';
  return modelCache;
}

function osRelease() {
  try {
    const text = fs.readFileSync('/etc/os-release', 'utf8');
    const out = {};
    for (const line of text.split('\n')) {
      const m = /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim());
      if (m) out[m[1]] = m[2];
    }
    return out;
  } catch { return {}; }
}
function osName() {
  if (IS_MAC) return `macOS ${os.release()}`;
  const rel = osRelease();
  return rel.PRETTY_NAME || rel.NAME || `Linux ${os.release()}`;
}

function freshStatus() {
  return new Promise((resolve, reject) => {
    const p = require('child_process').spawn(HELPER, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    const t = setTimeout(() => { p.kill(); reject(new Error('timeout')); }, 4000);
    p.stdout.on('data', (d) => (out += d));
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', () => {
      clearTimeout(t);
      try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch (e) { reject(e); }
    });
    p.stdin.end(JSON.stringify({ id: 1, op: 'status' }) + '\n');
  });
}
// Runs in its own short-lived helper with a hard timeout, so an Apple Events check
// that hangs (e.g. while a macOS prompt is open) can never block agent clicks.
let autoBusy = false;
function oneShot(op, args = {}, ms = 4000) {
  return new Promise((resolve, reject) => {
    const p = require('child_process').spawn(HELPER, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('timeout')); }, ms);
    p.stdout.on('data', (d) => (out += d));
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', () => { clearTimeout(t); try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch (e) { reject(e); } });
    p.stdin.end(JSON.stringify({ id: 1, op, ...args }) + '\n');
  });
}
async function refreshAutomation(prompt = false) {
  if (autoBusy) return;
  autoBusy = true;
  try {
    const r = await oneShot('automation', { prompt }, prompt ? 120_000 : 4000);
    if (r.automation !== null && r.automation !== undefined) permissions = { ...permissions, automation: !!r.automation };
  } catch {} finally { autoBusy = false; }
}
async function refreshPermissions(opts) {
  if (!IS_MAC) {
    const r = await freshStatus().catch(() => null);
    if (!r) {
      // No helper at all: nothing can drive the desktop, but say so instead of pretending.
      permissions = { ...permissions, accessibility: false, screenRecording: false, automation: false, appManagement: false, input: false, hint: 'The input helper is missing from this build. Rebuild it with npm run native:linux.' };
      return permissions;
    }
    permissions = {
      ...permissions,
      accessibility: !!r.accessibility,   // the AI agent reads apps through AT-SPI
      screenRecording: !!r.screenRecording, // screenshots are possible
      automation: false,                  // Apple Events do not exist here
      appManagement: false,               // nor does the TCC app-management list
      input: !!r.backend && r.backend !== 'none',
      session: r.session,
      backend: r.backend,
      x11: !!r.x11,
      uinput: !!r.uinput,
      capabilities: r.capabilities || {},
      detail: r.accessibilityDetail || '',
      hint: linuxHint(r),
    };
    return permissions;
  }
  try {
    const r = opts ? await desktop.permissions(opts) : await freshStatus();
    permissions = { ...permissions, accessibility: !!r.accessibility, screenRecording: !!r.screenRecording, appManagement: !!config.appManagement };
  } catch {
    permissions = {
      ...permissions,
      accessibility: systemPreferences.isTrustedAccessibilityClient(false),
      screenRecording: systemPreferences.getMediaAccessStatus('screen') === 'granted',
    };
  }
  return permissions;
}

// What is missing, in the terms the owner can act on: one line, copy-pasteable, and it
// must not name a step that is already done. The probe's own error is appended when the
// cause is not one of the known ones.
function linuxHint(r) {
  if (!r) return '';
  const missing = [];
  const detail = String(r.detail || '');
  if (!r.accessibility) {
    if (/no D-Bus client tool/i.test(detail)) {
      missing.push('install a D-Bus client tool so the app can query the accessibility bus (sudo apt install libglib2.0-bin), then log out and back in');
    } else if (r.session === 'none' || /no session bus|no X display/i.test(detail)) {
      missing.push('run Open Use inside your logged-in desktop session, not from a bare SSH shell or a service');
    } else if (/at-spi|a11y|not found|not activatable/i.test(detail)) {
      missing.push('install the accessibility bus (sudo apt install at-spi2-core), then log out and back in');
    } else if (/toolkit-accessibility/i.test(detail)) {
      missing.push('turn on toolkit accessibility (gsettings set org.gnome.desktop.interface toolkit-accessibility true)');
    } else {
      missing.push('make the accessibility bus reachable — try: gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.a11y.Bus.GetAddress');
    }
    if (detail && !/^(ok|env)$/.test(detail)) missing.push(`bus said: ${detail.slice(0, 160)}`);
  }
  if (r.session === 'wayland' && !r.uinput) {
    missing.push('on Wayland, native apps only take clicks through /dev/uinput — add yourself to the input group (sudo usermod -aG input $USER) and log back in');
  }
  if (r.backend === 'none') {
    missing.push('let the app reach your display: run it inside your desktop session (DISPLAY=:0 for X11)');
  }
  return missing.length ? `To let agents control this computer: ${missing.join('; ')}.` : '';
}

function notify(title, body) {
  if (Notification.isSupported()) new Notification({ title, body, silent: true }).show();
}

// ---------------- Menus (menu bar icon + app menu) ----------------
// Adds a fresh end-to-end pairing to an invite. The secret rides in the URL's #fragment,
// which is never sent to a server, so the relay can't read or swap it.
function withPairing(inv) {
  if (!link.e2e) return inv;
  const frag = link.e2e.createPairing({ scopes: inv.scopes, inviteId: inv.id });
  return { ...inv, url: `${inv.url}#${frag}`, e2e: true };
}
function invitePromptText(inv) {
  const origin = inv.url.replace(/\/claim\/.*$/, '');
  if (inv.e2e) {
    return `Connect yourself to my computer with Open Use, so you can see my screen and use my apps and browser. Everything is end-to-end encrypted (post-quantum), so the relay in between can't read it.

1. Pick a short name for yourself (like "Claude Code" or "Devin").
2. Claim and pair (needs Node.js 18+). Keep the whole link, including the part after #. It works once and expires in 1 hour:
   npx -y https://openuse.sh/mcp.tgz claim '${inv.url}' "YOUR NAME"
3. It prints how to add the MCP server for your client. For Claude Code: claude mcp add open-use -- npx -y https://openuse.sh/mcp.tgz
4. Check it works: call list_computers, then screenshot.

Keys are saved in ~/.config/openuse/agent.json on your machine, never in the MCP config.${config.e2eOnly ? '' : `

No Node.js? Plain setup instead (works, but not end-to-end encrypted):
   curl -s -X POST ${inv.url.split('#')[0]} -H "Content-Type: application/json" -d '{"name":"YOUR NAME"}'
   then add the MCP server ${origin}/mcp with the header "Authorization: Bearer <key>".`}`;
  }
  return `Connect yourself to my computer with Open Use, so you can see my screen and use my apps and browser.

1. Pick a short name for yourself (like "Claude Code" or "Devin").
2. Claim your key. This link works once and expires in 1 hour:
   curl -s -X POST ${inv.url.split('#')[0]} -H "Content-Type: application/json" -d '{"name":"YOUR NAME"}'
3. The response has "key". It is shown only once: save it right away as a secret (OPEN_USE_KEY).
4. Add the MCP server ${origin}/mcp with the header "Authorization: Bearer <key>". The response includes the exact Claude Code command and JSON config.
5. Check it works: call list_computers, then screenshot.

Full guide (reading it doesn't use up the link): ${inv.url.split('#')[0]}
Terminal shortcut: curl -fsSL ${origin}/setup.sh | sh -s -- ${inv.code} "YOUR NAME"`;
}
async function quickInvite() {
  if (config.server.mode !== 'cloud') { openWindow('new-key'); return; }
  try {
    const inv = withPairing(await api('POST', '/api/invites', {}));
    clipboard.writeText(invitePromptText(inv));
    notify('Setup prompt copied', 'Paste it into any agent. It sets itself up and names itself. The link works once.');
  } catch (err) {
    notify('Couldn’t create an invite', err.message);
  }
}
function openWindow(view) {
  if (!win) return;
  win.show(); win.focus(); app.focus({ steal: true });
  if (view) win.webContents.executeJavaScript(`window.__go && window.__go(${JSON.stringify(view)})`).catch(() => {});
}
const agoText = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};
function menuItems({ forTray }) {
  const on = config.enabled;
  const until = on && config.enabledUntil ? ` until ${new Date(config.enabledUntil).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : '';
  const conn = link.status === 'online' ? (config.server.mode === 'cloud' ? 'Connected to openuse.sh' : config.server.mode === 'builtin' ? (IS_MAC ? 'This Mac only' : 'This computer only') : 'Connected to your server') : (link.error || 'Connecting…');
  const tokens = (lastGood.tokens || []).slice().sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
  const last = (lastGood.activity || []).filter((a) => a.computerId === config.deviceId).slice(-1)[0];
  const perms = !permissions.accessibility || !permissions.screenRecording;
  return [
    { label: on ? `Use is on${until}` : 'Use is off', enabled: false },
    { label: conn + (last ? ` · last: ${last.agent} ${agoText(last.at)}` : ''), enabled: false },
    ...(perms ? [{ label: 'Permissions needed…', click: () => openWindow('ob1') }] : []),
    { type: 'separator' },
    { label: on ? 'Turn off' : 'Turn on', accelerator: on ? KILL_SHORTCUT : undefined, click: () => setEnabled(!on) },
    ...(on ? [] : [{
      label: 'Turn on for',
      submenu: [[15, '15 minutes'], [60, '1 hour'], [240, '4 hours']].map(([m, l]) => ({ label: l, click: () => setEnabled(true, { minutes: m }) })),
    }]),
    { type: 'separator' },
    { label: 'Connect agent (copy setup prompt)', accelerator: forTray ? undefined : 'CmdOrCtrl+Shift+C', click: () => quickInvite() },
    { label: 'Manual agent key…', click: () => openWindow('new-key') },
    {
      label: `Agents${tokens.length ? ` (${tokens.length})` : ''}`,
      submenu: tokens.length
        ? [...tokens.slice(0, 12).map((t) => ({ label: `${t.name}  ·  ${t.lastUsedAt ? 'used ' + agoText(t.lastUsedAt) : 'not used yet'}`, click: () => openWindow('agents') })), { type: 'separator' }, { label: 'Manage agents…', click: () => openWindow('agents') }]
        : [{ label: 'No agents yet', enabled: false }, { label: 'Connect agent (copy setup prompt)', click: () => quickInvite() }],
    },
    { label: 'Activity…', click: () => openWindow('activity') },
    { type: 'separator' },
    update.status === 'ready'
      ? { label: `Restart to Update (${update.version})`, click: () => installUpdate() }
      : { label: update.status === 'checking' ? 'Checking for Updates…' : update.status === 'downloading' ? `Downloading ${update.version || 'update'}…` : 'Check for Updates…', enabled: update.status !== 'checking' && update.status !== 'downloading', click: () => checkForUpdates(true) },
    ...(forTray ? [{ type: 'separator' }, { label: 'Open Open Use', click: () => openWindow() }, { label: 'Settings…', click: () => openWindow('settings') }, { type: 'separator' }, { label: 'Quit Open Use', role: 'quit' }] : []),
  ];
}
let lastMenuSig = '';
function updateTray() {
  const tokens = (lastGood.tokens || []).map((t) => [t.id, t.name, t.lastUsedAt]);
  const last = (lastGood.activity || []).slice(-1)[0];
  const sig = JSON.stringify([config.enabled, config.enabledUntil, link.status, link.error, config.server.mode, tokens, last && [last.agent, Math.floor((Date.now() - last.at) / 60000)], permissions.accessibility, permissions.screenRecording, update.status, update.version]);
  if (sig === lastMenuSig) return;
  lastMenuSig = sig;
  if (tray) {
    tray.setImage(trayIcon(config.enabled));
    tray.setToolTip(config.enabled ? 'Open Use: Use is on' : 'Open Use: Use is off');
    tray.setContextMenu(Menu.buildFromTemplate(menuItems({ forTray: true })));
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { label: 'Use', submenu: menuItems({ forTray: false }) },
    { label: 'View', submenu: [
      { label: 'Computers', accelerator: 'CmdOrCtrl+1', click: () => openWindow('computer') },
      { label: 'Agents', accelerator: 'CmdOrCtrl+2', click: () => openWindow('agents') },
      { label: 'Activity', accelerator: 'CmdOrCtrl+3', click: () => openWindow('activity') },
      { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => openWindow('settings') },
      { type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools', visible: DEV },
    ] },
    { role: 'windowMenu' },
  ]));
}
function trayIcon(on) {
  const file = IS_MAC
    ? path.join(ASSETS, on ? 'trayOnTemplate.png' : 'trayTemplate.png')
    : path.join(ASSETS, on ? 'icon.png' : 'iconOff.png');
  const img = fs.existsSync(file) ? nativeImage.createFromPath(file) : nativeImage.createEmpty();
  if (IS_MAC) img.setTemplateImage(true);
  else if (!img.isEmpty()) return img.resize({ width: 22, height: 22 }); // tray icons are square and small
  return img;
}

// ---------------- IPC ----------------
ipcMain.handle('state', () => snapshotState());
ipcMain.handle('set-enabled', (_e, on, minutes) => setEnabled(on, { minutes }));
ipcMain.handle('set-capability', (_e, name, on) => {
  config.capabilities[name] = !!on;
  saveConfig();
  pushLinks();
  pushState();
});
ipcMain.handle('set-overlay', (_e, on) => { config.overlay = !!on; saveConfig(); pushState(); });
ipcMain.handle('rename', (_e, name) => {
  config.deviceName = String(name).trim().slice(0, 40) || config.deviceName;
  saveConfig();
  pushLinks();
  pushState();
});
ipcMain.handle('create-token', async (_e, body) => {
  const r = await api('POST', '/api/tokens', body);
  pushState();
  return r;
});
ipcMain.handle('revoke-token', async (_e, id) => { await api('DELETE', `/api/tokens/${id}`); if (link.e2e) link.e2e.forgetToken(id); pushState(); });
ipcMain.handle('disable-device', async (_e, id) => {
  if (id === config.deviceId) return setEnabled(false);
  await api('POST', `/api/devices/${id}/disable`);
  pushState();
});
ipcMain.handle('forget-device', async (_e, id) => { await api('DELETE', `/api/devices/${id}`); pushState(); });
ipcMain.handle('permissions', async (_e, which) => {
  if (!IS_MAC) {
    // No System Settings panes here: re-probe and hand back the next step as text.
    await refreshPermissions();
    return permissions;
  }
  if (which === 'accessibility') {
    await refreshPermissions({ prompt: true });
    if (!permissions.accessibility) { shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'); showDragHelper('accessibility'); }
  } else if (which === 'screen') {
    await refreshPermissions({ requestScreen: true });
    if (!permissions.screenRecording) { shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'); showDragHelper('screen'); }
  } else if (which === 'automation') {
    await refreshAutomation(true); // shows macOS's own "Open Use wants to control System Events" prompt
    if (!permissions.automation) shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation');
  } else if (which === 'appManagement') {
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AppBundles');
    showDragHelper('appManagement');
  } else if (which === 'appManagement:done') {
    config.appManagement = true; saveConfig(); permissions.appManagement = true; closeDragHelper();
  } else {
    await refreshPermissions();
  }
  pushState();
  return permissions;
});
ipcMain.handle('drag-app', (e) => {
  const icon = nativeImage.createFromPath(path.join(ASSETS, 'icon.png')).resize({ width: 64, height: 64 });
  e.sender.startDrag({ file: appBundlePath(), icon });
});
ipcMain.handle('close-drag-helper', () => closeDragHelper());
ipcMain.handle('set-own-cursor', (_e, on) => { config.ownCursor = !!on; desktop.ownCursor = !!on; saveConfig(); pushState(); });
ipcMain.handle('create-invite', async (_e, body) => {
  if (config.server.mode !== 'cloud') throw new Error('Invites need Open Use Cloud. Switch to Cloud in Settings, or create a key instead.');
  const inv = withPairing(await api('POST', '/api/invites', body || {}));
  return { ...inv, prompt: invitePromptText(inv) };
});
ipcMain.handle('set-e2e-only', (_e, on) => { config.e2eOnly = !!on; saveConfig(); pushState(); });
ipcMain.handle('finish-onboarding', () => { config.onboarded = true; saveConfig(); pushState(); });
function debugReport() {
  const linkInfo = (l) => ({ status: l.status, error: l.error, url: l.target ? l.target.url : null });
  const r = {
    generatedAt: new Date().toISOString(),
    app: { version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, arch: process.arch },
    computer: { name: config.deviceName, id: config.deviceId, model: macModel(), os: `macOS ${os.release()}`, displays: desktop.displays().map((d) => ({ width: d.width, height: d.height })) },
    settings: { mode: config.server.mode, remoteUrl: config.server.mode === 'remote' ? config.server.url : undefined, localPort: config.builtin.port, shareOnNetwork: config.builtin.shareOnNetwork, enabled: config.enabled, enabledUntil: config.enabledUntil, capabilities: config.capabilities, overlay: config.overlay, handsOff: config.handsOff, ownCursor: config.ownCursor, e2eOnly: !!config.e2eOnly, cloudAccount: config.cloud.account || null },
    connections: { main: linkInfo(link), local: linkInfo(localLink), localServer: relay ? relayBind : null, localServerError: relayError, cloudError, e2eError },
    permissions,
    update,
    agents: (lastGood.tokens || []).map((t) => ({ name: t.name, created: t.createdAt || t.created, lastUsed: t.lastUsedAt || t.lastUsed })),
    computers: (lastGood.devices || []).map((d) => ({ name: d.name, online: d.online, use_on: d.use_on })),
    recentCalls: (lastGood.activity || []).slice(-100).map((a) => ({ at: a.at ? new Date(a.at).toISOString() : null, agent: a.agent, computer: a.computer, tool: a.tool, status: a.status, error: a.error ? mask(a.error).slice(0, 500) : undefined, ms: a.ms })),
    log: logLines.slice(-400),
  };
  return JSON.stringify(r, null, 2);
}
ipcMain.handle('debug-report', async () => {
  const text = debugReport();
  const file = path.join(app.getPath('downloads'), `open-use-debug-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
  fs.writeFileSync(file, text);
  clipboard.writeText(text);
  shell.showItemInFolder(file);
  return { file };
});
ipcMain.handle('check-updates', () => checkForUpdates(true));
ipcMain.handle('install-update', () => installUpdate());
ipcMain.handle('restart-app', () => { app.relaunch(); app.isQuitting = true; app.exit(0); });
ipcMain.handle('set-server', async (_e, s) => {
  if (s.mode === 'remote') {
    config.server = { mode: 'remote', url: String(s.url || '').trim().replace(/\/+$/, ''), ownerKey: s.ownerKey ? String(s.ownerKey).trim() : config.server.ownerKey };
  } else if (s.mode === 'cloud') {
    config.server.mode = 'cloud';
    if (s.ownerKey) {
      const k = String(s.ownerKey).trim();
      if (!/^ouk_[A-Za-z0-9]{12}_[A-Za-z0-9]+$/.test(k)) throw new Error('That doesn’t look like an Open Use owner key.');
      config.cloud = { ownerKey: k, account: k.split('_')[1] };
    }
  } else if (s.mode === 'builtin') {
    config.server.mode = 'builtin';
  }
  if (typeof s.shareOnNetwork === 'boolean') config.builtin.shareOnNetwork = s.shareOnNetwork;
  saveConfig();
  await connect();
  setTimeout(pushState, 400);
});
ipcMain.handle('owner-key', () => serverTarget().key);
ipcMain.handle('copy', (_e, text) => clipboard.writeText(String(text)));
ipcMain.handle('open-external', (_e, url) => { if (/^https?:|^x-apple/.test(url)) shell.openExternal(url); });
ipcMain.handle('test-desktop', async () => {
  const { shot } = await desktop.screenshotContent(1);
  return nativeImage.createFromBuffer(shot.image).resize({ width: 640 }).toDataURL();
});

// ---------------- Lifecycle ----------------
app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
app.on('activate', () => win && win.show());
app.on('before-quit', () => (app.isQuitting = true));
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  desktop.stop();
  browser.stop();
  agentDesktop.stop();
  link.close();
  localLink.close();
  stopRelay();
});

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  createWindow();
  createOverlay();
  updateDockIcon();
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, () => createOverlay());
  // A missing tray host (GNOME without the AppIndicator extension, a bare session) must
  // not stop the app from starting: the window and the overlay still work without one.
  try {
    tray = new Tray(trayIcon(config.enabled));
    updateTray();
  } catch (err) {
    console.warn('[open-use] no system tray available here:', err.message);
  }

  const stop = () => {
    if (config.enabled) setEnabled(false, { reason: `Turned off with ${KILL_LABEL}. Agents can't control this computer.` });
  };
  let boundKeys = null;
  for (const choice of KILL_CHOICES) {
    if (!globalShortcut.register(choice.keys, stop)) continue;
    boundKeys = choice.keys;
    killKeys = choice.keys;
    KILL_LABEL = choice.label;
    KILL_CAPS = choice.caps;
    break;
  }
  if (!boundKeys) {
    console.warn('[open-use] no stop shortcut could be registered on this desktop; turn Use off from the window or tray');
  } else if (boundKeys !== KILL_CHOICES[0].keys) {
    console.warn(`[open-use] ${KILL_CHOICES[0].label} was taken, so the stop shortcut is now ${KILL_LABEL}`);
  }

  if (config.enabledUntil) {
    const left = config.enabledUntil - Date.now();
    if (left <= 0) config.enabled = false;
    else offTimer = setTimeout(() => setEnabled(false, { reason: 'Timer ended' }), left);
  }

  setupUpdates();
  await refreshPermissions();
  await connect();
  setInterval(pushState, 5000);
  let lastAutoCheck = 0;
  const pollPerms = async () => {
    const before = { ...permissions };
    await refreshPermissions();
    const gained = [];
    if (permissions.accessibility && !before.accessibility) gained.push('Accessibility');
    if (permissions.screenRecording && !before.screenRecording) gained.push('Screen Recording');
    if (IS_MAC && Date.now() - lastAutoCheck > 6000) { lastAutoCheck = Date.now(); refreshAutomation(false); }
    if (permissions.automation && !before.automation) gained.push('Automation');
    if (dragFor && ((dragFor === 'accessibility' && permissions.accessibility) || (dragFor === 'screen' && permissions.screenRecording))) closeDragHelper();
    if (gained.length) {
      desktop.stop(); // restart the input helper so it picks up the new access
      pushToRenderer('perm-granted', gained);
      if (win && !win.isDestroyed()) { win.show(); app.focus({ steal: true }); }
    }
    if (gained.length || ['accessibility', 'screenRecording', 'automation'].some((k) => before[k] !== permissions[k])) pushState();
  };
  // Check often while something is missing, rarely once everything is allowed.
  (function loop() {
    const settled = IS_MAC
      ? permissions.accessibility && permissions.screenRecording && permissions.automation
      : permissions.accessibility && permissions.screenRecording;
    pollPerms().finally(() => setTimeout(loop, settled ? 15000 : 1500));
  })();

  // Dev hook: render the UI to a PNG without a visible display (used for design QA).
  if (process.env.OPEN_USE_CAPTURE) {
    const [dir, list] = process.env.OPEN_USE_CAPTURE.split('#');
    setTimeout(async () => {
      if (process.env.OPEN_USE_EVAL) fs.writeFileSync(path.join(dir, 'eval.json'), JSON.stringify(await win.webContents.executeJavaScript(process.env.OPEN_USE_EVAL)));
      for (const view of (list || 'computer').split(',')) {
        if (view === 'overlay' || view === 'calm') {
          config.overlay = true;
          showOverlay('Claude Code', 'Clicking');
          const b = screen.getPrimaryDisplay().bounds;
          showOverlayPointer({ kind: 'click', x: b.x + 700, y: b.y + 400 });
          if (view === 'calm') { await new Promise((r) => setTimeout(r, 600)); sendOverlay({ type: 'calm' }); }
          await new Promise((r) => setTimeout(r, 1200));
          fs.writeFileSync(path.join(dir, view + '.txt'), String(await activeOverlay().webContents.executeJavaScript('document.body.className + " | " + document.getElementById("what").textContent')));
          const img = await activeOverlay().webContents.capturePage({ x: 0, y: 0, width: 1100, height: 520 });
          fs.writeFileSync(path.join(dir, view + '.png'), img.toPNG());
          hideOverlay(true);
          continue;
        }
        if (view === 'drag') {
          await showDragHelper('appManagement');
          await new Promise((r) => setTimeout(r, 1500));
          if (dragWin) fs.writeFileSync(path.join(dir, 'drag.png'), (await dragWin.webContents.capturePage()).toPNG());
          closeDragHelper();
          continue;
        }
        await win.webContents.executeJavaScript(`window.__go && window.__go(${JSON.stringify(view)})`);
        await new Promise((r) => setTimeout(r, 1200));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(dir, `${view}.png`), img.toPNG());
        await win.webContents.executeJavaScript(`window.__go && window.__go('close-modal')`).catch(() => {});
      }
      if (process.env.OPEN_USE_MENU) { lastMenuSig = ''; updateTray(); const dump = (items, d = 0) => items.map((i) => '  '.repeat(d) + (i.type === 'separator' ? '—' : i.label) + (i.submenu ? '\n' + dump(i.submenu.items, d + 1) : '')).join('\n'); fs.writeFileSync(path.join(dir, 'menu.txt'), dump(Menu.getApplicationMenu().items.find((i) => i.label === 'Use').submenu.items)); }
      if (!process.env.OPEN_USE_KEEP) { app.isQuitting = true; app.quit(); }
    }, Number(process.env.OPEN_USE_CAPTURE_DELAY || 3500));
  }
});
