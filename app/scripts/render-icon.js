// Renders the app icon (icns) and tray icons from SVG using an offscreen window.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const out = path.join(__dirname, '..', 'src', 'assets'); const build = path.join(__dirname, '..', 'build');
fs.mkdirSync(out, { recursive: true });
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<defs>
 <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a1d26"/><stop offset="1" stop-color="#05060a"/></linearGradient>
 <radialGradient id="glow" cx=".5" cy=".62" r=".5"><stop offset="0" stop-color="#3d5cff" stop-opacity=".55"/><stop offset="1" stop-color="#3d5cff" stop-opacity="0"/></radialGradient>
 <linearGradient id="pill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b76ff"/><stop offset="1" stop-color="#2f4cf0"/></linearGradient>
 <radialGradient id="knob" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#eef1f6"/><stop offset="1" stop-color="#c9d0dc"/></radialGradient>
 <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".12"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>
 <filter id="blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="40"/></filter>
 <clipPath id="sq"><rect x="100" y="100" width="824" height="824" rx="190"/></clipPath>
</defs>
<rect x="100" y="100" width="824" height="824" rx="190" fill="url(#bg)"/>
<g clip-path="url(#sq)">
 <rect x="100" y="100" width="824" height="824" fill="url(#glow)"/>
 <rect x="506" y="40" width="12" height="380" fill="#fff" opacity=".55" filter="url(#blur)"/>
 <rect x="509" y="60" width="6" height="330" fill="#cfd8ff" opacity=".5"/>
</g>
<rect x="100" y="100" width="824" height="412" rx="190" fill="url(#sheen)"/>
<rect x="102" y="102" width="820" height="820" rx="188" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="4"/>
<rect x="232" y="392" width="560" height="300" rx="150" fill="#3d5cff" opacity=".55" filter="url(#blur)"/>
<rect x="232" y="392" width="560" height="300" rx="150" fill="url(#pill)"/>
<rect x="232" y="392" width="560" height="300" rx="150" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="4"/>
<circle cx="642" cy="542" r="118" fill="url(#knob)"/>
</svg>`;
const ICON_OFF = ICON
  .replace(/<rect x="100" y="100" width="824" height="824" fill="url\(#glow\)"\/>/, '')
  .replace(/<rect x="506"[^>]*\/>\s*<rect x="509"[^>]*\/>/, '')
  .replace('<rect x="232" y="392" width="560" height="300" rx="150" fill="#3d5cff" opacity=".55" filter="url(#blur)"/>', '')
  .replace('fill="url(#pill)"', 'fill="#2a2e3a"')
  .replace('<circle cx="642"', '<circle cx="382"');
const tray = (on) => on
  ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 44"><defs><mask id="m"><rect width="44" height="44" fill="#fff"/><circle cx="29" cy="22" r="6" fill="#000"/></mask></defs><rect x="5" y="12" width="34" height="20" rx="10" fill="#000" mask="url(#m)"/></svg>`
  : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 44"><rect x="6.5" y="13.5" width="31" height="17" rx="8.5" fill="none" stroke="#000" stroke-width="3"/><circle cx="15" cy="22" r="4.5" fill="#000"/></svg>`;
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
  await render(ICON_OFF, 1024, path.join(out, 'iconOff.png'));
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
