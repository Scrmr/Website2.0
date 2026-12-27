import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const window = {};
const source = await readFile(new URL('../Sisyphus/ascent.js', import.meta.url), 'utf8');
vm.runInNewContext(source, { window });
const { target, move, trace, won, hint } = window.Ascent;

test('each climb starts in motion, rotating through four summits', () => {
  assert.ok(Object.isFrozen(window.Ascent));
  assert.deepEqual(Array.from({ length: 8 }, (_, i) => target(i)), [12, 10, 11, 9, 12, 10, 11, 9]);
  assert.deepEqual(structuredClone(trace([], target())), [{ step: 0, pace: 1, slip: 0 }]);
  const start = Object.freeze({ step: 0, pace: 1 });
  for (const pick of [0, 1, 2]) {
    const expected = 2 - pick;
    assert.deepEqual({ ...move(start, pick, 12) }, { step: expected, pace: expected, slip: 0 });
  }
});

test('the stone must come to rest on the ridge and excess steps roll it back', () => {
  const summit = move({ step: 10, pace: 2 }, 1, 12);
  assert.equal(won(summit, 12), false);
  assert.deepEqual({ ...move(summit, 2, 12) }, { step: 11, pace: 0, slip: 1 });
  assert.deepEqual({ ...move({ step: 11, pace: 4 }, 0, 12) }, { step: 9, pace: 0, slip: 3 });
  const stopped = move({ step: 12, pace: 1 }, 2, 12);
  assert.equal(won(stopped, 12), true);
  assert.deepEqual({ ...move(stopped, 2, 12) }, { step: 12, pace: 0, slip: 0 });
  assert.equal(hint(Array(9).fill(0), 12), null);
});

// Independent simulation advances a step at a time. Record every winning
// continuation so hint quality can be checked without reusing the solver.
function enumerate(goal) {
  const branches = new Map();
  const wins = new Set();
  const prefixes = new Set();
  const openings = [0, 0, 0];
  for (let i = 0; i < 3 ** 8; i++) {
    const key = i.toString(3).padStart(8, '0');
    const picks = Object.freeze(Array.from(key, Number));
    const states = trace(picks, goal);
    assert.equal(states.length, 9);
    let step = 0;
    let pace = 1;
    const penalties = [];
    for (const [turn, pick] of picks.entries()) {
      prefixes.add(key.slice(0, turn));
      if (pick === 0 && pace < 4) pace++;
      if (pick === 2 && pace > 0) pace--;
      let slip = 0;
      for (let remaining = pace; remaining; remaining--) {
        if (step === goal) {
          slip = remaining;
          step -= remaining;
          pace = 0;
          break;
        }
        step++;
      }
      const actual = states[turn + 1];
      assert.ok(actual.step >= 0 && actual.step <= goal && actual.pace >= 0 && actual.pace <= 4);
      assert.equal(actual.step, step);
      assert.equal(actual.pace, pace);
      assert.equal(actual.slip, slip);
      // Each slip outweighs all idle moves combined. Each extra idle
      // move outweighs shifting any existing pauses later in the poem.
      penalties.push(slip ? 1000 : !pace && turn < 7 ? 100 + (8 - turn) : 0);
    }
    prefixes.add(key);
    const success = step === goal && pace === 0;
    assert.equal(won(states[8], goal), success);
    if (!success) continue;
    wins.add(key);
    openings[picks[0]]++;
    let cost = 0;
    for (let j = 7; j >= 0; j--) {
      cost += penalties[j];
      const prefix = key.slice(0, j);
      const best = branches.get(prefix);
      if (!best || cost < best.cost) branches.set(prefix, { cost, next: new Set([picks[j]]) });
      else if (cost === best.cost) best.next.add(picks[j]);
    }
  }
  return { branches, wins, prefixes, openings };
}

for (const [goal, counts] of [[12, [86, 28, 3]], [10, [116, 48, 7]], [11, [113, 32, 4]], [9, [135, 69, 18]]]) {
  test('step ' + goal + ' checks all 6,561 routes and shortest revisions for every partial poem', () => {
    const { branches, wins, prefixes, openings } = enumerate(goal);
    assert.equal(prefixes.size, 9841);
    assert.deepEqual(openings, counts);
    assert.equal(wins.size, counts.reduce((a, b) => a + b));
    for (const key of prefixes) {
      const picks = Object.freeze(Array.from(key, Number));
      const result = hint(picks, goal);
      if (wins.has(key)) {
        assert.equal(result, null);
        continue;
      }
      let keep = key.length;
      while (keep && !branches.has(key.slice(0, keep))) keep--;
      const best = branches.get(key.slice(0, keep));
      assert.ok(result);
      assert.equal(result.undo, key.length - keep);
      assert.ok(!key.length || keep >= 1);
      assert.ok(best.next.has(result.pick), 'Expected a best continuation of ' + key);
    }
    for (const opening of [[], [0], [1], [2]]) {
      const picks = [...opening];
      while (picks.length < 8) {
        const next = hint(picks, goal);
        assert.equal(next.undo, 0);
        picks.push(next.pick);
      }
      assert.ok(wins.has(picks.join('')));
      assert.ok(trace(picks, goal).every(s => !s.slip));
      assert.equal(hint(picks, goal), null);
    }
  });
}
