/* Open Use — renderer */
const { icon, mark, device } = window.I;
const root = document.getElementById('root');

let S = null; // state from main
const ui = {
  view: 'computer',
  computerId: null,
  collapsed: false,
  modal: null, // { kind: 'new-key', step, name, scopes, created }
  tab: 'claude',
  menu: null,
  editingName: false,
  ownerKey: null,
  serverDraft: null,
  testShot: null,
  ob: 0, // onboarding step
  obOpen: false, // reopened from the dashboard
  waiting: {}, // permission -> true after the user clicked Allow
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (t) => {
  if (!t) return 'never';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return 'now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const clock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });

function toast(msg, ic = 'check') {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `${icon(ic, 14)} ${esc(msg)}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}
async function copy(text, what = 'Copied') {
  await window.ou.copy(text);
  toast(what);
}

const { AGENTS, agentById, agentFor, aico } = window.OU;
const stopKeys = (lg = false) => `<span class="keys${lg ? ' lg' : ''}" title="Command Shift Escape"><kbd>⌘</kbd><kbd>⇧</kbd><kbd>esc</kbd></span>`;
const miniSwitch = (on) => `<span class="mini-sw ${on ? 'on' : ''}"></span>`;

// ---------------- Derived ----------------
const me = () => S && S.device;
const computers = () => {
  if (!S) return [];
  const list = (S.devices || []).slice();
  if (!list.find((d) => d.id === me().id)) list.unshift({ ...me(), online: S.link.status === 'online', use_on: S.enabled });
  return list
    .map((d) => (d.id === me().id ? { ...d, ...me(), self: true, use_on: S.enabled, online: S.link.status === 'online' || d.online } : d))
    .sort((a, b) => (b.self ? 1 : 0) - (a.self ? 1 : 0) || (a.name || '').localeCompare(b.name || ''));
};
const current = () => computers().find((c) => c.id === (ui.computerId || me().id)) || computers()[0];
const mcpUrl = () => (S.server.mcpUrls.find((u) => u.label === 'Tailscale') || S.server.mcpUrls[S.server.mcpUrls.length - 1] || S.server.mcpUrls[0]).url;

const TOOL_META = {
  screenshot: ['camera', (a) => 'looked at the screen'],
  click: ['cursorClick', (a) => `${a.clicks > 1 ? 'double-clicked' : a.button === 'right' ? 'right-clicked' : 'clicked'} at (${Math.round(a.x)}, ${Math.round(a.y)})`],
  move_mouse: ['pointer', (a) => `moved to (${Math.round(a.x)}, ${Math.round(a.y)})`],
  drag: ['drag', () => 'dragged'],
  scroll: ['scroll', (a) => `scrolled ${Number(a.dy ?? 5) >= 0 ? 'down' : 'up'}`],
  type_text: ['type', (a) => `typed “${a.text || ''}”`],
  press_keys: ['keyboard', (a) => `pressed ${a.keys}`],
  open_app: ['app', (a) => `opened ${a.name || a.target}`],
  list_windows: ['windows', () => 'listed windows'],
  browser_open: ['globe', (a) => `opened ${String(a.url || '').replace(/^https?:\/\//, '')}`],
  browser_snapshot: ['eye', () => 'read the page'],
  browser_click: ['cursorClick', (a) => `clicked ${a.ref ? `element ${a.ref}` : a.text ? `“${a.text}”` : 'in the browser'}`],
  browser_type: ['type', (a) => `typed “${a.text || ''}”${a.submit ? ' and submitted' : ''}`],
  browser_press: ['keyboard', (a) => `pressed ${a.key}`],
  browser_scroll: ['scroll', () => 'scrolled the page'],
  browser_screenshot: ['camera', () => 'looked at the browser'],
  browser_tabs: ['tabs', (a) => (a.action && a.action !== 'list' ? `${a.action}ed tab ${a.index}` : 'listed tabs')],
  browser_back: ['back', () => 'went back'],
  user_context: ['user', () => 'read your context'],
};
const toolMeta = (t, a = {}) => {
  const m = TOOL_META[t] || ['bolt', () => t];
  return { ic: m[0], text: m[1](a || {}) };
};

// ---------------- Views ----------------
function sidebar() {
  const comps = computers();
  const onCount = comps.filter((c) => c.use_on).length;
  return `
  <aside class="sidebar">
    <div class="brand">${mark(26)}<span class="name">Open Use</span><span class="ver">beta</span></div>

    <div class="section-label">Computers <button data-act="add-computer" title="Add a computer">${icon('plus', 14)}</button></div>
    ${comps
      .map(
        (c) => `<button class="nav-item ${ui.view === 'computer' && current().id === c.id ? 'active' : ''}" data-act="computer" data-id="${esc(c.id)}">
          <span class="ic">${icon(/mini|studio/i.test(c.model) ? 'mini' : /book/i.test(c.model) ? 'laptop' : 'computer')}</span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</span>
          <span class="dot ${c.use_on ? 'on' : c.online ? 'idle' : 'off'}" title="${c.use_on ? 'Use is on' : c.online ? 'Online, Use off' : 'Offline'}"></span>
        </button>`
      )
      .join('')}

    <div class="section-label">Workspace</div>
    <button class="nav-item ${ui.view === 'agents' ? 'active' : ''}" data-act="view" data-view="agents"><span class="ic">${icon('key')}</span>Agents<span class="count">${S.tokens.length || ''}</span></button>
    <button class="nav-item ${ui.view === 'context' ? 'active' : ''}" data-act="view" data-view="context"><span class="ic">${icon('user')}</span>Context${ui.ctx && ui.ctx.shared ? '<span class="dot on" style="margin-left:auto" title="Shared with agents"></span>' : ''}</button>
    <button class="nav-item ${ui.view === 'activity' ? 'active' : ''}" data-act="view" data-view="activity"><span class="ic">${icon('activity')}</span>Activity<span class="count">${S.activity.length ? Math.min(S.activity.length, 99) : ''}</span></button>
    <button class="nav-item ${ui.view === 'settings' ? 'active' : ''}" data-act="view" data-view="settings"><span class="ic">${icon('settings')}</span>Settings</button>

    <div class="side-foot">
      <div class="status-card ${S.enabled ? 'on' : ''}" data-act="master">
        <div class="row">${miniSwitch(S.enabled)}${S.enabled ? 'Use is on' : 'Use is off'}<span class="muted mono" style="margin-left:auto;font-weight:450;font-size:11px">${onCount}/${comps.length}</span></div>
        <div class="hint">${S.enabled ? `${stopKeys()} <span style="margin-left:2px">to turn off</span>` : 'Flip it on to let agents in.'}</div>
      </div>
    </div>
  </aside>`;
}

function topbar(crumbs, right = '') {
  return `<div class="topbar">
    <button class="icon-btn" data-act="toggle-sidebar" title="Toggle sidebar (⌘B)">${icon('sidebar')}</button>
    <div class="crumbs">${crumbs}</div>
    ${right ? `<div style="margin-left:auto;display:flex;gap:8px">${right}</div>` : ''}
  </div>`;
}

function permissionsCard() {
  const p = S.permissions;
  const row = (ok, ic, t, d, which) => `<div class="row">
      <div class="tile">${icon(ic)}</div>
      <div class="grow"><div class="t">${t}</div><div class="d">${d}</div></div>
      ${ok ? `<span class="ok">${icon('check', 14)} Allowed</span>` : ui.waiting[which] ? `<span class="perm-spin"><span class="spinner"></span>Waiting…</span>` : `<button class="btn sm" data-act="grant" data-which="${which}">Allow…</button>`}
    </div>`;
  return `<div class="card">
    <div class="card-h">macOS permissions <span class="aside">${p.accessibility && p.screenRecording ? 'All set' : 'Needed for desktop control'}</span></div>
    ${row(p.accessibility, 'pointer', 'Accessibility', 'Move the pointer and type', 'accessibility')}
    ${row(p.screenRecording, 'camera', 'Screen Recording', 'Take screenshots for agents', 'screen')}
  </div>`;
}

function capabilitiesCard(c) {
  const self = c.self;
  const caps = self ? S.capabilities : Object.fromEntries((c.capabilities || []).map((k) => [k, true]));
  const row = (key, ic, t, d) => `<div class="row">
      <div class="tile">${icon(ic)}</div>
      <div class="grow"><div class="t">${t}</div><div class="d">${d}</div></div>
      <button class="tog ${caps[key] ? 'on' : ''}" data-act="cap" data-key="${key}" ${self ? '' : 'disabled'}></button>
    </div>`;
  return `<div class="card">
    <div class="card-h">What agents can use</div>
    ${row('desktop', 'computer', 'Desktop', 'Screen, pointer and keyboard')}
    ${row('browser', 'globe', 'Browser', 'A separate Chrome profile')}
    ${self ? `<div class="row"><div class="tile">${icon('pointer')}</div><div class="grow"><div class="t">Agent gets its own cursor</div><div class="d">Your pointer stays where you left it</div></div><button class="tog ${S.ownCursor ? 'on' : ''}" data-act="own-cursor"></button></div>` : ''}
    ${self ? `<div class="row"><div class="tile">${icon('sparkle')}</div><div class="grow"><div class="t">Show when an agent is working</div><div class="d">Glowing edge and live caption</div></div><button class="tog ${S.overlay ? 'on' : ''}" data-act="overlay"></button></div>` : ''}
  </div>`;
}

function liveCard(c) {
  const mine = S.activity.filter((a) => a.computerId === c.id);
  const shot = c.self && S.lastShot;
  const running = mine.find((a) => a.status === 'running');
  const lastAgent = mine[0];
  return `<div class="card live">
    <div class="screen">
      ${shot ? `<img src="${shot.dataUrl}" alt="" />` : ui.testShot && c.self ? `<img src="${ui.testShot}" alt="" />` : `<div class="empty">${c.self ? 'When an agent looks at your screen,<br/>you’ll see what it saw here.' : 'Live view is available on that computer.'}</div>`}
    </div>
    <div class="live-side">
      <div class="eyebrow">${running ? '<span class="dot on" style="margin:0"></span>' : ''}Live</div>
      <div class="big">${running ? `${esc(running.agent)} is working` : lastAgent ? `Last: ${esc(lastAgent.agent)}` : 'No agent yet'}</div>
      <div class="muted" style="font-size:12.5px">${running ? esc(toolMeta(running.tool, running.args).text) : lastAgent ? `${ago(lastAgent.at)} · ${esc(toolMeta(lastAgent.tool, lastAgent.args).text)}` : c.use_on ? 'Waiting for an agent to connect.' : 'Turn Use on, then connect an agent.'}</div>
      <div class="feed">
        ${mine
          .slice(0, 5)
          .map((a) => {
            const m = toolMeta(a.tool, a.args);
            return `<div class="f">${icon(m.ic, 13)}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(a.agent)}</b> ${esc(m.text)}</span><span class="time">${ago(a.at)}</span></div>`;
          })
          .join('')}
      </div>
      <div style="margin-top:auto;display:flex;gap:8px;padding-top:10px">
        ${mine.length ? `<button class="btn sm ghost" data-act="view" data-view="activity">All activity ${icon('chevronRight', 12)}</button>` : c.self ? `<button class="btn sm" data-act="test-shot">${icon('camera', 13)} Test screenshot</button>${quickConnect()}` : ''}
      </div>
    </div>
  </div>`;
}

function durationMenu() {
  const opts = [
    [null, 'Until I turn it off'],
    [15, 'For 15 minutes'],
    [60, 'For 1 hour'],
    [240, 'For 4 hours'],
  ];
  return `<div class="menu" data-stop>${opts.map(([m, l]) => `<button class="mi" data-act="enable-for" data-min="${m ?? ''}">${icon(m ? 'clock' : 'power', 14)} ${l}</button>`).join('')}</div>`;
}

function heroAgents() {
  const keys = S.tokens.slice(0, 5);
  if (!keys.length) return `<button class="btn sm" data-act="quick-invite">${icon('plus', 13)} Connect an agent</button>`;
  return `<button class="btn sm ghost" data-act="view" data-view="agents" style="gap:10px"><span class="stack">${keys.map((t) => aico(agentFor(t.name), 24)).join('')}</span>${S.tokens.length} connected</button>`;
}

// One click: make a one-time invite and put the setup prompt on the clipboard.
function quickConnect(extra = '') {
  const done = ui.quickCopied && Date.now() - ui.quickCopied < 2600;
  return `<button class="btn primary sm quick ${done ? 'done' : ''}" data-act="quick-invite" title="Copies a one-time setup prompt. Paste it into any agent." ${extra}>${done ? `${icon('check', 13)} Copied, paste it into your agent` : ui.inviteBusy ? 'Creating…' : `${icon('plus', 13)} Connect agent`}</button>`;
}

function agentWall(limit, moreAct = 'view') {
  const list = limit ? AGENTS.slice(0, limit) : AGENTS;
  const have = new Set(S.tokens.map((t) => (agentFor(t.name) || [])[0]));
  return `<div class="wall">${list
    .map((a, i) => `<button class="agent" data-act="connect-agent" data-id="${a[0]}" style="animation-delay:${i * 18}ms">${have.has(a[0]) ? '<span class="live-dot"></span>' : ''}${aico(a, 40)}${esc(a[1])}</button>`)
    .join('')}${limit ? `<button class="agent more" data-act="${moreAct === 'view' ? 'view' : 'connect-agent'}" data-view="agents" data-id="" style="animation-delay:${list.length * 18}ms"><span class="plus">${icon('plus', 18)}</span>${AGENTS.length - limit}+ more</button>` : `<button class="agent more" data-act="connect-agent" data-id="" style="animation-delay:${list.length * 18}ms"><span class="plus">${icon('plus', 18)}</span>Any MCP agent</button>`}</div>`;
}

function computerView() {
  const c = current();
  const self = c.self;
  const until = self && S.enabledUntil ? `Turns off ${new Date(S.enabledUntil).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : '';
  const conn = self
    ? S.link.status === 'online'
      ? `<span class="chip"><span class="dot on" style="box-shadow:none"></span>Connected · ${S.server.mode === 'cloud' ? 'openuse.sh' : S.server.mode === 'builtin' ? 'this Mac only' : 'your server'}</span>`
      : `<span class="chip"><span class="dot off"></span>${esc(S.link.error || 'Connecting…')}</span>`
    : `<span class="chip"><span class="dot ${c.online ? 'on' : 'off'}" style="box-shadow:none"></span>${c.online ? 'Online' : `Offline · seen ${ago(c.last_seen)}`}</span>`;

  return `${topbar(`<span>Computers</span>${icon('chevronRight', 12)}<b>${esc(c.name)}</b>`)}
  <div class="page" data-key="computer-${esc(c.id)}">
    ${self ? permBanner() : ''}
    ${self && !S.enabled && S.waitingAgent ? `<div class="banner" style="margin-bottom:16px"><span class="ic">${aico(agentFor(S.waitingAgent.name), 20) || icon('bolt')}</span><div class="grow"><b>${esc(S.waitingAgent.name)} is waiting to use this Mac.</b> Use is off, so it can’t do anything yet.</div><button class="btn primary sm" data-act="master">Turn on</button></div>` : ''}
    <div class="hero ${c.use_on ? 'is-live' : ''}">
      <div class="beam"></div><div class="floor"></div>
      <div class="hero-meta">
        <div class="hero-name">${
          ui.editingName && self
            ? `<input id="name-input" value="${esc(c.name)}" maxlength="40" />`
            : `<span>${esc(c.name)}</span>${self ? `<button class="icon-btn edit" data-act="edit-name" title="Rename">${icon('edit', 14)}</button>` : ''}`
        }</div>
        <div class="hero-sub"><span>${esc(c.model || 'Mac')}${c.self ? ' · This Mac' : ''}</span>${conn}</div>
      </div>
      <div class="hero-right">${self ? `${S.tokens.length ? heroAgents() : ''}${quickConnect()}` : heroAgents()}</div>
      <div class="hero-center">
        ${
          self
            ? `<button class="switch ${S.enabled ? 'on' : ''}" data-act="master" aria-label="Use"><span class="knob"></span></button>`
            : `<button class="switch ${c.use_on ? 'on' : ''}" ${c.use_on ? `data-act="remote-off" data-id="${esc(c.id)}"` : 'disabled'} aria-label="Use"><span class="knob"></span></button>`
        }
        <div class="state-big">${c.use_on ? 'On' : 'Off'}</div>
        <div class="state-sub">${c.use_on ? (self ? 'Any agent with a key can use this Mac.' : 'Agents can use that computer. Click to turn it off.') : self ? 'Flip it on and every agent you’ve connected can use this Mac.' : 'Turn it on from that computer.'}</div>
      </div>
      <div class="hero-foot">${
        self
          ? S.enabled
            ? `<span class="until">${until || 'On until you turn it off'}</span><span class="until">·</span><span class="until">${stopKeys()} turns it off</span>`
            : `<div class="dd"><button class="dd-btn" data-act="menu" data-menu="duration" data-stop>${icon('clock', 13)} Turn on for…${icon('chevron', 12)}</button>${ui.menu === 'duration' ? durationMenu() : ''}</div>`
          : ''
      }</div>
    </div>

    ${self && S.server.relayError ? `<div class="banner err" style="margin-top:16px"><span class="ic">${icon('alert')}</span><div><b>Built-in server didn’t start.</b> ${esc(S.server.relayError)} Change the port or use your own server in Settings.</div></div>` : ''}

    <h2>Live view</h2>
    ${liveCard(c)}

    ${self ? `<h2>Connect any agent <span class="aside">${esc(mcpUrl())}</span></h2>${agentWall(11)}` : ''}

    ${self && ui.ctx && ui.ctx.available ? `<h2>Context</h2>${contextCard()}` : ''}

    <h2>Control</h2>
    <div class="grid2">
      ${capabilitiesCard(c)}
      ${self ? permissionsCard() : `<div class="card"><div class="card-h">About</div><div class="row"><div class="tile">${icon('computer')}</div><div class="grow"><div class="t">${esc(c.os || 'macOS')}</div><div class="d">${(c.displays || []).map((d) => `${d.width}×${d.height}`).join(', ') || 'Display info appears when online'}</div></div></div><div class="row"><div class="tile">${icon('trash')}</div><div class="grow"><div class="t">Forget this computer</div><div class="d">It re-registers when its app connects again</div></div><button class="btn sm" data-act="forget" data-id="${esc(c.id)}" ${c.online ? 'disabled title="Computer is online"' : ''}>Forget</button></div></div>`}
    </div>
  </div>`;
}

function snippet(key) {
  const url = mcpUrl();
  const k = key || 'YOUR_AGENT_KEY';
  const hl = (s) => esc(s);
  const tabs = [
    ['claude', 'terminal', 'Claude Code'],
    ['cursor', 'app', 'Cursor / JSON'],
    ['any', 'link', 'Any MCP client'],
    ['curl', 'bolt', 'Test'],
  ];
  let body = '';
  let raw = '';
  let foot = '';
  if (ui.tab === 'claude') {
    raw = `claude mcp add --transport http open-use ${url} \\\n  --header "Authorization: Bearer ${k}"`;
    body = `<span class="k">claude</span> mcp add --transport http open-use <span class="s">${hl(url)}</span> \\\n  --header <span class="s">"Authorization: Bearer ${hl(k)}"</span>`;
    foot = 'Run in a terminal, then ask Claude to “take a screenshot of my Mac”.';
  } else if (ui.tab === 'cursor') {
    raw = JSON.stringify({ mcpServers: { 'open-use': { url, headers: { Authorization: `Bearer ${k}` } } } }, null, 2);
    body = hl(raw).replace(/(&quot;[^&]*?&quot;)(:)/g, '<span class="k">$1</span>$2');
    foot = 'Add to ~/.cursor/mcp.json (or your client’s MCP config).';
  } else if (ui.tab === 'any') {
    raw = `URL:     ${url}\nHeader:  Authorization: Bearer ${k}\nTransport: Streamable HTTP`;
    body = hl(raw);
    foot = 'Works with any client that speaks MCP over HTTP.';
  } else {
    raw = `curl -s ${url} \\\n  -H "Authorization: Bearer ${k}" -H "Content-Type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_computers"}}'`;
    body = hl(raw);
    foot = 'Lists the computers this key can reach.';
  }
  return `<div class="card" style="margin-top:4px">
    <div class="tabs">${tabs.map(([id, ic, l]) => `<button class="tab ${ui.tab === id ? 'active' : ''}" data-act="tab" data-tab="${id}">${icon(ic, 13)}${l}</button>`).join('')}</div>
    <div style="position:relative"><pre class="code">${body}</pre><button class="btn sm copy" data-act="copy" data-text="${esc(raw)}">${icon('copy', 13)} Copy</button></div>
    <div class="code-foot">${foot}</div>
  </div>`;
}

function agentsView() {
  const tokens = S.tokens.slice().sort((a, b) => b.createdAt - a.createdAt);
  return `${topbar('<b>Agents</b>')}
  <div class="page" data-key="agents">
    <div style="display:flex;align-items:flex-end;gap:16px">
      <div style="flex:1"><h1>Every agent can now <em>use</em> your computer.</h1><p class="lede" style="margin-bottom:0">Click Connect agent, paste the prompt into any agent, and it sets itself up. Works wherever the agent runs: cloud, terminal, IDE, phone.</p></div>
      <div style="display:flex;gap:8px"><button class="btn ghost" data-act="new-key" title="Make a key and paste it in yourself">${icon('key', 14)} Manual key</button>${quickConnect()}</div>
    </div>
    <div style="margin-top:22px">${inviteCard()}</div>

    <h2>Connect <span class="aside">${AGENTS.length} agents and anything that speaks MCP</span></h2>
    ${agentWall()}

    <h2>Keys <span class="aside">${tokens.length} active</span></h2>
    <div class="card">
      ${
        tokens.length
          ? tokens
              .map(
                (t) => `<div class="key-row">
          <div class="n">${aico(agentFor(t.name), 32)}<div><div>${esc(t.name)}${t.via === 'invite' ? ' <span class="opt">self-named</span>' : ''}</div><code>${esc(t.prefix)}••••••••</code></div></div>
          <div style="display:flex;gap:5px">${t.scopes.map((s) => `<span class="scope">${icon(s === 'desktop' ? 'computer' : 'globe', 11)} ${s === 'desktop' ? 'Desktop' : 'Browser'}</span>`).join('')}</div>
          <div class="when">${t.lastUsedAt ? `Used ${ago(t.lastUsedAt)}` : 'Not used yet'}<div style="color:var(--faint)">${t.calls || 0} actions</div></div>
          <button class="btn sm ghost" data-act="revoke" data-id="${esc(t.id)}" data-name="${esc(t.name)}">Revoke</button>
        </div>`
              )
              .join('')
          : `<div class="empty-state"><div class="art">${icon('key', 22)}</div><div class="t">No agents yet</div><div>Click Connect agent and paste the prompt into Claude Code, Cursor, or any MCP agent. It sets itself up.</div><div style="margin-top:14px">${quickConnect()}</div></div>`
      }
    </div>

    <h2>Setup <span class="aside">${esc(mcpUrl())}</span></h2>
    ${snippet()}
  </div>`;
}

function activityView() {
  const list = S.activity;
  return `${topbar('<b>Activity</b>')}
  <div class="page" data-key="activity">
    <h1>Activity</h1>
    <p class="lede">Every action an agent takes, on every computer.</p>
    <div class="card">
      ${
        list.length
          ? list
              .map((a) => {
                const m = toolMeta(a.tool, a.args);
                return `<div class="act">
            <div class="tile ${a.status === 'error' ? 'err' : a.status === 'running' ? 'run' : ''}">${a.status === 'running' ? `<span class="spin" style="display:grid">${icon('sparkle', 15)}</span>` : icon(m.ic, 15)}</div>
            <div style="min-width:0"><div class="what" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(a.agent)}</b> ${esc(m.text)}</div>
              <div class="meta">${esc(a.computer)} · ${clock(a.at)}${a.ms !== undefined ? ` · ${a.ms < 1000 ? a.ms + ' ms' : (a.ms / 1000).toFixed(1) + ' s'}` : ''}${a.error ? ` · <span class="err">${esc(a.error)}</span>` : ''}</div></div>
            <div class="right">${a.thumb ? `<img src="${a.thumb}" alt="" />` : ''}</div>
          </div>`;
              })
              .join('')
          : `<div class="empty-state"><div class="art">${icon('activity', 22)}</div><div class="t">Nothing yet</div><div>When an agent uses one of your computers, each step shows up here.</div></div>`
      }
    </div>
  </div>`;
}

function settingsView() {
  const s = S.server;
  const d = ui.serverDraft || { mode: s.mode, url: s.url || '', ownerKey: '' };
  return `${topbar('<b>Settings</b>')}
  <div class="page" data-key="settings">
    <h1>Settings</h1>
    <p class="lede">Where agents connect, and how your computers find each other.</p>

    ${s.error && s.mode === 'remote' ? `<div class="banner err"><span class="ic">${icon('alert')}</span><div><b>Can’t reach your server.</b> ${esc(s.error)}</div></div>` : ''}

    <h2>Server</h2>
    <div class="card">
      <div class="row">
        <div class="grow"><div class="t">Where agents connect</div><div class="d">${d.mode === 'cloud' ? 'Open Use Cloud — reachable from anywhere.' : d.mode === 'builtin' ? 'This Mac is the server. Local agents only.' : 'A relay you host yourself.'}</div></div>
        <div class="seg"><button class="${d.mode === 'cloud' ? 'active' : ''}" data-act="mode" data-mode="cloud">${icon('cloud', 13)} Cloud</button><button class="${d.mode === 'builtin' ? 'active' : ''}" data-act="mode" data-mode="builtin">${icon('computer', 13)} This Mac</button><button class="${d.mode === 'remote' ? 'active' : ''}" data-act="mode" data-mode="remote">${icon('server', 13)} Self-hosted</button></div>
      </div>
      ${
        d.mode === 'remote'
          ? `<div class="field"><label>Server URL</label><input class="input" id="srv-url" placeholder="https://use.example.com" value="${esc(d.url)}" /></div>
             <div class="field"><label>Owner key</label><input class="input mono" id="srv-key" type="password" placeholder="${s.hasRemoteKey && s.mode === 'remote' ? 'Saved — paste to replace' : 'ouk_…  (printed when your server first starts)'}" /></div>
             <div class="row" style="justify-content:flex-end"><span class="muted" style="font-size:12.5px;margin-right:auto">Run it with <code class="mono">docker run -p 7171:7171 -v ou:/data open-use-relay</code></span><button class="btn primary" data-act="save-server">Connect</button></div>`
          : d.mode === 'cloud'
          ? `<div class="row"><div class="tile">${icon('shield')}</div><div class="grow"><div class="t">Private account</div><div class="d">Created automatically for your computers. Your owner key never leaves your devices.</div></div><span class="ok">${S.link.status === 'online' ? icon('check', 14) + ' Connected' : esc(S.link.error || 'Connecting…')}</span></div>
             <div class="row"><div class="tile">${icon('link')}</div><div class="grow"><div class="t">Join another account</div><div class="d">Paste the owner key from your other computer to share one list of computers and agents.</div></div><button class="btn sm" data-act="join-toggle">${ui.joining ? 'Cancel' : 'Join…'}</button></div>
             ${ui.joining ? `<div class="join"><input class="input mono" id="join-key" type="password" placeholder="ouk_…" /><button class="btn primary" data-act="join">Join</button></div>` : ''}`
          : `<div class="row"><div class="tile">${icon('link')}</div><div class="grow"><div class="t">Let agents on other devices connect</div><div class="d">Listen on your network and Tailscale, not just this Mac</div></div><button class="tog ${s.shareOnNetwork ? 'on' : ''}" data-act="share"></button></div>`
      }
    </div>

    <h2>MCP endpoint</h2>
    <div class="card">
      ${s.mcpUrls.map((u) => `<div class="url"><span class="label">${esc(u.label)}</span><code>${esc(u.url)}</code><button class="btn sm ghost" data-act="copy" data-text="${esc(u.url)}">${icon('copy', 13)}</button></div>`).join('')}
    </div>

    <h2>Add another computer</h2>
    <div class="card">
      <div class="row"><div class="tile">${icon('plus')}</div><div class="grow"><div class="t">Install Open Use on the other computer</div><div class="d">${s.mode === 'cloud' ? 'On that computer: Settings → Server → Cloud → Join…, and paste this owner key.' : 'On that computer: Settings → Server → Self-hosted, then paste this URL and key.'}</div></div></div>
      <div class="url"><span class="label">Server URL</span><code>${esc(s.mode === 'cloud' ? s.cloudUrl : s.mode === 'remote' ? s.url : (s.mcpUrls.find((u) => u.label === 'Tailscale') || s.mcpUrls[s.mcpUrls.length - 1]).url.replace(/\/mcp$/, ''))}</code><button class="btn sm ghost" data-act="copy-server-url">${icon('copy', 13)}</button></div>
      <div class="url"><span class="label">Owner key</span><code>${ui.ownerKey ? esc(ui.ownerKey) : '••••••••••••••••••••••••'}</code><button class="btn sm ghost" data-act="reveal-key">${ui.ownerKey ? 'Hide' : 'Reveal'}</button><button class="btn sm ghost" data-act="copy-owner-key">${icon('copy', 13)}</button></div>
      ${s.mode === 'builtin' && !s.shareOnNetwork ? `<div class="note" style="padding-bottom:12px">${icon('alert', 13)} Turn on “Let agents on other devices connect” first.</div>` : ''}
    </div>

    <h2>Updates</h2>
    <div class="card">
      ${(() => { const u = S.update || {}; const d = u.status === 'ready' ? `Version ${esc(u.version)} is downloaded.` : u.status === 'downloading' ? `Downloading ${esc(u.version || 'update')}${u.progress ? ` · ${u.progress}%` : ''}…` : u.status === 'checking' ? 'Checking…' : u.status === 'error' ? `Couldn’t check: ${esc(u.error || 'unknown error')}` : u.status === 'none' ? 'You’re up to date. Updates install by themselves.' : 'Updates download by themselves and install when you quit.';
        const b = u.status === 'ready' ? '<button class="btn primary" data-act="install-update">Restart to update</button>' : `<button class="btn" data-act="check-updates" ${u.status === 'checking' || u.status === 'downloading' ? 'disabled' : ''}>Check for updates</button>`;
        return `<div class="row"><div class="tile">${icon('download')}</div><div class="grow"><div class="t">Open Use ${esc(S.version || '')}</div><div class="d">${d}</div></div>${b}</div>`; })()}
    </div>

    <h2>Safety</h2>
    <div class="card">
      <div class="row"><div class="tile">${icon('power')}</div><div class="grow"><div class="t">Stop instantly</div><div class="d">Turns Use off from anywhere, even mid-action</div></div>${stopKeys(true)}</div>
      <div class="row"><div class="tile">${icon('shield')}</div><div class="grow"><div class="t">Off by default</div><div class="d">Use starts off after install. Agent keys are stored hashed; revoke any time.</div></div></div>
      <div class="row"><div class="tile">${icon('eye')}</div><div class="grow"><div class="t">The overlay stays out of screenshots</div><div class="d">Agents never see the glowing edge or caption</div></div></div>
    </div>
  </div>`;
}

function newKeyModal() {
  const m = ui.modal;
  if (m.step === 'done') {
    return `<div class="scrim" data-act="close-modal"><div class="modal" data-stop>
      <div class="modal-h">${aico(agentFor(m.name), 44)}<div><div class="t">${esc(m.name)} is ready</div><div class="d">Copy the key now. You won’t see it again.</div></div></div>
      <div class="modal-b">
        <div class="secret">${icon('key', 16)}<code>${esc(m.secret)}</code><button class="btn sm" data-act="copy" data-text="${esc(m.secret)}">${icon('copy', 13)} Copy</button></div>
        <div style="padding:10px 10px 0">${snippet(m.secret)}</div>
      </div>
      <div class="modal-f"><button class="btn primary" data-act="close-modal-btn">Done</button></div>
    </div></div>`;
  }
  const pick = (key, ic, t, d) => `<button class="pick ${m.scopes.includes(key) ? 'on' : ''}" data-act="scope" data-key="${key}">
      <div class="tile" style="width:30px;height:30px;border-radius:8px;display:grid;place-items:center;background:var(--hover)">${icon(ic, 15)}</div>
      <div><div class="t">${t}</div><div class="d">${d}</div></div><span class="box">${m.scopes.includes(key) ? icon('check', 11) : ''}</span></button>`;
  return `<div class="scrim" data-act="close-modal"><div class="modal" data-stop>
    <div class="modal-h">${aico(agentFor(m.name), 44)}<div><div class="t">${m.name ? `Connect ${esc(m.name)}` : 'New agent key'}</div><div class="d">Name it after the agent so you’ll recognize it in Activity.</div></div></div>
    <div class="modal-b">
      <div class="field"><label>Name</label><input class="input" id="key-name" placeholder="Claude Code" value="${esc(m.name)}" autofocus /></div>
      <div class="field" style="padding-bottom:4px"><label>Can use</label></div>
      <div class="pickers">${pick('desktop', 'computer', 'Desktop', 'Screen, pointer, keyboard')}${pick('browser', 'globe', 'Browser', 'Separate Chrome profile')}</div>
      <div class="note" style="padding-top:12px">${icon('shield', 13)} Only works while Use is on. Revoke any time.</div>
    </div>
    <div class="modal-f"><button class="btn ghost" data-act="close-modal-btn">Cancel</button><button class="btn primary" data-act="create-key" ${m.scopes.length ? '' : 'disabled'}>${m.busy ? 'Creating…' : 'Create key'}</button></div>
  </div></div>`;
}

// ---------------- Context (Configure) ----------------
// What agents can learn about the owner. The server reads it from Configure; nothing is kept here.
async function loadContext() {
  clearTimeout(ui.ctxTimer);
  try { ui.ctx = await window.ou.context(); ui.ctxErr = null; } catch (err) { ui.ctxErr = String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
  render.force = ui.view === 'context';
  render();
  // Keep asking while an import is in flight or its summary is being written, only on this page.
  const c = ui.ctx;
  if (ui.view === 'context' && c && (c.pending || c.summaryPending)) ui.ctxTimer = setTimeout(loadContext, 2500);
}

function contextCard() {
  const c = ui.ctx;
  if (!c) return '';
  const label = !c.available ? 'Not available' : c.imported ? (c.shared ? 'Shared with agents' : 'Not shared') : c.pending ? 'Import in progress' : 'Not set up';
  return `<div class="card"><div class="row"><div class="tile">${icon('user')}</div><div class="grow"><div class="t">Your context</div><div class="d">${c.imported ? esc(label) : 'Agents work better when they know you. Import it once from ChatGPT or Claude.'}</div></div><button class="btn sm ${c.imported ? 'ghost' : 'primary'}" data-act="view" data-view="context">${c.imported ? 'Open' : 'Set up'}</button></div></div>`;
}

function contextView() {
  const c = ui.ctx;
  const head = `<h1>Agents that already <em>know</em> you.</h1><p class="lede">Every agent you connect starts from zero: it doesn’t know your apps, the people you work with, or how you like things done. Bring what ChatGPT and Claude already know about you, once, and every agent using your computers can look it up.</p>`;
  const banner = (t, d) => `<div class="banner err" style="margin-bottom:16px"><span class="ic">${icon('alert')}</span><div><b>${t}</b> ${esc(d)}</div></div>`;
  let body = '';
  if (!c) {
    body = ui.ctxErr ? banner('Couldn’t load your context.', ui.ctxErr) : `<div class="card"><div class="row"><span class="spinner"></span><div class="grow muted">Loading…</div></div></div>`;
  } else if (!c.available) {
    body = `<div class="card"><div class="row"><div class="tile">${icon('cloud')}</div><div class="grow"><div class="t">Context works with Open Use Cloud</div><div class="d">${c.cloudOnly ? 'This app is set to use ' + (S.server.mode === 'builtin' ? 'This Mac' : 'your own server') + '. Switch to Cloud in Settings to use it.' : esc(c.error || 'It isn’t set up on this server.')}</div></div>${c.cloudOnly ? `<button class="btn sm" data-act="view" data-view="settings">Settings</button>` : ''}</div></div>`;
  } else {
    if (ui.ctxErr) body += banner('Couldn’t refresh.', ui.ctxErr);
    if (c.error) body += banner('Configure didn’t answer.', c.error);
    if (c.failure) body += banner(c.failure.status === 'expired' ? 'That import link expired.' : 'That import didn’t finish.', c.failure.code ? `(${c.failure.code}) Try again.` : 'Try again.');
    const importBtn = (primary, text) => `<button class="btn ${primary ? 'primary' : 'ghost'}" data-act="ctx-import" ${ui.ctxBusy ? 'disabled' : ''}>${ui.ctxBusy ? 'Opening…' : text}</button>`;
    if (c.pending) {
      body += `<div class="card"><div class="row"><span class="spinner"></span><div class="grow"><div class="t">Finish in your browser</div><div class="d">Ask ChatGPT or Claude for your memories, paste the answer on Configure’s page, and come back. This page updates by itself.</div></div><button class="btn sm ghost" data-act="ctx-import" ${ui.ctxBusy ? 'disabled' : ''}>Open a new link</button></div></div>`;
    }
    if (!c.imported && !c.pending) {
      const step = (n, t, d) => `<div class="row"><div class="tile mono">${n}</div><div class="grow"><div class="t">${t}</div><div class="d">${d}</div></div></div>`;
      body += `<div class="card">${step(1, 'Ask your assistant', 'Configure’s page opens ChatGPT or Claude with the request already written.')}${step(2, 'Paste the answer', 'Copy what it gives you back into the page. About thirty seconds, no account.')}${step(3, 'Every agent knows you', 'Agents call user_context before tasks where the right choice depends on you.')}<div class="row" style="justify-content:flex-end">${importBtn(true, 'Import from ChatGPT or Claude')}</div></div>`;
    }
    if (c.imported) {
      const imports = (c.imports || []).map((i) => `<span class="scope">${esc(i.name)}${i.memories ? ` · ${i.memories} ${i.memories === 1 ? 'memory' : 'memories'}` : ''}</span>`).join('');
      const summary = c.summaryPending
        ? `<div class="row"><span class="spinner"></span><div class="grow muted">Writing your summary. It takes about a minute.</div></div>`
        : c.summary
        ? `<div class="ctx-summary">${esc(c.summary)}${c.summaryTruncated ? '…' : ''}</div>`
        : `<div class="row"><div class="grow muted">Nothing in it yet. Import from another assistant to add to it.</div></div>`;
      const prefs = (c.preferences || []).length ? `<div class="card-h" style="border-top:1px solid var(--line)">How you like assistants to work</div><ul class="ctx-prefs">${c.preferences.map((p) => `<li>${esc(p)}</li>`).join('')}${c.preferencesOmitted ? `<li class="muted">${c.preferencesOmitted} more</li>` : ''}</ul>` : '';
      body += `<div class="card">
        <div class="card-h">What agents see <span class="aside" style="display:flex;align-items:center;gap:10px">${c.shared ? 'Shared' : 'Not shared'}<button class="tog ${c.shared ? 'on' : ''}" data-act="ctx-share" aria-label="Share with agents"></button></span></div>
        ${summary}${prefs}
        <div class="row" style="border-top:1px solid var(--line)"><div class="grow" style="display:flex;gap:6px;flex-wrap:wrap">${imports}</div>${c.pending ? '' : importBtn(false, 'Import more')}</div>
      </div>`;
    }
    body += `<h2>How it stays yours</h2><div class="card">
      <div class="row"><div class="tile">${icon('power')}</div><div class="grow"><div class="t">Only while Use is on</div><div class="d">Same switch as everything else. ${stopKeys()} cuts it off too.</div></div></div>
      <div class="row"><div class="tile">${icon('activity')}</div><div class="grow"><div class="t">Every read shows in Activity</div><div class="d">You see which agent looked, and when.</div></div></div>
      <div class="row"><div class="tile">${icon('shield')}</div><div class="grow"><div class="t">Open Use doesn’t keep it</div><div class="d">It stays with Configure. Open Use fetches it when an agent asks, and only while sharing is on.</div></div></div>
    </div>`;
  }
  return `${topbar('<b>Context</b>')}<div class="page" data-key="context">${head}${body}</div>`;
}

// ---------------- Onboarding ----------------
// [which, state key, icon, title, why, required]
const PERMS = [
  ['accessibility', 'accessibility', 'pointer', 'Accessibility', 'So agents can click and type.', true],
  ['screen', 'screenRecording', 'camera', 'Screen Recording', 'So agents can see the screen.', true],
  ['automation', 'automation', 'app', 'Control apps', 'So agents can drive apps like Finder, Safari and Mail.', false],
  ['appManagement', 'appManagement', 'download', 'App Management', 'So agents can install and update apps for you.', false],
];
const permsOk = () => S.permissions.accessibility && S.permissions.screenRecording;

function permStep() {
  const done = PERMS.filter((p) => S.permissions[p[1]]).length;
  const reqDone = permsOk();
  const rows = PERMS.map(([which, key, ic, t, d, required], i) => {
    const ok = S.permissions[key];
    const wait = !ok && ui.waiting[which];
    const waitText = which === 'automation' ? 'Click OK on the macOS prompt, or turn on System Events under Open Use.' : which === 'appManagement' ? 'Drag Open Use into the list (or flip its switch), then tell us here.' : 'Drag the <b>Open Use icon</b> from the glowing tile next to System Settings into the list, then make sure its switch is on. This updates by itself.';
    return `<div class="perm ${ok ? 'ok' : wait ? 'wait' : ''}" data-key="perm-${which}">
      <div class="perm-n">${ok ? `<span class="perm-check">${icon('check', 18)}</span>` : i + 1}</div>
      <div class="grow">
        <div class="t">${t}${required ? '' : ' <span class="opt">Optional</span>'}</div>
        <div class="d">${ok ? 'Allowed' : wait ? waitText : d}</div>
        ${wait && which === 'screen' ? `<div class="perm-help">Turned it on and still waiting? <button class="link" data-act="restart">Reopen Open Use</button></div>` : ''}
      </div>
      ${ok ? `<span class="perm-done">${icon('check', 14)} Done</span>` : wait && which === 'appManagement' ? `<button class="btn sm ghost" data-act="grant" data-which="${which}">Open again</button><button class="btn sm primary" data-act="appmgmt-done">I turned it on</button>` : wait ? `<span class="perm-spin"><span class="spinner"></span>Waiting…</span><button class="btn sm ghost" data-act="grant" data-which="${which}">Open again</button>` : `<button class="btn ${required ? 'primary' : ''}" data-act="grant" data-which="${which}">Allow</button>`}
    </div>`;
  }).join('');
  return `<div class="ob-step" data-key="ob-1">
    <h1>Let Open Use control this Mac</h1>
    <p class="lede">Click Allow on each. System Settings opens with a glowing Open Use tile beside it: <b>drag the icon from that tile into the list</b>, then turn its switch on.</p>
    <div class="perms">${rows}</div>
    <div class="ob-hint">${done === PERMS.length ? `<span class="ok">${icon('check', 14)} All set</span>` : `<span class="mock-row">${mark(18)}<span>Open Use</span><span class="mini-sw on"></span></span><span>This is what you’re looking for in System Settings.</span>`}</div>
    <div class="ob-foot">
      <span class="muted mono" style="font-size:12px">${done} of ${PERMS.length} allowed</span>
      ${reqDone ? `<button class="btn primary lg" data-act="ob-next">Continue ${icon('chevronRight', 14)}</button>` : `<button class="btn ghost" data-act="ob-next">Skip for now</button>`}
    </div>
  </div>`;
}

function onboarding() {
  const step = ui.ob;
  const dots = `<div class="ob-dots">${[0, 1, 2].map((i) => `<span class="${i === step ? 'on' : i < step ? 'past' : ''}"></span>`).join('')}</div>`;
  let body = '';
  if (step === 0) {
    body = `<div class="ob-step center" data-key="ob-0">
      <div class="ob-mark">${mark(84)}</div>
      <h1 class="big">Any agent can now<br/><em>use</em> your Mac.</h1>
      <p class="lede">Claude, Codex, Cursor, Devin or anything else. From the cloud, your terminal or your phone.</p>
      <div class="ob-icons">${AGENTS.slice(0, 12).map((a, i) => `<span style="animation-delay:${200 + i * 40}ms">${aico(a, 38)}</span>`).join('')}</div>
      <button class="btn primary lg" data-act="ob-next">Get started ${icon('chevronRight', 14)}</button>
    </div>`;
  } else if (step === 1) {
    body = permStep();
  } else {
    const keys = S.tokens;
    body = `<div class="ob-step" data-key="ob-2">
      <h1>Connect your first agent</h1>
      <p class="lede">Paste one prompt into any agent. It sets itself up, names itself, and shows up here.</p>
      ${inviteCard()}
      <h2 style="margin-top:28px">Or pick one and set it up yourself</h2>
      ${keys.length ? `<div class="ob-connected">${keys.slice(0, 4).map((t) => `<span class="pill">${aico(agentFor(t.name), 20)}${esc(t.name)} ${icon('check', 12)}</span>`).join('')}</div>` : ''}
      ${agentWall(14, 'connect')}
      <div class="ob-foot">
        <button class="btn ghost" data-act="ob-back">Back</button>
        <button class="btn ${keys.length ? 'primary lg' : 'ghost'}" data-act="ob-finish">${keys.length ? `Turn on and finish ${icon('chevronRight', 14)}` : 'Skip for now'}</button>
      </div>
    </div>`;
  }
  return `<div class="ob"><div class="ob-drag"></div><div class="ob-glow"></div>${ui.obOpen ? `<button class="icon-btn ob-x" data-act="ob-close" title="Close">${icon('x', 16)}</button>` : ''}${dots}${body}</div>`;
}

function invitePrompt(inv) {
  const origin = inv.url.replace(/\/claim\/.*$/, '');
  return `Connect yourself to my computer with Open Use, so you can see my screen and use my apps and browser.

1. Pick a short name for yourself (like "Claude Code" or "Devin").
2. Claim your key. This link works once and expires in 1 hour:
   curl -s -X POST ${inv.url} -H "Content-Type: application/json" -d '{"name":"YOUR NAME"}'
3. The response has "key". It is shown only once: save it right away as a secret (OPEN_USE_KEY).
4. Add the MCP server ${origin}/mcp with the header "Authorization: Bearer <key>". The response includes the exact Claude Code command and JSON config.
5. Check it works: call list_computers, then screenshot.

Full guide (reading it doesn't use up the link): ${inv.url}
Terminal shortcut: curl -fsSL ${origin}/setup.sh | sh -s -- ${inv.code} "YOUR NAME"`;
}

function inviteCard() {
  const inv = ui.invite;
  if (S.server.mode !== 'cloud') return `<div class="card invite"><div class="row"><div class="tile">${icon('link')}</div><div class="grow"><div class="t">Invites need Open Use Cloud</div><div class="d">Switch to Cloud in Settings, or set an agent up with a key below.</div></div></div></div>`;
  if (!inv) {
    return `<div class="card invite" data-key="invite-empty"><div class="invite-cta">
      <div class="stack">${['claude', 'codex', 'devin', 'cursor', 'chatgpt'].map((id) => aico(agentById(id), 30)).join('')}</div>
      <div class="grow"><div class="t">Invite an agent</div><div class="d">Get a one-time link and a prompt. The agent claims its own key, so you never copy secrets around.</div></div>
      <button class="btn primary" data-act="invite">${ui.inviteBusy ? 'Creating…' : `${icon('sparkle', 14)} Create invite`}</button>
    </div></div>`;
  }
  const claimed = S.tokens.find((t) => t.via === 'invite' && t.createdAt >= inv.createdAt);
  return `<div class="card invite" data-key="invite-${esc(inv.id)}">
    <div class="invite-h">${claimed ? `<span class="ok">${icon('check', 14)} ${esc(claimed.name)} connected</span>` : `<span class="perm-spin"><span class="spinner"></span>Waiting for an agent to claim it</span>`}<span class="muted mono" style="margin-left:auto;font-size:11.5px">one use · expires ${new Date(inv.expiresAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span></div>
    <pre class="code prompt">${esc(invitePrompt(inv))}</pre>
    <div class="invite-f"><button class="btn primary" data-act="copy-invite">${icon('copy', 13)} Copy prompt</button><button class="btn ghost" data-act="copy" data-text="${esc(inv.url)}">${icon('link', 13)} Copy link only</button><button class="btn ghost" data-act="invite" style="margin-left:auto">New invite</button></div>
  </div>`;
}

function permBanner() {
  if (permsOk()) return '';
  const missing = PERMS.filter((p) => !S.permissions[p[1]]).map((p) => p[3]).join(' and ');
  return `<div class="banner warn" data-key="perm-banner"><span class="ic">${icon('alert')}</span><div class="grow"><b>Agents can’t use this Mac yet.</b> Allow ${missing} first.</div><button class="btn sm primary" data-act="ob-perms">Allow…</button></div>`;
}

// ---------------- Render ----------------
// Patch the live DOM instead of replacing it, so hover, scroll, focus and
// animations survive state updates. Nodes with a different data-key are swapped.
function morph(from, to) {
  const a = from.childNodes, b = to.childNodes;
  let i = 0;
  for (; i < b.length; i++) {
    const n = b[i], o = a[i];
    if (!o) { from.appendChild(n.cloneNode(true)); continue; }
    if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName || (n.nodeType === 1 && o.getAttribute('data-key') !== n.getAttribute('data-key'))) {
      from.replaceChild(n.cloneNode(true), o);
      continue;
    }
    if (n.nodeType === 3 || n.nodeType === 8) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; continue; }
    for (const at of [...o.attributes]) if (!n.hasAttribute(at.name)) o.removeAttribute(at.name);
    for (const at of [...n.attributes]) if (o.getAttribute(at.name) !== at.value) o.setAttribute(at.name, at.value);
    if (o.tagName === 'INPUT' && o !== document.activeElement && o.value !== (n.getAttribute('value') || '')) o.value = n.getAttribute('value') || '';
    morph(o, n);
  }
  while (a.length > b.length) from.removeChild(from.lastChild);
}

function render() {
  if (!S) return;
  const active = document.activeElement;
  if (active && active.tagName === 'INPUT' && root.contains(active) && !render.force) {
    render.pending = true;
    return;
  }
  render.force = false;
  let html;
  if (!S.onboarded || ui.obOpen) {
    html = `${onboarding()}${ui.modal ? newKeyModal() : ''}`;
  } else {
    const view = ui.view === 'agents' ? agentsView() : ui.view === 'activity' ? activityView() : ui.view === 'settings' ? settingsView() : ui.view === 'context' ? contextView() : computerView();
    html = `<div class="app ${ui.collapsed ? 'collapsed' : ''}">${sidebar()}<main class="main">${view}</main></div>${ui.modal ? newKeyModal() : ''}`;
  }
  const next = document.createElement('div');
  next.innerHTML = html;
  morph(root, next);
  const main = root.querySelector('.main');
  if (main && !render.keepScroll) main.scrollTop = 0;
  render.keepScroll = true;
  const ni = document.getElementById('name-input');
  if (ni) { ni.focus(); ni.select(); }
  const kn = document.getElementById('key-name');
  if (kn && ui.modal && ui.modal.step !== 'done' && !ui.modal.focused) { kn.focus(); ui.modal.focused = true; }
}
document.addEventListener('focusout', () => setTimeout(() => { if (render.pending) { render.pending = false; render(); } }, 0));

function go(view, id) {
  ui.view = view;
  if (id) ui.computerId = id;
  ui.menu = null;
  render.keepScroll = false;
  render.force = true;
  render();
  if (view === 'context') loadContext();
}
window.__go = (v) => {
  if (v === 'new-key') return openNewKey();
  if (v === 'close-modal') { ui.modal = null; render.force = true; return render(); }
  if (/^ob\d$/.test(v)) { ui.obOpen = true; ui.ob = Number(v[2]); render.force = true; return render(); }
  if (v === 'invite-demo') { window.__freeze = true; ui.obOpen = true; ui.ob = 2; ui.invite = { id: 'inv_demo', code: 'oui_demoAccount1_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', url: 'https://openuse.sh/claim/oui_demoAccount1_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', expiresAt: Date.now() + 3600e3, createdAt: Date.now() }; render.force = true; return render(); }
  if (v === 'wait') { window.__freeze = true; ui.waiting = { accessibility: true, screen: true }; S.permissions = { accessibility: true, screenRecording: false }; ui.waiting.accessibility = false; render.force = true; return render(); }
  if (v === 'enable') return window.ou.setEnabled(true);
  if (v === 'disable') return window.ou.setEnabled(false);
  go(v);
};

function openNewKey(name = '') {
  const a = agentFor(name);
  if (a) ui.tab = a[5];
  ui.modal = { kind: 'new-key', step: 'form', name, scopes: ['desktop', 'browser'] };
  render.force = true;
  render();
}

// ---------------- Events ----------------
root.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) {
    if (ui.menu && !e.target.closest('[data-stop]')) { ui.menu = null; render(); }
    return;
  }
  const act = el.dataset.act;
  if (act === 'close-modal' && e.target.closest('.modal')) return; // clicks inside the modal
  try {
    switch (act) {
      case 'computer': return go('computer', el.dataset.id);
      case 'view': return go(el.dataset.view);
      case 'toggle-sidebar': ui.collapsed = !ui.collapsed; return render();
      case 'add-computer': return go('settings');
      case 'master': {
        const on = !S.enabled;
        S.enabled = on;
        render();
        await window.ou.setEnabled(on);
        return toast(on ? 'Use is on' : 'Use is off', on ? 'bolt' : 'power');
      }
      case 'menu': ui.menu = ui.menu === el.dataset.menu ? null : el.dataset.menu; return render();
      case 'enable-for': {
        const min = el.dataset.min ? Number(el.dataset.min) : null;
        ui.menu = null;
        S.enabled = true;
        render();
        await window.ou.setEnabled(true, min);
        return toast(min ? `Use is on for ${min >= 60 ? min / 60 + ' hour' + (min > 60 ? 's' : '') : min + ' minutes'}` : 'Use is on', 'bolt');
      }
      case 'remote-off': await window.ou.disableDevice(el.dataset.id); return toast('Turned off');
      case 'forget': await window.ou.forgetDevice(el.dataset.id); ui.computerId = null; return go('computer');
      case 'cap': await window.ou.setCapability(el.dataset.key, !el.classList.contains('on')); return;
      case 'overlay': await window.ou.setOverlay(!S.overlay); return;
      case 'grant': {
        ui.waiting[el.dataset.which] = true;
        render.force = true;
        render();
        await window.ou.permissions(el.dataset.which);
        return;
      }
      case 'restart': return window.ou.restart();
      case 'check-updates': return window.ou.checkUpdates();
      case 'install-update': return window.ou.installUpdate();
      case 'appmgmt-done': await window.ou.permissions('appManagement:done'); delete ui.waiting.appManagement; S.permissions.appManagement = true; toast('App Management allowed'); render.force = true; return render();
      case 'own-cursor': await window.ou.setOwnCursor(!S.ownCursor); return;
      case 'connect-agent':
      case 'quick-invite': {
        if (S.server.mode !== 'cloud') { const a = agentById(el.dataset.id); return openNewKey(a ? a[1] : ''); }
        ui.inviteBusy = true; render.force = true; render();
        try {
          const r = await window.ou.createInvite({});
          ui.invite = { ...r, createdAt: Date.now() };
          await window.ou.copy(invitePrompt(ui.invite));
          ui.quickCopied = Date.now();
          toast('Setup prompt copied. Paste it into any agent', 'copy');
          setTimeout(() => { render.force = true; render(); }, 2700);
        } finally { ui.inviteBusy = false; render.force = true; render(); }
        return;
      }
      case 'invite': {
        ui.inviteBusy = true; render.force = true; render();
        try {
          const r = await window.ou.createInvite({});
          ui.invite = { ...r, createdAt: Date.now() };
          await window.ou.copy(invitePrompt(ui.invite));
          toast('Invite prompt copied. Paste it into any agent', 'copy');
        } finally { ui.inviteBusy = false; render.force = true; render(); }
        return;
      }
      case 'copy-invite': return copy(invitePrompt(ui.invite), 'Prompt copied');
      case 'ob-next': ui.ob = Math.min(2, ui.ob + 1); if (ui.obOpen && ui.ob === 2) { ui.obOpen = false; } render.force = true; return render();
      case 'ob-back': ui.ob = Math.max(0, ui.ob - 1); render.force = true; return render();
      case 'ob-finish': if (S.tokens.length && !S.enabled) { await window.ou.setEnabled(true); toast('Use is on', 'bolt'); } await window.ou.finishOnboarding(); S.onboarded = true; ui.obOpen = false; render.keepScroll = false; render.force = true; return render();
      case 'ob-perms': ui.obOpen = true; ui.ob = 1; render.force = true; return render();
      case 'ob-close': ui.obOpen = false; render.force = true; return render();
      case 'edit-name': ui.editingName = true; render.force = true; return render();
      case 'test-shot': {
        el.disabled = true;
        el.innerHTML = 'Capturing…';
        try { ui.testShot = await window.ou.testDesktop(); toast('Screenshot works'); } catch (err) { toast(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'alert'); }
        render.force = true;
        return render();
      }
      case 'new-key': return openNewKey();
      case 'scope': {
        const k = el.dataset.key;
        const m = ui.modal;
        m.name = document.getElementById('key-name')?.value ?? m.name;
        m.scopes = m.scopes.includes(k) ? m.scopes.filter((x) => x !== k) : [...m.scopes, k];
        render.force = true;
        return render();
      }
      case 'create-key': {
        const m = ui.modal;
        m.name = (document.getElementById('key-name')?.value || '').trim() || 'Agent';
        m.busy = true;
        render.force = true;
        render();
        const r = await window.ou.createToken({ name: m.name, scopes: m.scopes });
        Object.assign(m, { step: 'done', secret: r.secret, busy: false });
        render.force = true;
        return render();
      }
      case 'close-modal':
      case 'close-modal-btn': ui.modal = null; render.force = true; return render();
      case 'revoke': {
        if (!confirm(`Revoke “${el.dataset.name}”? Agents using it lose access immediately.`)) return;
        await window.ou.revokeToken(el.dataset.id);
        return toast('Key revoked');
      }
      case 'tab': ui.tab = el.dataset.tab; render.force = true; return render();
      case 'ctx-import': {
        if (ui.ctxBusy) return;
        ui.ctxBusy = true; render.force = true; render();
        try {
          const r = await window.ou.contextConnect();
          if (r && r.available !== false) toast('Finish in your browser', 'globe');
        } finally {
          ui.ctxBusy = false;
          loadContext(); // re-renders, so the button never sticks on "Opening…" after an error
        }
        return;
      }
      case 'ctx-share': {
        const on = !(ui.ctx && ui.ctx.shared);
        await window.ou.contextShare(on);
        toast(on ? 'Sharing with agents' : 'Stopped sharing', on ? 'check' : 'power');
        return loadContext();
      }
      case 'copy': return copy(el.dataset.text);
      case 'mode': {
        const mode = el.dataset.mode;
        ui.serverDraft = { ...(ui.serverDraft || { url: S.server.url || '' }), mode };
        if (mode !== 'remote' && S.server.mode !== mode) { await window.ou.setServer({ mode }); ui.serverDraft = null; toast(mode === 'cloud' ? 'Using Open Use Cloud' : 'Using this Mac only', mode === 'cloud' ? 'cloud' : 'computer'); }
        render.force = true;
        return render();
      }
      case 'save-server': {
        const url = document.getElementById('srv-url').value.trim();
        const ownerKey = document.getElementById('srv-key').value.trim();
        if (!/^https?:\/\//.test(url)) return toast('Enter a URL starting with https://', 'alert');
        await window.ou.setServer({ mode: 'remote', url, ownerKey });
        ui.serverDraft = null;
        return toast('Connecting to your server…', 'cloud');
      }
      case 'join-toggle': ui.joining = !ui.joining; render.force = true; return render();
      case 'join': {
        const k = document.getElementById('join-key').value.trim();
        await window.ou.setServer({ mode: 'cloud', ownerKey: k });
        ui.joining = false;
        render.force = true;
        render();
        return toast('Joined — this computer now shares that account', 'link');
      }
      case 'share': await window.ou.setServer({ mode: 'builtin', shareOnNetwork: !S.server.shareOnNetwork }); return;
      case 'reveal-key': ui.ownerKey = ui.ownerKey ? null : await window.ou.ownerKey(); return render();
      case 'copy-owner-key': return copy(await window.ou.ownerKey(), 'Owner key copied');
      case 'copy-server-url': {
        const s = S.server;
        return copy(s.mode === 'cloud' ? s.cloudUrl : s.mode === 'remote' ? s.url : (s.mcpUrls.find((u) => u.label === 'Tailscale') || s.mcpUrls[s.mcpUrls.length - 1]).url.replace(/\/mcp$/, ''));
      }
    }
  } catch (err) {
    toast(String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'alert');
  }
});

root.addEventListener('keydown', async (e) => {
  if (e.target.id === 'name-input') {
    if (e.key === 'Enter') { await window.ou.rename(e.target.value); ui.editingName = false; e.target.blur(); render.force = true; render(); }
    if (e.key === 'Escape') { ui.editingName = false; e.target.blur(); render.force = true; render(); }
  }
  if (e.target.id === 'key-name' && e.key === 'Enter') root.querySelector('[data-act="create-key"]')?.click();
});
root.addEventListener('focusout', async (e) => {
  if (e.target.id === 'name-input' && ui.editingName) { ui.editingName = false; await window.ou.rename(e.target.value); }
});
document.addEventListener('keydown', (e) => {
  if (e.metaKey && e.key.toLowerCase() === 'b') { ui.collapsed = !ui.collapsed; render.force = true; render(); }
  if (e.key === 'Escape' && (ui.modal || ui.menu)) { ui.modal = null; ui.menu = null; render.force = true; render(); }
});

// ---------------- Boot ----------------
let knownTokens = null;
window.ou.onState((s) => {
  if (window.__freeze) return;
  const ids = new Set((s.tokens || []).map((t) => t.id));
  if (knownTokens) for (const t of s.tokens || []) if (!knownTokens.has(t.id) && t.via === 'invite') toast(`${t.name} connected itself`, 'check');
  if (!s.server?.error) knownTokens = ids;
  S = s;
  render();
});
window.ou.onLocalActivity(() => {});
window.ou.onPermGranted((names) => {
  for (const n of names) delete ui.waiting[n === 'Accessibility' ? 'accessibility' : n === 'Automation' ? 'automation' : 'screen'];
  toast(`${names.join(' and ')} allowed`, 'check');
  if (ui.obOpen && S && permsOk()) setTimeout(() => { ui.obOpen = false; render.force = true; render(); }, 1400);
});
window.ou.state().then((s) => { S = s; render.keepScroll = false; render(); loadContext(); });
// Coming back from the browser after an import: refresh right away instead of waiting for the next poll.
window.addEventListener('focus', () => { if (ui.view === 'context') loadContext(); });
setInterval(() => { if (S && !ui.modal) render(); }, 15000); // refresh relative times (patched in place)
// Start onboarding where it makes sense: skip the welcome if permissions are already there.
