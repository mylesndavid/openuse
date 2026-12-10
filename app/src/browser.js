'use strict';

// Browser control: a dedicated, persistent Chrome profile driven with playwright-core.
// The owner can sign in to sites in this profile once; agents reuse the session.

const fs = require('fs');

const SNAPSHOT_SCRIPT = () => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const label = (el) => {
    const t =
      el.getAttribute('aria-label') ||
      (el.labels && el.labels[0] && el.labels[0].innerText) ||
      el.getAttribute('placeholder') ||
      el.getAttribute('title') ||
      el.getAttribute('alt') ||
      el.innerText ||
      el.value ||
      el.getAttribute('name') ||
      '';
    return t.replace(/\s+/g, ' ').trim().slice(0, 80);
  };
  document.querySelectorAll('[data-ou-ref]').forEach((el) => el.removeAttribute('data-ou-ref'));
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=switch], [role=option], [role=combobox], [contenteditable=""], [contenteditable=true], [onclick], [tabindex]:not([tabindex="-1"])';
  const items = [];
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    if (!visible(el) || n >= 250) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom < -200 || r.top > innerHeight * 3) continue;
    const ref = ++n;
    el.setAttribute('data-ou-ref', String(ref));
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'input' ? `input:${el.type}` : tag);
    let extra = '';
    if (tag === 'input' || tag === 'textarea') extra = el.value ? ` value="${String(el.value).slice(0, 40)}"` : '';
    if (el.type === 'checkbox' || el.type === 'radio') extra = el.checked ? ' checked' : '';
    if (tag === 'a') extra = ` → ${el.getAttribute('href').slice(0, 80)}`;
    const off = innerHeight > 50 && r.top > innerHeight ? ' (below fold)' : '';
    items.push(`[${ref}] ${role} "${label(el)}"${extra}${off}`);
  }
  const text = (document.body ? document.body.innerText : '').replace(/\n{3,}/g, '\n\n').trim();
  return { url: location.href, title: document.title, items, text: text.slice(0, 6000), truncated: text.length > 6000 };
};

class Browser {
  constructor({ profileDir, onActivity }) {
    this.onPointer = arguments[0].onPointer || (() => {});
    this.profileDir = profileDir;
    this.onActivity = onActivity || (() => {});
    this.context = null;
    this.page = null;
    this.launching = null;
  }

  async _ctx() {
    if (this.context) return this.context;
    if (this.launching) return this.launching;
    this.launching = (async () => {
      const { chromium } = require('playwright-core');
      fs.mkdirSync(this.profileDir, { recursive: true });
      const opts = { headless: false, viewport: null, args: ['--no-first-run', '--no-default-browser-check', '--window-size=1280,860'], ignoreDefaultArgs: ['--enable-automation'] };
      let ctx;
      try {
        ctx = await chromium.launchPersistentContext(this.profileDir, { ...opts, channel: 'chrome' });
      } catch (err) {
        const candidates = process.platform === 'darwin'
          ? ['/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
          : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/brave-browser', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'];
        const fallback = candidates.find((p) => fs.existsSync(p));
        if (!fallback) throw new Error(process.platform === 'darwin'
          ? 'Open Use needs Google Chrome (or Chromium, Brave, Edge) installed for browser control.'
          : 'Open Use needs Chrome, Chromium, Brave or Edge for browser control (sudo apt install chromium-browser, or install Google Chrome).');
        ctx = await chromium.launchPersistentContext(this.profileDir, { ...opts, executablePath: fallback });
      }
      ctx.on('close', () => {
        this.context = null;
        this.page = null;
      });
      ctx.on('page', (p) => (this.page = p));
      this.context = ctx;
      this.page = ctx.pages()[0] || (await ctx.newPage());
      return ctx;
    })();
    try {
      return await this.launching;
    } finally {
      this.launching = null;
    }
  }

  async _page() {
    const ctx = await this._ctx();
    if (!this.page || this.page.isClosed()) this.page = ctx.pages().find((p) => !p.isClosed()) || (await ctx.newPage());
    return this.page;
  }

  async snapshotText() {
    const page = await this._page();
    await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
    const s = await page.evaluate(SNAPSHOT_SCRIPT);
    return [
      `URL: ${s.url}`,
      `Title: ${s.title}`,
      '',
      `Interactive elements (${s.items.length}):`,
      ...s.items,
      '',
      'Page text:',
      s.text + (s.truncated ? '\n…(truncated)' : ''),
    ].join('\n');
  }

  // Find the target fast and say what to do when it isn't there.
  async _find(page, args) {
    const loc = this._locator(page, args);
    try {
      await loc.waitFor({ state: 'visible', timeout: 2500 });
    } catch {
      if (args.ref !== undefined && args.ref !== null) throw new Error(`Element [${args.ref}] isn’t on the page anymore (the page changed since that snapshot). Take a new browser_snapshot and use a current element number.`);
      if (args.selector) throw new Error(`Nothing visible matches the selector ${args.selector}. Take a browser_snapshot to see what’s on the page.`);
      throw new Error(`No visible element with the text “${args.text}” on this page. Take a browser_snapshot to see what’s there.`);
    }
    return loc;
  }

  _locator(page, args) {
    if (args.ref !== undefined && args.ref !== null) return page.locator(`[data-ou-ref="${Number(args.ref)}"]`).first();
    if (args.selector) return page.locator(args.selector).first();
    if (args.text) return page.getByText(args.text, { exact: false }).first();
    throw new Error('Pass ref (from browser_snapshot), selector, or text.');
  }

  async _shot(fullPage = false) {
    const page = await this._page();
    const buf = await page.screenshot({ type: 'jpeg', quality: 75, fullPage });
    return { image: buf };
  }

  async run(tool, args) {
    const text = (t) => ({ content: [{ type: 'text', text: t }] });
    switch (tool) {
      case 'browser_open': {
        await this._ctx();
        if (!args.url) throw new Error('browser_open needs a url.');
        let url = String(args.url);
        if (!/^[a-z]+:/i.test(url)) url = 'https://' + url;
        const page = args.new_tab ? await this.context.newPage() : await this._page();
        this.page = page;
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await page.bringToFront().catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
        const shot = await this._shot();
        return { ...text(await this.snapshotText()), shot };
      }
      case 'browser_snapshot':
        return text(await this.snapshotText());
      case 'browser_click': {
        const page = await this._page();
        const target = await this._find(page, args);
        await this._showCursor(page, target, 'click');
        await target.click({ timeout: 6000 });
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
        await sleep(400);
        return { ...text(`Clicked. Now on: ${page.url()}\n\n${await this.snapshotText()}`), shot: await this._shot() };
      }
      case 'browser_type': {
        const page = await this._page();
        if (args.text === undefined || args.text === null) throw new Error('browser_type needs text.');
        const loc = await this._find(page, { ...args, text: args.ref !== undefined || args.selector ? undefined : args.target_text });
        await this._showCursor(page, loc, 'click');
        await loc.fill(String(args.text), { timeout: 6000 });
        if (args.submit) {
          await loc.press('Enter');
          await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
          await sleep(600);
          return { ...text(`Typed and submitted. Now on: ${page.url()}\n\n${await this.snapshotText()}`), shot: await this._shot() };
        }
        return text('Typed.');
      }
      case 'browser_press': {
        const page = await this._page();
        await page.keyboard.press(String(args.key));
        await sleep(300);
        return text(`Pressed ${args.key}.`);
      }
      case 'browser_scroll': {
        const page = await this._page();
        await page.mouse.wheel(Number(args.dx || 0), args.dy === undefined ? 800 : Number(args.dy));
        await sleep(300);
        return text(await this.snapshotText());
      }
      case 'browser_screenshot': {
        const shot = await this._shot(!!args.full_page);
        const page = await this._page();
        return { content: [{ type: 'image', data: shot.image.toString('base64'), mimeType: 'image/jpeg' }, { type: 'text', text: `${page.url()}` }], shot };
      }
      case 'browser_tabs': {
        const ctx = await this._ctx();
        const pages = ctx.pages();
        const action = args.action || 'list';
        if (action === 'select' || action === 'close') {
          const p = pages[Number(args.index)];
          if (!p) throw new Error(`No tab ${args.index}.`);
          if (action === 'select') {
            this.page = p;
            await p.bringToFront();
          } else {
            await p.close();
          }
        }
        const now = ctx.pages();
        const rows = await Promise.all(now.map(async (p, i) => `${i}${p === this.page ? ' *' : ''}  ${(await p.title().catch(() => '')) || '(untitled)'} — ${p.url()}`));
        return text(rows.join('\n') || 'No tabs.');
      }
      case 'browser_back': {
        const page = await this._page();
        await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
        return text(await this.snapshotText());
      }
      default:
        throw new Error(`Unknown browser tool ${tool}`);
    }
  }

  // Draw the agent's cursor over the element on screen, so browser clicks are visible too.
  async _showCursor(page, loc, kind) {
    try {
      await loc.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
      const box = await loc.boundingBox();
      if (!box) return;
      const w = await page.evaluate(() => ({ x: window.screenX, y: window.screenY, top: window.outerHeight - window.innerHeight, side: (window.outerWidth - window.innerWidth) / 2 }));
      this.onPointer({ kind, x: w.x + w.side + box.x + box.width / 2, y: w.y + w.top + box.y + box.height / 2 });
      await sleep(380); // let the drawn cursor arrive before the click
    } catch {}
  }

  // Screen bounds of the agent's Chrome window (for the overlay).
  async windowBounds() {
    try {
      if (!this.context || !this.page) return null;
      const cdp = await this.context.newCDPSession(this.page);
      const { bounds } = await cdp.send('Browser.getWindowForTarget');
      await cdp.detach().catch(() => {});
      return bounds;
    } catch { return null; }
  }

  async stop() {
    if (this.context) await this.context.close().catch(() => {});
    this.context = null;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { Browser };
