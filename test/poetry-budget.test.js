import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPoetryBudget } from '../poetry-budget.js';

const alice = 'a'.repeat(32);
const bob = 'b'.repeat(32);
const noon = Date.UTC(2026, 11, 27, 12);
const january = Date.UTC(2027, 0, 1);
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const snapshot = (reservedMicros, at = noon) => ({
  version: 1, month: '2026-12', reservedMicros, attempts: [[at, alice]],
});

function fixture(initial = null, start = noon) {
  let state = initial;
  let clock = start;
  let writes = 0;
  const store = {
    async update(change) {
      // Simulate stale reads and conditional writes from independent instances.
      for (;;) {
        const seen = state;
        const { state: updated, result } = change(seen);
        if (updated === null) return result;
        await Promise.resolve();
        if (seen !== state) continue;
        state = updated;
        writes++;
        return result;
      }
    },
  };
  const instance = () => createPoetryBudget({ store, now: () => clock });
  const { reserve } = instance();
  return {
    instance, reserve, advance: ms => { clock += ms; },
    state: () => state, writes: () => writes,
    async allow(n, id = alice) {
      for (let i = 0; i < n; i++) assert.equal((await reserve(id, 208)).allowed, true);
    },
  };
}

test('Luna reservations round up and reject unbounded or unidentified requests before a write', async () => {
  const f = fixture();
  for (const bad of [0, -1, 1.2, NaN, Infinity, 4097, '100', undefined]) {
    assert.equal((await f.reserve(alice, bad)).allowed, false);
  }
  for (const bad of ['127.0.0.1', alice + 'a', null, [alice], '']) {
    assert.equal((await f.reserve(bad, 200)).allowed, false);
  }
  assert.equal(f.writes(), 0);
  assert.equal((await f.reserve(alice, 1)).reservedMicros, 180);
  assert.equal((await f.reserve(bob, 4096)).reservedMicros, 589);
  assert.equal(f.state().reservedMicros, 769);
});

test('raising the cap preserves the existing USD 0.80 balance and rolling history', async () => {
  const attempts = [[noon - 2 * hour, alice], [noon - 2 * minute, bob], [noon - 1, alice]];
  const initial = { ...snapshot(800_000), attempts };
  const f = fixture(initial);
  const result = await f.reserve(bob, 208);
  assert.equal(result.allowed, true);
  assert.equal(result.alert, false);
  assert.deepEqual(f.state(), {
    ...initial, reservedMicros: 800_200, attempts: [...attempts, [noon, bob]],
  });
});

test('concurrent reservations across instances cannot exceed the monthly cap or lose a charge', async () => {
  const initial = snapshot(1_999_600);
  const f = fixture(initial);
  const results = await Promise.all(Array.from({ length: 16 }, () => f.instance().reserve(bob, 208)));
  assert.equal(results.filter(r => r.allowed).length, 2);
  assert.equal(f.writes(), 2);
  assert.equal(f.state().reservedMicros, 2_000_000);
  assert.deepEqual(initial, snapshot(1_999_600));
  assert.deepEqual(await f.reserve(alice, 1), { allowed: false, retryAfter: (january - noon) / 1000 });
});

test('a retried conditional write only warns on the one committed crossing', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const f = fixture(snapshot(499_810));
  await Promise.all([f.reserve(alice, 208), f.instance().reserve(bob, 208)]);
  assert.equal(f.state().reservedMicros, 500_210);
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(warn.mock.calls[0].arguments.join(' '), /[ab]{32}/);
});

test('UTC month rollover clears only the monthly allocation and preserves the global minute limit', async () => {
  const at = january - 500;
  const f = fixture(snapshot(1_990_600, at), at);
  await f.allow(47);
  assert.equal(f.state().reservedMicros, 2_000_000);
  f.advance(500);
  assert.deepEqual(await f.reserve(bob, 208), { allowed: false, retryAfter: 60 });
  f.advance(minute - 500);
  await f.allow(1, bob);
  assert.equal(f.state().month, '2027-01');
  assert.equal(f.state().reservedMicros, 200);
  assert.equal(f.state().attempts.length, 49);
});

test('one IP can play 75 eight-line ascents in an hour while another can still play', async () => {
  const f = fixture();
  for (let i = 0; i < 600; i++) {
    if (i) f.advance(6000);
    await f.allow(1);
  }
  assert.deepEqual(await f.instance().reserve(alice, 208), { allowed: false, retryAfter: 6 });
  await f.allow(1, bob);
  f.advance(5999);
  assert.deepEqual(await f.reserve(alice, 208), { allowed: false, retryAfter: 1 });
  f.advance(1);
  await f.allow(1);
  assert.equal(f.writes(), 602);
});

test('a replay after contention uses the new timestamp without losing either charge', async () => {
  let clock = noon;
  let saved;
  const store = {
    async update(change) {
      const first = change(null);
      assert.equal(first.state.attempts[0][0], noon);
      clock += 1000;
      const replay = change(snapshot(200, noon + 500));
      saved = replay.state;
      return replay.result;
    },
  };
  const budget = createPoetryBudget({ store, now: () => clock });
  assert.equal((await budget.reserve(bob, 208)).allowed, true);
  assert.deepEqual(saved.attempts, [[noon + 500, alice], [noon + 1000, bob]]);
  assert.equal(saved.reservedMicros, 400);
});

test('rolling day limit is shared and attempts expire without refunding the monthly amount', async () => {
  const f = fixture();
  for (let i = 0; i < 25; i++) {
    await f.allow(48, i.toString(16).padStart(32, '0'));
    f.advance(minute);
  }
  assert.equal(f.state().attempts.length, 1200);
  assert.deepEqual(await f.reserve(bob, 200), { allowed: false, retryAfter: (day - 25 * minute) / 1000 });
  f.advance(day - 25 * minute);
  await f.allow(1);
  assert.equal(f.state().attempts.length, 1153);
  assert.equal(f.state().reservedMicros, 240_200);
});

test('bad snapshots cannot implicitly reset budgets, including across a month change', async () => {
  for (const broken of [
    undefined, {}, snapshot(-1), snapshot(2_000_001), snapshot(0), snapshot(200.5), snapshot(NaN),
    snapshot(500, noon + 1), { ...snapshot(500), month: '2026-11' },
    { ...snapshot(500), version: 2 }, { ...snapshot(500), attempts: [] },
    { ...snapshot(500), attempts: [[noon, 'address']] },
    { ...snapshot(500), attempts: [[noon, alice], [noon - 1, bob]] },
    { ...snapshot(250_000), attempts: Array(1201).fill([noon, bob]) },
  ]) {
    const store = { update: change => {
      const response = change(broken);
      return response.state === null ? response.result : { allowed: true };
    } };
    const budget = createPoetryBudget({ store, now: () => noon });
    assert.equal((await budget.reserve(alice, 208)).unavailable, true);
  }
});

test('unconfirmed writes and a change of billing month during a write fail closed', async () => {
  for (const update of [
    () => { throw new Error('Storage timeout'); }, () => undefined,
    () => ({ allowed: true }), change => {
      const { result } = change(null);
      return { ...result, monthlyMicros: 2_000_001 };
    },
  ]) {
    const budget = createPoetryBudget({ store: { update } });
    assert.equal((await budget.reserve(alice, 208)).unavailable, true);
  }
  const f = fixture(null, january - 1);
  const pending = f.reserve(alice, 208);
  f.advance(1);
  assert.equal((await pending).allowed, false);
  assert.equal(f.writes(), 1);
});
