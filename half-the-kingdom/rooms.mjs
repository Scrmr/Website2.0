import { activePlayer, applyMove, makeGame } from './game.mjs';

const roomPath = /^\/api\/rooms(?:\/([0-9a-f]{24})(?:\/(join|move|rematch))?)?\/?$/;
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const maxBodyBytes = 4096;

class RoomError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

async function readObject(request) {
  if (Number(request.headers.get('Content-Length')) > maxBodyBytes) {
    throw new RoomError(413, 'This request is too large.');
  }
  const reader = request.body?.getReader();
  if (!reader) return {};
  const bytes = new Uint8Array(maxBodyBytes);
  let used = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (used + value.length > bytes.length) {
      await reader.cancel();
      throw new RoomError(413, 'This request is too large.');
    }
    bytes.set(value, used);
    used += value.length;
  }
  if (!used) return {};
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes.subarray(0, used)));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // Malformed JSON and non-object JSON have the same client-facing error.
  }
  throw new RoomError(400, 'Expected a JSON object.');
}

async function digest(value) {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function getRequestKey(body) {
  if (body.requestKey === undefined) return crypto.randomUUID();
  if (typeof body.requestKey !== 'string' || !uuidV4.test(body.requestKey)) {
    throw new RoomError(400, 'This request key is invalid.');
  }
  return body.requestKey.toLowerCase();
}

async function credentialsFor(room, seat, requestKey) {
  const token = await digest('kingdom/seat/' + room + '/' + seat + '/' + requestKey);
  return { token, hash: await digest('kingdom/auth/' + token) };
}

function newGame() {
  return makeGame(crypto.getRandomValues(new Uint32Array(1))[0]);
}

function externalState(row, seat) {
  const game = row.game;
  const status = !row.eastHash ? 'waiting' : game.phase === 'finished' ? 'finished' : 'playing';
  return {
    room: row.id, seat, version: row.version, game, status,
    rematchVotes: [Boolean(row.rematchBits & 1), Boolean(row.rematchBits & 2)],
  };
}

async function findRoom(store, room) {
  const row = await store.find(room);
  if (!row) throw new RoomError(404, 'This game room could not be found.');
  return row;
}

async function create(store, body) {
  const key = getRequestKey(body);
  const room = (await digest('kingdom/room/' + key)).slice(0, 24);
  const { token, hash } = await credentialsFor(room, 0, key);
  const inserted = await store.createIfAbsent({ id: room, westHash: hash, eastHash: null, version: 0, game: newGame(), rematchBits: 0 });
  const row = inserted || await findRoom(store, room);
  if (row.westHash !== hash) throw new RoomError(409, 'Please create a new room.');
  return json({ ...externalState(row, 0), token }, inserted ? 201 : 200);
}

async function join(store, room, body) {
  const key = getRequestKey(body);
  const { token, hash } = await credentialsFor(room, 1, key);
  // Exactly one visitor can claim the second seat, even with simultaneous joins.
  const original = await findRoom(store, room);
  const joined = original.eastHash ? original : await store.claimSeat(original, hash);
  const row = joined || await findRoom(store, room);
  if (row.eastHash !== hash) throw new RoomError(409, 'Both seats in this room are taken.');
  return json({ ...externalState(row, 1), token });
}

function readSeatToken(request) {
  const token = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.get('Authorization') || '');
  if (!token) throw new RoomError(401, 'Open this room in the browser where you joined.');
  return token[1];
}

async function identifySeat(token, row) {
  const hash = await digest('kingdom/auth/' + token);
  if (hash === row.westHash) return 0;
  if (hash === row.eastHash) return 1;
  throw new RoomError(403, 'This browser does not hold a seat in this game.');
}

function stale() {
  return new RoomError(409, 'The game has changed. Refresh the board and try again.');
}

async function advance(store, row, seat, kind, body) {
  if (!Number.isSafeInteger(body.version) || body.version < 0) {
    throw new RoomError(400, 'A valid board version is required.');
  }
  if (row.version !== body.version) throw stale();
  if (!row.eastHash) throw new RoomError(409, 'Your opponent has not joined yet.');
  let game = row.game;
  let votes = row.rematchBits;
  if (kind === 'rematch') {
    if (game.phase !== 'finished') throw new RoomError(409, 'Finish this match before a rematch.');
    if (votes & (1 << seat)) return json(externalState(row, seat));
    votes |= 1 << seat;
    if (votes === 3) {
      game = newGame();
      votes = 0;
    }
  } else {
    if (game.phase === 'finished') throw new RoomError(409, 'This game has finished.');
    if (activePlayer(game) !== seat) throw new RoomError(409, 'It is your opponent’s turn.');
    const action = body.action;
    if (!action || typeof action !== 'object' ||
        (action.type !== 'split' && action.type !== 'choose')) {
      throw new RoomError(400, 'Choose a valid move.');
    }
    try {
      game = applyMove(game, seat, action);
    } catch {
      const message = game.phase === 'choose'
        ? 'Choose one of the two parcels on the board.'
        : 'Draw a border that leaves two connected, nonempty parcels.';
      throw new RoomError(422, message);
    }
  }
  const updated = await store.updateIfVersion(row, game, votes);
  if (!updated) throw stale();
  return json(externalState(updated, seat));
}

export async function handleRoomRequest(request, store) {
  try {
    const route = roomPath.exec(new URL(request.url).pathname);
    if (!route) throw new RoomError(404, 'Room endpoint not found.');
    const [, room, kind] = route;
    const method = room && !kind ? 'GET' : 'POST';
    if (request.method !== method) {
      const response = json({ error: 'This method is not supported.' }, 405);
      response.headers.set('Allow', method);
      return response;
    }
    if (!room) return await create(store, await readObject(request));
    if (kind === 'join') return await join(store, room, await readObject(request));
    const token = readSeatToken(request);
    const row = await findRoom(store, room);
    const seat = await identifySeat(token, row);
    if (!kind) return json(externalState(row, seat));
    return await advance(store, row, seat, kind, await readObject(request));
  } catch (error) {
    if (error instanceof RoomError) return json({ error: error.message }, error.status);
    console.error(error.name === 'RoomStoreUnavailable' ? error.message : 'Kingdom room processing failed.');
    return json({ error: 'The game service could not load your room. Please try again.' }, 503);
  }
}
