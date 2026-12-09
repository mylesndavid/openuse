/* Open Use: agent registry and real icons, shared by the app and the overlay. */
(() => {
// ---------------- Agents (real icons) ----------------
// [id, name, file, tile bg, padding, snippet tab]
const AGENTS = [
  ['claude', 'Claude Code', 'claude.png', '#d97757', 0, 'claude'], ['chatgpt', 'ChatGPT', 'chatgpt.svg', '#000', 0.16, 'any'], ['codex', 'Codex', 'codex.svg', '#fff', 0.14, 'any'],
  ['devin', 'Devin', 'devin.png', '#000', 0, 'any'], ['capy', 'Capy', null, '#000', 0, 'any'], ['cursor', 'Cursor', 'cursor.svg', '#f4f4f0', 0, 'cursor'],
  ['gemini', 'Gemini', null, '#fff', 0, 'any'], ['copilot', 'GitHub Copilot', null, '#000', 0, 'cursor'], ['windsurf', 'Windsurf', null, '#0b100f', 0, 'cursor'],
  ['cline', 'Cline', 'cline.svg', '#fff', 0.14, 'cursor'], ['amp', 'Amp', 'amp.svg', '#0f1a14', 0, 'claude'], ['factory', 'Droid', 'factory.svg', '#000', 0, 'any'],
  ['manus', 'Manus', 'manus.png', '#fff', 0, 'any'], ['perplexity', 'Comet', 'perplexity.svg', '#000', 0, 'any'], ['replit', 'Replit', 'replit.png', '#fff', 0.1, 'any'],
  ['lovable', 'Lovable', 'lovable.png', '#fff', 0, 'any'], ['bolt', 'Bolt', 'bolt.svg', '#000', 0, 'any'], ['v0', 'v0', 'v0.png', '#000', 0, 'any'],
  ['kiro', 'Kiro', 'kiro.svg', '#7c3aed', 0, 'cursor'], ['augment', 'Augment', 'augment.svg', '#000', 0.12, 'cursor'], ['kilo', 'Kilo Code', 'kilo.png', '#000', 0, 'cursor'],
  ['zed', 'Zed', 'zed.png', '#fff', 0.14, 'cursor'], ['warp', 'Warp', 'warp.png', '#000', 0, 'any'], ['opencode', 'opencode', 'opencode.png', '#000', 0, 'any'],
  ['openhands', 'OpenHands', 'openhands.svg', '#000', 0, 'any'], ['jules', 'Jules', 'jules.svg', '#fff', 0.1, 'any'], ['grok', 'Grok', 'grok.png', '#000', 0, 'any'],
  ['trae', 'Trae', 'trae.png', '#000', 0, 'cursor'], ['deepseek', 'DeepSeek', 'deepseek.png', '#fff', 0.1, 'any'], ['genspark', 'Genspark', 'genspark.png', '#000', 0, 'any'],
  ['lindy', 'Lindy', 'lindy.png', '#fdf6ec', 0, 'any'], ['n8n', 'n8n', 'n8n.png', '#fff', 0, 'any'],
];
const agentById = (id) => AGENTS.find((a) => a[0] === id);
const agentFor = (name) => {
  const n = String(name || '').toLowerCase();
  return AGENTS.find((a) => n.includes(a[1].toLowerCase())) || AGENTS.find((a) => n.includes(a[0])) || (/claude/.test(n) ? agentById('claude') : /copilot/.test(n) ? agentById('copilot') : null);
};
function aico(a, size = 40) {
  const r = Math.round(size * 0.26);
  const box = (bg, inner, pad = 0) => `<span class="aico" style="width:${size}px;height:${size}px;border-radius:${r}px;background:${bg};padding:${Math.round(size * pad)}px">${inner}</span>`;
  if (!a) return `<span class="aico" style="width:${size}px;height:${size}px;border-radius:${r}px;background:#1d2029;display:grid;place-items:center;color:#9aa0ad"><svg width="${Math.round(size * 0.5)}" height="${Math.round(size * 0.5)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg></span>`;
  const [id, , file, bg, pad] = a;
  const sv = (d, color) => `<svg width="100%" height="100%" viewBox="0 0 24 24"><path d="${d}" fill="${color}"/></svg>`;
  if (id === 'capy') return box('#000', window.BRAND.capy.replace('<svg', '<svg width="100%" height="100%"'), 0.15);
  if (id === 'gemini') return box('#fff', sv(window.BRAND.paths.gemini, '#4285f4'), 0.18);
  if (id === 'copilot') return box('#000', sv(window.BRAND.paths.copilot, '#fff'), 0.18);
  if (id === 'windsurf') return box('#0b100f', sv(window.BRAND.paths.windsurf, '#fff'), 0.18);
  return box(bg, `<img src="agents/${file}" alt="" />`, pad);
}
window.OU = { AGENTS, agentById, agentFor, aico };
})();
