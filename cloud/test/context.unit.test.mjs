// Pure parts of context.js: the session state machine across time, and odd data from Configure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySessions, profileView, contextText, configureClient, PENDING_GRACE_MS, emptyContext } from '../src/context.js';

const T = 1_000_000_000_000;
const p = (id, expiresAt = T) => ({ id, expiresAt });
const state = (pending, extra = {}) => ({ ...emptyContext(), ...extra, pending });

test('every session status lands in exactly one bucket', () => {
  const cases = [
    ['ready', { ready: true, kept: 0, failure: null }],
    ['failed', { ready: false, kept: 0, failure: 'failed' }],
    ['expired', { ready: false, kept: 0, failure: 'expired' }],
    ['abandoned', { ready: false, kept: 0, failure: 'abandoned' }],
    ['created', { ready: false, kept: 1, failure: null }],
    ['opened', { ready: false, kept: 1, failure: null }],
    ['importing', { ready: false, kept: 1, failure: null }],
    ['something-new', { ready: false, kept: 1, failure: null }], // unknown: keep asking, within the grace window
    [undefined, { ready: false, kept: 1, failure: null }],
  ];
  for (const [status, want] of cases) {
    const r = applySessions(state([p('a')]), [{ p: p('a'), s: { status } }], T);
    assert.equal(r.ready, want.ready, String(status));
    assert.equal(r.next.pending.length, want.kept, String(status));
    assert.equal(r.failure && r.failure.status, want.failure ?? null, String(status));
    assert.equal(r.next.shared, want.ready, String(status));
  }
});

test('sessions stop being asked about after the grace window, with a reason', () => {
  const late = T + PENDING_GRACE_MS + 1;
  const r = applySessions(state([p('a')]), [{ p: p('a'), s: { status: 'opened' } }], late);
  assert.equal(r.next.pending.length, 0);
  assert.equal(r.failure.status, 'expired');
  const edge = applySessions(state([p('a')]), [{ p: p('a'), s: { status: 'opened' } }], T + PENDING_GRACE_MS - 1);
  assert.equal(edge.next.pending.length, 1);
  // A session Configure can't be reached about is dropped after the window too, not polled forever.
  const err = applySessions(state([p('a')]), [{ p: p('a'), err: new Error('down') }], late);
  assert.equal(err.next.pending.length, 0);
  assert.equal(err.error, 'down');
});

test('ready wins over a failure in the same check, and readyAt is set once', () => {
  const r = applySessions(state([p('a'), p('b')]), [{ p: p('a'), s: { status: 'failed' } }, { p: p('b'), s: { status: 'ready' } }], T);
  assert.equal(r.ready, true);
  assert.equal(r.failure, null);
  assert.equal(r.next.readyAt, T);
  assert.equal(r.next.pending.length, 0);
});

test('state that changed during the round trip wins', () => {
  // Cancelled meanwhile: not re-added, does not switch sharing on.
  const cancelled = applySessions(state([], { shared: false }), [{ p: p('a'), s: { status: 'ready' } }], T);
  assert.equal(cancelled.next.shared, false);
  assert.equal(cancelled.next.pending.length, 0);
  // Minted meanwhile: kept untouched.
  const minted = applySessions(state([p('a'), p('new')]), [{ p: p('a'), s: { status: 'created' } }], T);
  assert.deepEqual(minted.next.pending.map((x) => x.id), ['a', 'new']);
  // Sharing switched off meanwhile and nothing became ready: stays off.
  const off = applySessions(state([p('a')], { shared: false, readyAt: 5 }), [{ p: p('a'), s: { status: 'created' } }], T);
  assert.equal(off.next.shared, false);
  assert.equal(off.next.readyAt, 5);
});

test('profileView survives every shape Configure could send', () => {
  const shapes = [
    {},
    { summary: null, preferences: null, imports: null },
    { summary: 42, preferences: 'nope', imports: [] },
    { summary: '  ', preferences: [null, 7, {}, { text: '' }, '  ', { value: 'v' }, { content: 'c' }, 'plain'], imports: { x: null, y: { memory_count: 'NaN' } } },
  ];
  for (const s of shapes) {
    const v = profileView(s);
    assert.equal(typeof v.summary, 'string');
    assert.ok(Array.isArray(v.preferences) && v.preferences.every((x) => typeof x === 'string' && x.length));
    assert.ok(Array.isArray(v.imports));
    for (const i of v.imports) assert.ok(Number.isInteger(i.memories) && i.memories >= 0, JSON.stringify(i));
    assert.equal(typeof contextText(s), 'string');
  }
  assert.deepEqual(profileView(shapes[3]).preferences, ['v', 'c', 'plain'], 'non-text entries are dropped, text is kept');
  assert.deepEqual(profileView(shapes[3]).imports, [{ source: 'x', name: 'x', memories: 0 }, { source: 'y', name: 'y', memories: 0 }]);
});

test('contextText: empty says so; summary-only and prefs-only both render', () => {
  assert.match(contextText({}), /nothing in it yet/);
  assert.match(contextText({ summary: 'S' }), /## Who they are\nS/);
  assert.ok(!contextText({ summary: 'S' }).includes('## How they like'));
  const prefsOnly = contextText({ preferences: ['Be brief'] });
  assert.match(prefsOnly, /- Be brief/);
  assert.ok(!prefsOnly.includes('## Who they are'));
});

test('configureClient: off without a key or account; session ids are checked before any request', async () => {
  assert.equal(configureClient({}, 'acct'), null);
  assert.equal(configureClient({ CONFIGURE_SECRET_KEY: '' }, 'acct'), null);
  assert.equal(configureClient({ CONFIGURE_SECRET_KEY: 'k' }, null), null);
  const c = configureClient({ CONFIGURE_SECRET_KEY: 'k', CONFIGURE_API: 'http://127.0.0.1:9' }, '234567892345');
  assert.equal(c.ref, 'openuse-234567892345');
  for (const id of ['../profile', '', 'x'.repeat(36), '00000000-0000-0000-0000-000000000000/../../x']) {
    await assert.rejects(c.session(id), /Not an import session/, id);
  }
  // Port 9 refuses: a network failure is a ConfigureError with a plain message, not a raw TypeError.
  await assert.rejects(c.profile(), /Couldn’t reach Configure/);
});
