import assert from 'node:assert/strict';
import { activePlayer, cpuMove, scores } from '../half-the-kingdom/game.mjs';

export async function verifyKingdom(base) {
  const root = new URL('/api/half-the-kingdom/rooms', base);
  async function call(suffix, body, token, expected) {
    const headers = { Origin: 'https://ignasz.uk' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    const result = await fetch(root.href + suffix, {
      method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(result.status, expected, 'Half the Kingdom endpoint ' + (suffix ? suffix.split('/').pop() || 'read' : 'create'));
    return result.json();
  }
  const west = await call('', {}, null, 201);
  const route = '/' + west.room;
  const east = await call(route + '/join', {}, null, 200);
  const seats = [west.token, east.token];
  let state = east;
  for (let i = 0; i < 16; i++) {
    const seat = activePlayer(state.game);
    const action = cpuMove(state.game);
    state = await call(route + '/move', { version: state.version, action }, seats[seat], 200);
    const opponent = await call(route, undefined, seats[1 - seat], 200);
    assert.equal(state.version, opponent.version);
    assert.deepEqual(state.game, opponent.game);
  }
  assert.equal(state.status, 'finished');
  assert.equal(state.game.history.length, 8);
  console.log('Half the Kingdom: both seats completed eight provinces. Final score ' + scores(state.game).join('–'));
}
