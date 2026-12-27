import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activePlayer, applyMove, cpuMove, makeGame, scores } from '../half-the-kingdom/game.mjs';
import { decodeTurn, encodeTurn } from '../half-the-kingdom/correspondence.mjs';
import { createMemoryRoomStore } from '../half-the-kingdom/room-store.mjs';
import { handleRoomRequest } from '../half-the-kingdom/rooms.mjs';

// A turn link shared before the rules changed. The lone meadow connects four towns.
const originalLink = '1.n4nq.012b-01a-024b-0234a-01b-0123a-0b-0.9qt5qb';

test('old turn links retain their original province order, outcomes and shareable URLs', () => {
  const game = decodeTurn(originalLink);
  assert.equal(game.version, undefined);
  assert.deepEqual(game.cut, ['t04']);
  assert.deepEqual(scores(game), [4, 4]);
  assert.equal(encodeTurn(game), originalLink);
  const take = parcel => applyMove(game, 0, { type: 'choose', parcel });
  assert.deepEqual(scores(take(0)), [8, 6]);
  assert.deepEqual(scores(take(1)), [4, 4]);
  assert.equal(encodeTurn(take(0)), '1.n4nq.012b-01a-024b-0234a-01b-0123a-0b-0a.tuu1l2');
});

test('new links preserve the full board and score at every stage of a duel', () => {
  for (const seed of [6038, 'The King’s Valley']) {
    let game = makeGame(seed);
    assert.ok(game.tiles.some(tile => tile.city));
    assert.ok(game.tiles.some(tile => tile.port));
    for (let move = 0; move <= 16; move++) {
      const link = encodeTurn(game);
      assert.ok(link.startsWith('2.'));
      const received = decodeTurn(link);
      assert.deepEqual(received, game);
      if (move < 16) game = applyMove(received, activePlayer(received), cpuMove(received));
    }
    assert.equal(game.phase, 'finished');
    assert.deepEqual(game.history.at(-1).scores, scores(game));
  }
  assert.throws(() => decodeTurn('2' + originalLink.slice(1)), /invalid/);
  assert.throws(() => encodeTurn({ ...makeGame(1), version: 3 }), /invalid/);
});

test('an in-progress private room finishes under the old rules and rematches under the new ones', async () => {
  const store = createMemoryRoomStore();
  async function post(path, body = {}, token) {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    const response = await handleRoomRequest(new Request('https://example.org/api/rooms' + path, {
      method: 'POST', headers, body: JSON.stringify(body)
    }), store);
    assert.equal(response.status, path ? 200 : 201);
    return response.json();
  }
  const west = await post('');
  assert.equal(west.game.version, 2);
  const path = '/' + west.room;
  const east = await post(path + '/join');
  const stored = store.updateIfVersion(store.find(west.room), decodeTurn(originalLink), 0);
  const end = await post(path + '/move', {
    version: stored.version, action: { type: 'choose', parcel: 0 }
  }, west.token);
  assert.equal(end.status, 'finished');
  assert.deepEqual(scores(end.game), [8, 6]);
  assert.equal(end.game.version, undefined);
  const vote = await post(path + '/rematch', { version: end.version }, east.token);
  const next = await post(path + '/rematch', { version: vote.version }, west.token);
  assert.equal(next.status, 'playing');
  assert.equal(next.game.version, 2);
  // Normalise the mirrored centre row's -0 coordinates as the room transport does.
  assert.deepEqual(next.game, JSON.parse(JSON.stringify(makeGame(next.game.seed))));
});
