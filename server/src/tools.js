'use strict';

// MCP tool catalog. Every tool except list_computers takes an optional `computer`
// (id or name). When omitted, the relay picks the only computer that has Use on.

const computerArg = {
  computer: { type: 'string', description: 'Computer id or name. Optional when only one computer has Use turned on.' },
};

const point = (desc) => ({ type: 'number', description: desc });

const TOOLS = [
  {
    name: 'list_computers',
    scope: null,
    description: 'List the computers registered with Open Use, whether each is online, and whether Use is on (agents can only control computers with Use on).',
    inputSchema: { type: 'object', properties: {} },
  },

  // ---------- Desktop ----------
  {
    name: 'screenshot',
    scope: 'desktop',
    description: 'Capture the screen. Coordinates in the returned image are the coordinates every other desktop tool expects.',
    inputSchema: { type: 'object', properties: { ...computerArg, display: { type: 'integer', description: 'Display number, 1 = main display.' } } },
  },
  {
    name: 'click',
    scope: 'desktop',
    description: 'Click at a point from the latest screenshot.',
    inputSchema: {
      type: 'object',
      required: ['x', 'y'],
      properties: {
        ...computerArg,
        x: point('X in screenshot coordinates'),
        y: point('Y in screenshot coordinates'),
        button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' },
        clicks: { type: 'integer', minimum: 1, maximum: 3, default: 1, description: '2 for double-click.' },
        modifiers: { type: 'array', items: { type: 'string', enum: ['cmd', 'shift', 'option', 'ctrl'] } },
        screenshot: { type: 'boolean', description: 'Return a fresh screenshot after the click.' },
      },
    },
  },
  {
    name: 'move_mouse',
    scope: 'desktop',
    description: 'Move the pointer (hover) to a point from the latest screenshot.',
    inputSchema: { type: 'object', required: ['x', 'y'], properties: { ...computerArg, x: point('X'), y: point('Y') } },
  },
  {
    name: 'drag',
    scope: 'desktop',
    description: 'Press at one point, drag, and release at another.',
    inputSchema: {
      type: 'object',
      required: ['from_x', 'from_y', 'to_x', 'to_y'],
      properties: { ...computerArg, from_x: point('Start X'), from_y: point('Start Y'), to_x: point('End X'), to_y: point('End Y'), screenshot: { type: 'boolean' } },
    },
  },
  {
    name: 'scroll',
    scope: 'desktop',
    description: 'Scroll at a point. Positive dy scrolls down, positive dx scrolls right. Units are lines.',
    inputSchema: {
      type: 'object',
      properties: { ...computerArg, x: point('X (defaults to current pointer)'), y: point('Y'), dx: { type: 'number', default: 0 }, dy: { type: 'number', default: 5 }, screenshot: { type: 'boolean' } },
    },
  },
  {
    name: 'type_text',
    scope: 'desktop',
    description: 'Type text into the focused field, as if from the keyboard.',
    inputSchema: { type: 'object', required: ['text'], properties: { ...computerArg, text: { type: 'string' }, screenshot: { type: 'boolean' } } },
  },
  {
    name: 'press_keys',
    scope: 'desktop',
    description: 'Press a key or shortcut, e.g. "return", "cmd+space", "cmd+shift+4", "down". Use spaces to press several in a row: "tab tab return".',
    inputSchema: { type: 'object', required: ['keys'], properties: { ...computerArg, keys: { type: 'string' }, screenshot: { type: 'boolean' } } },
  },
  {
    name: 'open_app',
    scope: 'desktop',
    description: 'Open or focus a Mac app by name (e.g. "Safari", "Notes") or open a file/URL with its default app.',
    inputSchema: { type: 'object', properties: { ...computerArg, name: { type: 'string', description: 'App name' }, target: { type: 'string', description: 'File path or URL to open instead.' } } },
  },
  {
    name: 'list_windows',
    scope: 'desktop',
    description: 'List visible windows with their app, title and bounds (in screenshot coordinates of the main display).',
    inputSchema: { type: 'object', properties: { ...computerArg } },
  },

  // ---------- Browser ----------
  {
    name: 'browser_open',
    scope: 'browser',
    description: 'Open a URL in the Open Use browser (a dedicated Chrome profile on that computer). Opens in the current tab unless new_tab is true. Returns a page snapshot.',
    inputSchema: { type: 'object', required: ['url'], properties: { ...computerArg, url: { type: 'string' }, new_tab: { type: 'boolean' } } },
  },
  {
    name: 'browser_snapshot',
    scope: 'browser',
    description: 'Read the current page: URL, title, visible text and interactive elements with [ref] numbers for browser_click / browser_type.',
    inputSchema: { type: 'object', properties: { ...computerArg } },
  },
  {
    name: 'browser_click',
    scope: 'browser',
    description: 'Click an element by ref from the latest browser_snapshot (or by CSS selector / visible text).',
    inputSchema: { type: 'object', properties: { ...computerArg, ref: { type: 'integer' }, selector: { type: 'string' }, text: { type: 'string' } } },
  },
  {
    name: 'browser_type',
    scope: 'browser',
    description: 'Fill a field by ref (or selector) with text. Set submit to press Enter afterwards.',
    inputSchema: { type: 'object', required: ['text'], properties: { ...computerArg, ref: { type: 'integer' }, selector: { type: 'string' }, text: { type: 'string' }, submit: { type: 'boolean' } } },
  },
  {
    name: 'browser_press',
    scope: 'browser',
    description: 'Press a key in the page, e.g. "Enter", "Escape", "ArrowDown", "Meta+A".',
    inputSchema: { type: 'object', required: ['key'], properties: { ...computerArg, key: { type: 'string' } } },
  },
  {
    name: 'browser_scroll',
    scope: 'browser',
    description: 'Scroll the page by pixels (positive dy = down).',
    inputSchema: { type: 'object', properties: { ...computerArg, dy: { type: 'number', default: 800 }, dx: { type: 'number', default: 0 } } },
  },
  {
    name: 'browser_screenshot',
    scope: 'browser',
    description: 'Screenshot the current browser tab.',
    inputSchema: { type: 'object', properties: { ...computerArg, full_page: { type: 'boolean' } } },
  },
  {
    name: 'browser_tabs',
    scope: 'browser',
    description: 'List, switch to, or close browser tabs.',
    inputSchema: { type: 'object', properties: { ...computerArg, action: { type: 'string', enum: ['list', 'select', 'close'], default: 'list' }, index: { type: 'integer' } } },
  },
  {
    name: 'browser_back',
    scope: 'browser',
    description: 'Go back in the current tab.',
    inputSchema: { type: 'object', properties: { ...computerArg } },
  },
];

// MCP tool annotations so clients can decide which calls need the user's approval.
const READ_ONLY = new Set(['list_computers', 'screenshot', 'list_windows', 'browser_snapshot', 'browser_screenshot']);
const DESTRUCTIVE = new Set(['click', 'drag', 'type_text', 'press_keys', 'browser_click', 'browser_type', 'browser_press']);
const annotations = (name) => ({
  readOnlyHint: READ_ONLY.has(name),
  destructiveHint: DESTRUCTIVE.has(name),
  idempotentHint: READ_ONLY.has(name),
  openWorldHint: name.startsWith('browser_'),
});

function toolsFor(scopes) {
  return TOOLS.filter((t) => !t.scope || scopes.includes(t.scope)).map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
    annotations: annotations(name),
  }));
}

// Check arguments against the schema before anything reaches a real computer.
// Returns an error message, or null when the call is well-formed.
function validateArgs(def, args) {
  const schema = def.inputSchema || {};
  const props = schema.properties || {};
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return 'arguments must be an object.';
  const missing = (schema.required || []).filter((k) => args[k] === undefined || args[k] === null || args[k] === '');
  if (missing.length) return `${def.name} needs ${missing.join(' and ')}. Nothing was done.`;
  for (const [k, v] of Object.entries(args)) {
    const p = props[k];
    if (!p || v === undefined || v === null) continue;
    if ((p.type === 'number' || p.type === 'integer') && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) { args[k] = Number(v); continue; }
    const bad = (want) => `${k} must be ${want} (got ${JSON.stringify(v).slice(0, 40)}). Nothing was done.`;
    if (p.type === 'number' && !(typeof v === 'number' && Number.isFinite(v))) return bad('a number');
    if (p.type === 'integer' && !Number.isInteger(v)) return bad('an integer');
    if (p.type === 'string' && typeof v !== 'string') return bad('a string');
    if (p.type === 'boolean' && typeof v !== 'boolean') return bad('true or false');
    if (p.type === 'array' && !Array.isArray(v)) return bad('an array');
    if (p.enum && !p.enum.includes(v)) return bad(`one of ${p.enum.join(', ')}`);
    if (typeof p.minimum === 'number' && v < p.minimum) return bad(`at least ${p.minimum}`);
    if (typeof p.maximum === 'number' && v > p.maximum) return bad(`at most ${p.maximum}`);
    if (p.type === 'array' && p.items && p.items.enum && v.some((x) => !p.items.enum.includes(x))) return bad(`a list of ${p.items.enum.join(', ')}`);
  }
  if (def.name === 'scroll' && (args.x === undefined) !== (args.y === undefined)) return 'scroll needs both x and y, or neither. Nothing was done.';
  return null;
}

module.exports = { TOOLS, toolsFor, validateArgs };
