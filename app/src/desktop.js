'use strict';

// Desktop control: screenshots via `screencapture` (macOS) or the screen-capture APIs
// (Linux), input via the ou-input helper. Agents see screenshots scaled to display
// points (capped at 1568px wide), and all coordinates they send are in that image space.

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { screen, nativeImage, desktopCapturer } = require('electron');

const IS_MAC = process.platform === 'darwin';
const IS_LINUX = process.platform === 'linux';

const MAX_WIDTH = 1568;
// Model clients shrink images above ~1.15 megapixels, which blurs small text and skews
// coordinates. Staying under it means the agent sees exactly what we send.
const MAX_PIXELS = 1_150_000;
// Many clients still shrink anything wider than 1024 px, so that's the default: what the
// agent sees is exactly the coordinate space we use. size "large" opts into more detail.
const DEFAULT_WIDTH = 1024;
const widthFor = (d, size) => Math.floor(size === 'large' ? Math.min(d.width, MAX_WIDTH, Math.sqrt(MAX_PIXELS * (d.width / d.height))) : Math.min(d.width, DEFAULT_WIDTH));

class Desktop {
  constructor({ helperPath, onPointer, listWindowsFallback }) {
    this.helperPath = helperPath;
    this.onPointer = onPointer || (() => {});
    // Used when the X11 window list is unavailable (Wayland): read the accessibility tree instead.
    this.listWindowsFallback = listWindowsFallback || null;
    this.ownCursor = true; // agent gets a drawn cursor; the user's pointer snaps back after clicks
    this.proc = null;
    this.seq = 0;
    this.waiting = new Map();
    this.frames = new Map(); // display index -> { scale, originX, originY, width, height }
  }

  _ensure() {
    if (this.proc && !this.proc.killed) return;
    this.proc = spawn(this.helperPath, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      const w = this.waiting.get(msg.id);
      if (!w) return;
      this.waiting.delete(msg.id);
      msg.ok ? w.resolve(msg) : w.reject(new Error(msg.error || 'Input helper failed'));
    });
    this.proc.on('exit', () => {
      for (const w of this.waiting.values()) w.reject(new Error('Input helper exited'));
      this.waiting.clear();
      this.proc = null;
    });
  }

  send(op, args = {}) {
    this._ensure();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ id, op, ...args }) + '\n');
      setTimeout(() => {
        if (this.waiting.delete(id)) reject(new Error(`Input helper timed out on ${op}`));
      }, 30_000);
    });
  }

  permissions({ prompt = false, requestScreen = false } = {}) {
    return this.send('status', { prompt, requestScreen });
  }

  displays() {
    const primary = screen.getPrimaryDisplay();
    return [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d, i) => ({
      index: i + 1,
      id: d.id,
      width: d.bounds.width,
      height: d.bounds.height,
      x: d.bounds.x,
      y: d.bounds.y,
      scaleFactor: d.scaleFactor,
    }));
  }

  // Map agent coordinates (image space of the last screenshot of `display`) to global points.
  toGlobal(x, y, display = 1) {
    const d = this.displays()[display - 1] || this.displays()[0];
    const f = this.frames.get(display) || { scale: 1 };
    return { x: d.x + Number(x) / f.scale, y: d.y + Number(y) / f.scale };
  }

  async capture(display) {
    if (!IS_MAC) return this.captureLinux(display);
    const file = path.join(os.tmpdir(), `open-use-shot-${process.pid}-${Date.now()}.png`);
    await new Promise((resolve, reject) =>
      execFile('/usr/sbin/screencapture', ['-x', '-C', '-t', 'png', '-D', String(display), file], (err) => (err ? reject(err) : resolve()))
    );
    const img = nativeImage.createFromPath(file);
    fs.rm(file, () => {});
    if (img.isEmpty()) throw new Error('Screenshot failed. Grant Screen Recording to Open Use in System Settings → Privacy & Security.');
    return img;
  }

  // Linux: Electron's screen capture (X11 directly; Wayland through the desktop portal,
  // which asks the owner once per session). If that is unavailable — a bare X server with
  // no portal, a missing PipeWire — fall back to whichever screenshot tool is installed.
  async captureLinux(display) {
    const d = this.displays()[display - 1] || this.displays()[0];
    const f = d.scaleFactor || 1;
    const want = { width: Math.max(1, Math.round(d.width * f)), height: Math.max(1, Math.round(d.height * f)) };
    let img = null;
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: want,
        fetchWindowIcons: false,
      });
      const byId = sources.find((s) => String(s.display_id) === String(d.id));
      const src = byId || sources[display - 1];
      if (src && src.thumbnail && !src.thumbnail.isEmpty()) img = src.thumbnail;
    } catch { /* fall through to the tools below */ }
    if (img && !img.isEmpty()) return img;

    const file = path.join(os.tmpdir(), `open-use-shot-${process.pid}-${Date.now()}.png`);
    const crop = `${Math.round(d.width * f)}x${Math.round(d.height * f)}+${Math.round(d.x * f)}+${Math.round(d.y * f)}`;
    const trials = [
      ['grim', ['-g', `${crop}`, file]], // wlroots compositors
      ['import', ['-window', 'root', file]], // ImageMagick, X11
      ['scrot', ['-o', file]], // X11
    ];
    for (const [bin, args] of trials) {
      const ok = await new Promise((resolve) => execFile(bin, args, (err) => resolve(!err)));
      if (!ok) continue;
      const shot = nativeImage.createFromPath(file);
      fs.rm(file, () => {});
      if (!shot.isEmpty()) {
        // `import`/`scrot` give the whole root; crop this display out of it.
        const size = shot.getSize();
        if (size.width > d.width * f + 2 || size.height > d.height * f + 2) {
          const rect = { x: Math.round(d.x * f), y: Math.round(d.y * f), width: Math.round(d.width * f), height: Math.round(d.height * f) };
          rect.x = Math.max(0, Math.min(rect.x, size.width - 1));
          rect.y = Math.max(0, Math.min(rect.y, size.height - 1));
          rect.width = Math.max(8, Math.min(rect.width, size.width - rect.x));
          rect.height = Math.max(8, Math.min(rect.height, size.height - rect.y));
          return shot.crop(rect);
        }
        return shot;
      }
    }
    throw new Error('Screenshot failed. On Wayland, accept the screen-sharing prompt; on X11 make sure Electron can read the display (XWayland is fine).');
  }

  async screenshot({ display = 1, size: wanted } = {}) {
    const d = this.displays()[display - 1];
    if (!d) throw new Error(`No display ${display}. This computer has ${this.displays().length}.`);
    let img = await this.capture(display);
    const targetW = widthFor(d, wanted);
    const scale = targetW / d.width; // image px per point
    img = img.resize({ width: targetW, quality: 'best' });
    const size = img.getSize();
    this.frames.set(display, { scale, width: size.width, height: size.height });
    const jpeg = img.toJPEG(82);
    return { image: jpeg, width: size.width, height: size.height, scale, display };
  }

  async screenshotContent(display = 1, note, size) {
    const shot = await this.screenshot({ display, size });
    const front = await this.send('frontmost').catch(() => ({}));
    return {
      shot,
      content: [
        { type: 'image', data: shot.image.toString('base64'), mimeType: 'image/jpeg' },
        { type: 'text', text: `${note ? note + ' ' : ''}Display ${display}: ${shot.width}×${shot.height}. Frontmost app: ${front.app || 'unknown'}. Use these image coordinates (with display ${display}) for click, drag and scroll.${this.displays().length > 1 ? ` This computer has ${this.displays().length} displays; pass display to see another.` : ''}` },
      ],
    };
  }

  async run(tool, args) {
    args = args || {};
    const display = Number(args.display || 1);
    // Never let a malformed call reach the real screen.
    const need = (...keys) => {
      const bad = keys.filter((k) => args[k] === undefined || args[k] === null || args[k] === '' || !Number.isFinite(Number(args[k])));
      if (bad.length) throw new Error(`${tool} needs numeric ${bad.join(' and ')} (screenshot coordinates). Nothing was done.`);
    };
    if (tool === 'click' || tool === 'move_mouse') need('x', 'y');
    if (tool === 'drag') need('from_x', 'from_y', 'to_x', 'to_y');
    if (tool === 'scroll' && (args.x !== undefined || args.y !== undefined)) need('x', 'y');
    if (tool === 'type_text' && (args.text === undefined || args.text === null)) throw new Error('type_text needs text. Nothing was done.');
    if (tool === 'press_keys' && !args.keys) throw new Error('press_keys needs keys, like "cmd+c". Nothing was done.');
    if (!Number.isInteger(display) || display < 1 || display > this.displays().length) throw new Error(`No display ${args.display}. This computer has ${this.displays().length}.`);
    // Coordinates must land inside that display's screenshot. Never send input off-screen.
    const dd = this.displays()[display - 1];
    const fr = this.frames.get(display) || { width: widthFor(dd), height: Math.round(widthFor(dd) * dd.height / dd.width) };
    const inside = (xk, yk) => {
      const x = Number(args[xk]), y = Number(args[yk]);
      if (x < 0 || y < 0 || x >= fr.width || y >= fr.height) throw new Error(`(${x}, ${y}) is outside display ${display}, whose screenshot is ${fr.width}×${fr.height}. Nothing was done. Use coordinates from the latest screenshot of that display.`);
    };
    if (tool === 'click' || tool === 'move_mouse' || (tool === 'scroll' && args.x !== undefined)) inside('x', 'y');
    if (tool === 'drag') { inside('from_x', 'from_y'); inside('to_x', 'to_y'); }
    const sz = { sw: dd.width, sh: dd.height }; // uinput maps points onto the display
    const after = async (note, extra = {}) => {
      if (!args.screenshot) return { content: [{ type: 'text', text: note }], ...extra };
      await sleep(350);
      const s = await this.screenshotContent(display, note);
      return { content: s.content, shot: s.shot, ...extra };
    };

    switch (tool) {
      case 'zoom': {
        // Full-resolution crop of part of the latest screenshot, for reading small text.
        need('x', 'y', 'width', 'height');
        const d = this.displays()[display - 1];
        const f = this.frames.get(display);
        if (!f) throw new Error('Take a screenshot first; zoom uses its coordinates.');
        const img = await this.capture(display);
        const px = img.getSize().width / d.width; // device pixels per point
        const toPx = (v) => Math.round((Number(v) / f.scale) * px);
        let rect = { x: toPx(args.x), y: toPx(args.y), width: toPx(args.width), height: toPx(args.height) };
        const full = img.getSize();
        rect.x = Math.max(0, Math.min(rect.x, full.width - 1)); rect.y = Math.max(0, Math.min(rect.y, full.height - 1));
        rect.width = Math.max(8, Math.min(rect.width, full.width - rect.x)); rect.height = Math.max(8, Math.min(rect.height, full.height - rect.y));
        let crop = img.crop(rect);
        const k = Math.min(1, MAX_WIDTH / rect.width, Math.sqrt(MAX_PIXELS / (rect.width * rect.height)));
        if (k < 1) crop = crop.resize({ width: Math.round(rect.width * k), quality: 'best' });
        const out = crop.getSize();
        const per = Number(args.width) / out.width;
        return {
          content: [
            { type: 'image', data: crop.toJPEG(88).toString('base64'), mimeType: 'image/jpeg' },
            { type: 'text', text: `Zoomed ${args.width}×${args.height} at (${args.x}, ${args.y}) of the last screenshot, shown at ${out.width}×${out.height}. To act on a point (zx, zy) in this zoom, use x = ${args.x} + zx × ${per.toFixed(4)}, y = ${args.y} + zy × ${per.toFixed(4)} in click/scroll.` },
          ],
        };
      }
      case 'screenshot': {
        this.onPointer({ kind: 'look', display: this.displays()[display - 1] || this.displays()[0] });
        const s = await this.screenshotContent(display, '', args.size);
        return { content: s.content, shot: s.shot };
      }
      case 'click': {
        const p = this.toGlobal(args.x, args.y, display);
        this.onPointer({ kind: 'click', ...p });
        if (this.ownCursor) await sleep(380); // let the drawn cursor arrive first
        await this.send('click', { x: p.x, y: p.y, button: args.button || 'left', clicks: args.clicks || 1, modifiers: args.modifiers || [], restore: this.ownCursor, ...sz });
        return after(`Clicked ${args.button || 'left'}${(args.clicks || 1) > 1 ? ` ×${args.clicks}` : ''} at (${args.x}, ${args.y}).`, { point: p });
      }
      case 'move_mouse': {
        const p = this.toGlobal(args.x, args.y, display);
        this.onPointer({ kind: 'move', ...p });
        await this.send('move', { ...p, ...sz });
        return after(`Pointer at (${args.x}, ${args.y}).`, { point: p });
      }
      case 'drag': {
        const a = this.toGlobal(args.from_x, args.from_y, display);
        const b = this.toGlobal(args.to_x, args.to_y, display);
        this.onPointer({ kind: 'drag', ...a, toX: b.x, toY: b.y });
        if (this.ownCursor) await sleep(300);
        await this.send('drag', { fromX: a.x, fromY: a.y, toX: b.x, toY: b.y, restore: this.ownCursor, ...sz });
        return after(`Dragged from (${args.from_x}, ${args.from_y}) to (${args.to_x}, ${args.to_y}).`, { point: b });
      }
      case 'scroll': {
        const req = { dx: Number(args.dx || 0), dy: args.dy === undefined ? 5 : Number(args.dy) };
        if (args.x !== undefined && args.y !== undefined) {
          Object.assign(req, this.toGlobal(args.x, args.y, display), sz);
          this.onPointer({ kind: 'scroll', x: req.x, y: req.y });
          req.restore = this.ownCursor;
          if (this.ownCursor) await sleep(300);
        }
        await this.send('scroll', req);
        return after(`Scrolled dy=${req.dy} dx=${req.dx}.`);
      }
      case 'type_text':
        this.onPointer({ kind: 'type' });
        await this.send('type', { text: String(args.text) });
        return after(`Typed ${String(args.text).length} characters.`);
      case 'press_keys':
        this.onPointer({ kind: 'keys', label: args.keys });
        await this.send('keys', { keys: String(args.keys) });
        return after(`Pressed ${args.keys}.`);
      case 'open_app': {
        if (!args.target && !args.name) throw new Error('Pass name or target.');
        if (!IS_MAC) {
          await openLinux(args.name, args.target);
          await sleep(900);
          this.onPointer({ kind: 'look', display: dd });
          return after(`Opened ${args.name || args.target}.`);
        }
        const argv = args.target ? (args.name ? ['-a', args.name, args.target] : [args.target]) : ['-a', String(args.name || '')];
        await new Promise((resolve, reject) =>
          execFile('/usr/bin/open', argv, (err, _o, stderr) => (err ? reject(new Error(stderr.trim() || err.message)) : resolve()))
        );
        await sleep(900);
        return after(`Opened ${args.name || args.target}.`);
      }
      case 'list_windows': {
        // Each window with the display it's on and its bounds in that display's screenshot
        // coordinates, so windows on a second monitor are directly clickable with display: N.
        let windows;
        try {
          ({ windows } = await this.send('windows'));
        } catch (err) {
          const alt = this.listWindowsFallback ? await this.listWindowsFallback().catch(() => null) : null;
          if (alt) return { content: [{ type: 'text', text: alt }] };
          throw err;
        }
        const ds = this.displays();
        const rows = windows.map((w) => {
          const cx = w.x + w.width / 2, cy = w.y + w.height / 2;
          const d = ds.find((x) => cx >= x.x && cx < x.x + x.width && cy >= x.y && cy < x.y + x.height) || ds[0];
          const sc = (this.frames.get(d.index) || { scale: widthFor(d) / d.width }).scale;
          return { app: w.app, title: w.title, display: d.index, x: Math.round((w.x - d.x) * sc), y: Math.round((w.y - d.y) * sc), width: Math.round(w.width * sc), height: Math.round(w.height * sc) };
        });
        return { content: [{ type: 'text', text: JSON.stringify(rows, null, 2) + `\n\nDisplays: ${ds.map((d) => `${d.index} = ${d.width}×${d.height}${d.index === 1 ? ' (main)' : ''}`).join(', ')}. Bounds are in each window's own display screenshot coordinates; pass that display to screenshot/click.` }] };
      }
      default:
        throw new Error(`Unknown desktop tool ${tool}`);
    }
  }

  stop() {
    if (this.proc) this.proc.kill();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- Linux: opening apps
// macOS has `open -a <name>`; Linux has .desktop files. Read the entry, strip the field
// codes from Exec, and launch it detached so it outlives nothing in particular.

function dataDirs() {
  const home = process.env.HOME || os.homedir();
  const dirs = [
    path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'applications'),
    '/usr/local/share/applications',
    '/usr/share/applications',
    path.join(home, '.local/share/flatpak/exports/share/applications'),
    '/var/lib/flatpak/exports/share/applications',
  ];
  for (const d of (process.env.XDG_DATA_DIRS || '').split(':')) {
    if (d) dirs.push(path.join(d, 'applications'));
  }
  return dirs.filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
}

function readEntry(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  // Only the [Desktop Entry] group describes launchable apps.
  const group = text.split(/^\[/m).find((g) => g.startsWith('Desktop Entry]'));
  if (!group) return null;
  const kv = {};
  for (const line of group.split('\n')) {
    const m = /^([A-Za-z0-9-]+)\s*=\s*(.*)$/.exec(line.trim());
    if (m && !(m[1] in kv)) kv[m[1]] = m[2];
  }
  if ((kv.Type && kv.Type !== 'Application') || kv.NoDisplay === 'true' || kv.Hidden === 'true') return null;
  const name = (kv.Name || '').trim();
  const exec = (kv.Exec || '').trim();
  if (!name || !exec) return null;
  const id = path.basename(file).replace(/\.desktop$/, '');
  const words = new Set([name, id, ...(kv.Keywords || '').split(';')].map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (kv.StartupWMClass) words.add(kv.StartupWMClass.trim().toLowerCase());
  return { file, id, name, exec, terminal: kv.Terminal === 'true', words };
}

function desktopEntries() {
  const out = [];
  for (const dir of dataDirs()) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      const full = path.join(dir, n);
      if (n.endsWith('.desktop')) {
        const e = readEntry(full);
        if (e) out.push(e);
      } else {
        // applications/kde4, applications/vendor subdirectories
        try {
          for (const sub of fs.readdirSync(full)) {
            if (!sub.endsWith('.desktop')) continue;
            const e = readEntry(path.join(full, sub));
            if (e) out.push(e);
          }
        } catch {}
      }
    }
  }
  return out;
}

function execArgv(exec, target) {
  const hasFileCode = /%[fFuU]/.test(exec);
  const cleaned = exec
    .replace(/%[fFuUdDnNickvm]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const argv = cleaned.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
  const words = argv.map((w) => w.replace(/^["']|["']$/g, ''));
  if (target && hasFileCode) words.push(target);
  return words;
}

function openLinux(name, target) {
  return new Promise((resolve, reject) => {
    // No app named: hand a file or URL to the desktop's default handler.
    if (!name) {
      if (!target) return reject(new Error('Pass name or target.'));
      const p = spawn('xdg-open', [String(target)], { detached: true, stdio: 'ignore' });
      p.on('error', (e) => reject(new Error(`Could not open ${target}: ${e.message}`)));
      p.on('spawn', () => { p.unref(); resolve(); });
      return;
    }
    const want = String(name).trim().toLowerCase();
    const entries = desktopEntries();
    const entry = entries.find((e) => e.name.toLowerCase() === want)
      || entries.find((e) => e.id.toLowerCase() === want)
      || entries.find((e) => e.words.has(want))
      || entries.find((e) => e.name.toLowerCase().startsWith(want));
    if (!entry) {
      return reject(new Error(`No application named "${name}". Install it, or list what is available with the desktop_list_apps tool.`));
    }
    const argv = execArgv(entry.exec, target);
    const cmd = entry.terminal ? (process.env.TERMINAL || 'x-terminal-emulator') : argv.shift();
    const args = entry.terminal ? ['-e', ...argv] : argv;
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', (e) => reject(new Error(`Could not launch ${entry.name}: ${e.message}`)));
    child.on('spawn', () => { child.unref(); resolve(); });
  });
}

module.exports = { Desktop, _test: { desktopEntries, execArgv, openLinux } };
