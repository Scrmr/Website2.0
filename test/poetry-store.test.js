import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPoetryStore } from '../poetry-store.js';
import { createPoetryBudget } from '../poetry-budget.js';

const start = Date.UTC(2026, 11, 27, 12);
const id = '9'.repeat(32);
const empty = { state: null, initialized: true, writtenAt: start };
const active = {
  writtenAt: start,
  state: { version: 1, month: '2026-12', reservedMicros: 1_999_800, attempts: [[start, id]] },
};
const problem = status => new Response('sensitive provider error', { status });

function fixture(initial) {
  let clock = start;
  let envelope = initial;
  let generation = 9007199254740991001n;
  const events = [];
  const writes = [];
  const waits = [];
  const now = () => clock;
  const advance = ms => { clock += ms; };
  const sleep = async ms => { waits.push(ms); advance(ms); };
  function instance(intercept = () => {}) {
    const fetchImpl = async (url, options) => {
      const parsed = new URL(url);
      const kind = parsed.hostname === 'metadata.google.internal' ? 'token'
        : options.method === 'POST' ? 'write' : 'read';
      events.push(kind);
      assert.equal(options.redirect, 'error');
      assert.equal(options.cache, 'no-store');
      if (kind === 'token') {
        assert.equal(options.headers['Metadata-Flavor'], 'Google');
        assert.equal(parsed.pathname, '/computeMetadata/v1/instance/service-accounts/default/token');
        return intercept(kind) ?? Response.json({ access_token: 'sensitive', expires_in: 3600 });
      }
      assert.equal(parsed.origin, 'https://storage.googleapis.com');
      assert.equal(options.headers.Authorization, 'Bearer sensitive');
      if (kind === 'read') {
        assert.equal(parsed.pathname, '/example-project.appspot.com/poetry/budget-v1.json');
        return intercept(kind) ?? (envelope === undefined ? problem(404)
          : Response.json(envelope, { headers: { 'x-goog-generation': String(generation) } }));
      }
      assert.equal(parsed.pathname, '/upload/storage/v1/b/example-project.appspot.com/o');
      assert.equal(parsed.searchParams.get('name'), 'poetry/budget-v1.json');
      assert.equal(parsed.searchParams.get('uploadType'), 'media');
      const expected = parsed.searchParams.get('ifGenerationMatch');
      writes.push(expected);
      const override = intercept(kind);
      if (override) return override;
      if (expected !== (envelope === undefined ? '0' : String(generation))) return problem(412);
      envelope = JSON.parse(options.body);
      return Response.json({ generation: String(++generation) });
    };
    return createPoetryStore({ projectId: 'example-project', now, sleep, fetchImpl });
  }
  return { instance, events, writes, waits, now, advance, envelope: () => envelope };
}

test('only a bootstrap may create, prove overwrite access and verify the empty envelope', async () => {
  const f = fixture();
  const store = f.instance();
  await assert.rejects(store.prepare(), /read HTTP 404/);
  await assert.rejects(store.update(() => assert.fail()), /read HTTP 404/);
  assert.deepEqual(f.writes, []);
  assert.equal(await store.prepare({ initialize: true }), true);
  assert.deepEqual(f.writes, ['0', '9007199254740991002']);
  assert.deepEqual(f.waits, [1100]);
  assert.deepEqual(f.events.slice(-5), ['read', 'write', 'read', 'write', 'read']);
  assert.deepEqual(f.envelope(), { ...empty, writtenAt: start + 1100 });
  assert.equal(await store.prepare(), true);
  assert.equal(await store.prepare({ initialize: true }), true);
  assert.equal(f.writes.length, 2);
  assert.equal(f.events.filter(e => e === 'token').length, 1);
  f.advance(3540_000);
  await store.prepare();
  assert.equal(f.events.filter(e => e === 'token').length, 2);
});

test('competing bootstrap instances converge and never replace an active ledger', async () => {
  const f = fixture();
  const prepare = () => f.instance().prepare({ initialize: true });
  assert.deepEqual(await Promise.all([prepare(), prepare()]), [true, true]);
  assert.equal(f.envelope().initialized, true);
  const budget = createPoetryBudget({ store: f.instance(), now: f.now });
  assert.equal((await budget.reserve(id, 208)).allowed, true);
  const before = f.envelope();
  await prepare();
  assert.equal(before.state.reservedMicros, 200);
  assert.equal(f.envelope(), before);
});

test('an interrupted bootstrap cannot supply a paid request and may only be finished explicitly', async () => {
  const f = fixture();
  const first = f.instance(kind => kind === 'write' && f.writes.length > 1 ? problem(403) : undefined);
  await assert.rejects(first.prepare({ initialize: true }), /write HTTP 403/);
  assert.equal(f.envelope().initialized, false);
  const restarted = f.instance();
  await assert.rejects(restarted.prepare(), /incomplete/);
  await assert.rejects(restarted.update(() => assert.fail()), /incomplete/);
  assert.equal(await restarted.prepare({ initialize: true }), true);
  assert.equal(f.envelope().initialized, true);
  assert.equal(f.writes.filter(value => value === '0').length, 1);
});

test('conditional conflicts re-evaluate budget on fresh data and a denied reservation never writes', async () => {
  const f = fixture(active);
  const reserve = () => createPoetryBudget({ store: f.instance(), now: f.now }).reserve(id, 208);
  const results = await Promise.all([reserve(), reserve()]);
  assert.equal(results.filter(r => r.allowed).length, 1);
  assert.equal(f.envelope().state.reservedMicros, 2_000_000);
  assert.deepEqual(f.writes, ['9007199254740991001', '9007199254740991001']);
  assert.equal(f.events.filter(e => e === 'read').length, 3);
  assert.equal((await reserve()).allowed, false);
  assert.equal(f.writes.length, 2);
});

test('a full day of attempts fits storage, survives a restart and blocks the next write', async () => {
  const attempts = Array.from({ length: 1199 }, (_, i) =>
    [start - (1199 - i) * 7000, id]);
  const f = fixture({ ...active, state: { ...active.state, attempts, reservedMicros: 239_800 } });
  const budget = () => createPoetryBudget({ store: f.instance(), now: f.now });
  assert.equal((await budget().reserve(id, 208)).allowed, true);
  assert.equal(f.envelope().state.attempts.length, 1200);
  assert.equal(f.envelope().state.reservedMicros, 240_000);
  assert.ok(Buffer.byteLength(JSON.stringify(f.envelope())) <= 65_536);
  assert.equal(await f.instance().prepare(), true);
  assert.deepEqual(await budget().reserve(id, 208), {
    allowed: false, retryAfter: Math.ceil((attempts[0][0] + 86_400_000 - f.now()) / 1000),
  });
  assert.equal(f.writes.length, 1);
});

test('oversize ledger reads and writes still fail closed', async () => {
  const large = { padding: 'x'.repeat(65_536) };
  const f = fixture({ ...active, state: large });
  await assert.rejects(f.instance().prepare(), /invalid response/);
  const fresh = fixture(empty);
  await assert.rejects(fresh.instance().update(() => ({ state: large })), /oversize snapshot/);
  assert.equal(fresh.writes.length, 0);
});

test('429 waits then retries, persistent 429 or 412 contention is bounded', async () => {
  const f = fixture(empty);
  const store = f.instance(kind => kind === 'write' && f.writes.length === 1 ? problem(429) : undefined);
  const change = () => ({ state: active.state, result: 'confirmed' });
  assert.equal(await store.update(change), 'confirmed');
  assert.deepEqual(f.waits, [1100, 1100]);
  assert.deepEqual(f.events, ['token', 'read', 'write', 'read', 'write']);
  for (const status of [429, 412]) {
    const busy = fixture(empty);
    const unavailable = busy.instance(kind => kind === 'write' ? problem(status) : undefined);
    await assert.rejects(unavailable.update(change), { name: 'PoetryStoreError', status });
    assert.equal(busy.writes.length, 4);
  }
});

test('invalid snapshots never count as a missing ledger, even for bootstrap', async () => {
  for (const invalid of [null, {}, { state: null, writtenAt: start }, { ...empty, initialized: 'true' },
    { ...empty, writtenAt: null }, { ...empty, state: [] }, { ...active, initialized: true }]) {
    const f = fixture(invalid);
    await assert.rejects(f.instance().prepare({ initialize: true }), /invalid snapshot/);
    assert.equal(f.writes.length, 0);
  }
  const f = fixture(empty);
  const noGeneration = f.instance(kind => kind === 'read' ? Response.json(empty) : undefined);
  await assert.rejects(noGeneration.prepare(), /invalid snapshot/);
  assert.equal(f.writes.length, 0);
});

test('failed and ambiguous writes never authorize a request or replay a possible charge', async () => {
  for (const failure of [() => problem(503), () => Response.json({}), () => new Response('truncated'),
    () => { throw new Error('sensitive token'); }]) {
    const f = fixture(empty);
    const store = f.instance(kind => kind === 'write' ? failure() : undefined);
    const budget = createPoetryBudget({ store, now: f.now });
    assert.equal((await budget.reserve(id, 208)).unavailable, true);
    assert.equal(f.writes.length, 1);
    assert.equal(f.envelope(), empty);
  }
});

test('metadata and transport errors are sanitized and cannot trigger first creation', async () => {
  const f = fixture();
  const denied = f.instance(kind => kind === 'token' ? problem(404) : undefined);
  await assert.rejects(denied.prepare({ initialize: true }), {
    name: 'PoetryStoreError', message: 'Poetry ledger metadata HTTP 404',
  });
  const offline = f.instance(() => { throw new Error('sensitive token'); });
  await assert.rejects(offline.prepare(), { name: 'PoetryStoreError', message: 'Poetry ledger operation failed' });
  assert.equal(f.writes.length, 0);
});
