
// The Context page in the real app, against the real Worker and a fake Configure:
// hostile text from Configure stays text, only configure.dev https links ever open,
// the toggle reaches the server, failures are visible, and other modes explain themselves.
// Run from app/: npm run test:context   (starts wrangler dev and opens an Electron window)
import { _electron } from 'playwright-core';
import { fakeConfigure, startWorker, KEY } from '../../cloud/test/helpers.mjs';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const results = [];
const check = (name, ok, detail = '') => { results.push((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };
const cfg = await fakeConfigure();
const w = await startWorker({ vars: { CONFIGURE_API: cfg.url, CONFIGURE_SECRET_KEY: KEY } });
const home = mkdtempSync(path.join(tmpdir(), 'ou-app-'));
const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(import.meta.dirname, '..'), '--user-data-dir=' + home], env: { ...process.env, OPEN_USE_CLOUD: w.base } });
await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
let win;
for (let i = 0; i < 60 && !win; i++) { win = app.windows().find((x) => x.url().endsWith('renderer/index.html')); if (!win) await new Promise((r) => setTimeout(r, 500)); }
const userData = await app.evaluate(({ app }) => app.getPath('userData'));
check('isolated userData', userData.startsWith(home) || userData.includes('ou-app-'), userData);
await win.waitForFunction(() => window.ou && window.__go, null, { timeout: 30000 });
await win.evaluate(() => window.ou.finishOnboarding());
await win.waitForFunction(async () => (await window.ou.state()).link.status === 'online', null, { timeout: 30000 });
const acct = (await win.evaluate(() => window.ou.ownerKey())).split('_')[1];
check('read account id', /^[A-Za-z0-9]{12}$/.test(acct || ''), acct);

// 1. Hostile summary and preference text must render as text.
await win.evaluate(() => window.__go('context'));
await win.waitForSelector('[data-act="ctx-import"]');
await win.click('[data-act="ctx-import"]');
await win.waitForTimeout(1500);
let opened = await app.evaluate(() => global.__opened[0]);
check('import opens a configure.dev https link', /^https:\/\/accounts\.configure\.dev\//.test(opened || ''), opened);
const sid = opened.split('cfgfh_')[1];
cfg.sessions.get(sid).status = 'ready';
const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script><b>bold</b>';
cfg.profiles.set('openuse-' + acct, { summary: evil, preferences: [evil], imports: { chatgpt: { name: '<i>GPT</i>', memory_count: 3 } } });
await win.evaluate(() => window.dispatchEvent(new Event('focus')));
await win.waitForSelector('.ctx-summary', { timeout: 15000 });
const pwned = await win.evaluate(() => window.__pwned);
const summaryText = await win.textContent('.ctx-summary');
const injected = await win.evaluate(() => !!document.querySelector('.ctx-summary img, .ctx-summary script, .ctx-summary b, .ctx-prefs img, .scope i'));
check('hostile summary renders as text', pwned === undefined && !injected && summaryText.includes('<img src=x'), JSON.stringify({ pwned, injected }));

// 1b. A failed import leaves the button usable, not stuck on "Opening…".
cfg.mode.mint = '500';
await win.click('[data-act="ctx-import"]');
await win.waitForTimeout(2000);
const btn = await win.textContent('[data-act="ctx-import"]');
check('failed import does not leave the button stuck', !/Opening/.test(btn) && !(await win.$eval('[data-act="ctx-import"]', (b) => b.disabled)), btn);
cfg.mode.mint = undefined;

// 2. A link that is not on configure.dev is refused, never opened.
await app.evaluate(() => { global.__opened = []; });
for (const bad of ['javascript:alert(1)', 'https://evil.example/f/x', 'https://configure.dev.evil.example/x', 'https://evilconfigure.dev/f/x', 'https://accounts.configure.dev@evil.example/x', 'http://accounts.configure.dev/x', 'file:///etc/passwd']) {
  cfg.mode.mintUrl = bad;
  await app.evaluate(() => { global.__opened = []; });
  const err = await win.evaluate(() => window.ou.contextConnect().then(() => null, (e) => String(e.message)));
  const opened2 = await app.evaluate(() => global.__opened.length);
  // The worker refuses non-https; the app refuses https on other hosts.
  check('refuses ' + bad, !!err && opened2 === 0, err);
}
cfg.mode.mintUrl = undefined;

// 3. Stop sharing from the UI.
await win.evaluate(() => window.__go('context'));
await win.waitForSelector('[data-act="ctx-share"]');
await win.click('[data-act="ctx-share"]');
await win.waitForFunction(() => !document.querySelector('[data-act="ctx-share"]').classList.contains('on'), null, { timeout: 10000 });
const st = await win.evaluate(() => window.ou.context());
check('toggle turns sharing off on the server', st.shared === false, JSON.stringify({ shared: st.shared }));

// 4. Server down: the page says so instead of looking empty.
await w.stop();
await win.evaluate(() => window.dispatchEvent(new Event('focus')));
await win.waitForFunction(() => /Couldn’t refresh|Couldn’t load/.test(document.body.innerText), null, { timeout: 15000 }).then(() => check('server down is visible', true), () => check('server down is visible', false));

// 5. Non-cloud modes never call the context API and explain why.
await win.evaluate(() => window.ou.setServer({ mode: 'builtin' }));
await new Promise((r) => setTimeout(r, 1500));
const nc = await win.evaluate(() => window.ou.context());
check('builtin mode: unavailable, cloud only', nc.available === false && nc.cloudOnly === true, JSON.stringify(nc));
await win.evaluate(() => window.__go('context'));
await win.waitForTimeout(800);
check('builtin mode: page explains', /Context works with Open Use Cloud/.test(await win.evaluate(() => document.body.innerText)));
await app.close();
cfg.server.close();
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
