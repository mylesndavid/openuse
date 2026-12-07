// Renders the app icon (icns) and tray icons from SVG using an offscreen window.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const out = path.join(__dirname, '..', 'src', 'assets'); const build = path.join(__dirname, '..', 'build');
fs.mkdirSync(out, { recursive: true });
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<defs>
 <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34373e"/><stop offset="1" stop-color="#0c0d10"/></linearGradient>
 <linearGradient id="ring" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#cfd6df"/><stop offset="1" stop-color="#7d8898"/></linearGradient>
 <linearGradient id="ring2" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ffffff" stop-opacity=".9"/><stop offset=".5" stop-color="#ffffff" stop-opacity="0"/></linearGradient>
 <radialGradient id="core" cx=".38" cy=".3" r=".75"><stop offset="0" stop-color="#fff"/><stop offset=".35" stop-color="#e3e8ef"/><stop offset="1" stop-color="#6f7b8c"/></radialGradient>
 <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#a9c4f0" stop-opacity=".55"/><stop offset="1" stop-color="#a9c4f0" stop-opacity="0"/></radialGradient>
 <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
</defs>
<rect x="100" y="100" width="824" height="824" rx="190" fill="url(#bg)"/>
<rect x="100" y="100" width="824" height="412" rx="190" fill="url(#sheen)"/>
<rect x="102" y="102" width="820" height="820" rx="188" fill="none" stroke="rgba(255,255,255,.16)" stroke-width="4"/>
<circle cx="512" cy="512" r="300" fill="url(#glow)"/>
<circle cx="512" cy="512" r="228" fill="none" stroke="url(#ring)" stroke-width="74"/>
<circle cx="512" cy="512" r="228" fill="none" stroke="url(#ring2)" stroke-width="10" opacity=".6"/>
<circle cx="512" cy="512" r="86" fill="url(#core)"/>
</svg>`;
const tray = (on) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 44"><circle cx="22" cy="22" r="13" fill="none" stroke="#000" stroke-width="5"/>${on ? '<circle cx="22" cy="22" r="5.5" fill="#000"/>' : ''}</svg>`;
async function render(svg, size, file) {
  const cap = Math.max(size, 256);
  const w = new BrowserWindow({ width: cap, height: cap, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html,' + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${cap}" height="${cap}" `)}</body></html>`));
  await new Promise((r) => setTimeout(r, 300));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: cap, height: cap });
  fs.writeFileSync(file, img.resize({ width: size, height: size, quality: 'best' }).toPNG()); w.destroy();
}
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  await render(ICON, 1024, path.join(out, 'icon.png'));
  await render(tray(false), 44, path.join(out, 'trayTemplate@2x.png'));
  await render(tray(false), 22, path.join(out, 'trayTemplate.png'));
  await render(tray(true), 44, path.join(out, 'trayOnTemplate@2x.png'));
  await render(tray(true), 22, path.join(out, 'trayOnTemplate.png'));
  const set = path.join(build, 'icon.iconset'); fs.mkdirSync(set, { recursive: true });
  for (const s of [16, 32, 128, 256, 512]) {
    execFileSync('sips', ['-z', String(s), String(s), path.join(out, 'icon.png'), '--out', path.join(set, `icon_${s}x${s}.png`)]);
    execFileSync('sips', ['-z', String(s * 2), String(s * 2), path.join(out, 'icon.png'), '--out', path.join(set, `icon_${s}x${s}@2x.png`)]);
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(build, 'icon.icns')]);
  console.log('icons done'); app.quit();
});
