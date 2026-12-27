import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyMove, connectedTiles, makeGame, scores, validSplit } from '../half-the-kingdom/game.mjs';
import { connections } from '../half-the-kingdom/connections.mjs';
import { decodeTurn } from '../half-the-kingdom/correspondence.mjs';

test('the centre opens before the final flank, with mirrored cities and coastal ports', () => {
  const order = [0, 1, 2, 3, 5, 7, 6, 4];
  for (let seed = 0; seed < 100; seed++) {
    const { tiles } = makeGame(seed);
    const original = makeGame(seed, 1).tiles;
    assert.equal(tiles.filter(t => t.city).length, 4);
    assert.equal(tiles.filter(t => t.port).length, 6);
    for (const [i, t] of tiles.entries()) {
      assert.equal(t.town, original[i].town);
      if (t.capital === null) assert.equal(order[t.province], original[i].province);
      if (!t.city && !t.port) continue;
      const opposite = tiles.find(u => u.q === 1 - t.q && u.r === -t.r);
      assert.equal(opposite.city, t.city);
      assert.equal(opposite.port, t.port);
      assert.equal(t.capital, null);
      if (t.city) assert.ok(t.town);
      if (t.port) {
        assert.equal(t.town, false);
        const adjacent = tiles.filter(u => {
          const q = t.q - u.q, r = t.r - u.r;
          return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) === 1;
        });
        assert.ok(adjacent.length < 6);
      }
    }
  }
});

test('two distant ports need a friendly connection to the capital to supply a city', () => {
  const game = makeGame(0);
  const tiles = Object.fromEntries(game.tiles.map(t => [t.id, t]));
  for (const id of ['t03', 't40', 't41', 't42', 't27']) tiles[id].owner = 0;
  assert.deepEqual(connectedTiles(game, 0), ['t18']);
  assert.deepEqual(scores(game), [0, 0]);
  tiles.t17.owner = 0; // Bridge from the capital to port t27.
  assert.ok(connectedTiles(game, 0).includes('t42'));
  assert.deepEqual(scores(game), [2, 0]);
  tiles.t40.owner = 1;
  assert.ok(!connectedTiles(game, 0).includes('t42'));
  assert.deepEqual(scores(game), [0, 0]);
});

test('a water crossing cannot make either side of a border legal', () => {
  const game = makeGame(0);
  // Put a second port in province I so only the water route links these two hexes.
  Object.assign(game.tiles.find(t => t.id === 't35'), { town: false, port: true });
  assert.equal(validSplit(game, ['t16', 't35']), false);
  assert.equal(validSplit(game, ['t15', 't26', 't36']), false);
  assert.equal(validSplit(game, ['t16']), true);
});

test('the last port reconnects two cities and four towns with one shared sea crossing', () => {
  const game = decodeTurn('2.n5m.01a-01b-0b-0123a-0234b-01b-01b-0124.oa8m6e');
  assert.deepEqual(scores(game), [1, 5]);
  const end = applyMove(game, 0, { type: 'choose', parcel: 1 });
  assert.deepEqual(scores(end), [9, 8]);
  const [alder, ember] = connections(end);
  assert.deepEqual([alder.total, ember.total], [8, 3]);
  assert.deepEqual(alder.steps.filter(step => step.sea).map(s => [s.from, s.to]), [['t28', 't14']]);
  assert.ok(alder.gains.every(g => g.bySea));
  assert.deepEqual(alder.gains.filter(g => g.earlier).map(g => g.points).sort(), [1, 1, 1, 1, 2, 2]);
  assert.ok(ember.gains.every(g => !g.earlier));
  assert.deepEqual(connections(JSON.parse(JSON.stringify(end))), [alder, ember]);
});
