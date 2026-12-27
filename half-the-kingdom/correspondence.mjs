import { activePlayer, applyMove, makeGame } from './game.mjs?v=2';

const MAX_ROUNDS = 8;
const MAX_PAYLOAD = 200;
const MAX_SEED_BYTES = 72;

function invalidLink() {
  return new Error('This turn link is incomplete or invalid. Ask your friend to copy it again.');
}

function writeSeed(seed) {
  if (Number.isSafeInteger(seed)) return 'n' + seed.toString(36);
  if (typeof seed !== 'string') throw invalidLink();
  const bytes = new TextEncoder().encode(seed);
  if (bytes.length > MAX_SEED_BYTES || new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== seed) throw invalidLink();
  return 's' + btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function readSeed(value) {
  let seed;
  if (/^n-?[0-9a-z]{1,11}$/.test(value)) {
    seed = Number.parseInt(value.slice(1), 36);
  } else if (/^s[A-Za-z0-9_-]{0,96}$/.test(value)) {
    const binary = atob(value.slice(1).replaceAll('-', '+').replaceAll('_', '/'));
    seed = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
  } else {
    throw invalidLink();
  }
  if (writeSeed(seed) !== value) throw invalidLink();
  return seed;
}

// Detect accidental edits or truncation when links are copied through chat.
function checksum(text) {
  let value = 2166136261;
  for (const ch of text) value = Math.imul(value ^ ch.charCodeAt(0), 16777619);
  return (value >>> 0).toString(36);
}

function provinceIds(game) {
  return game.tiles.filter(tile => tile.province === game.round).map(tile => tile.id);
}

// A province record is the ordered indices of Parcel I followed by a or b for
// the parcel taken. Only the last record may end before the choice has been made.
export function encodeTurn(game) {
  // Games already in progress before cities and ports have no version field.
  // The same seed must always replay with the original province order.
  const version = game.version ?? 1;
  if (version !== 1 && version !== 2) throw invalidLink();
  const seed = writeSeed(game.seed);
  if (!Array.isArray(game.history) || game.history.length > MAX_ROUNDS) throw invalidLink();
  let replay = makeGame(game.seed, version);
  const records = [];
  function writeCut(cut) {
    if (!Array.isArray(cut) || cut.length < 1 || cut.length > 4) throw invalidLink();
    const ids = provinceIds(replay);
    replay = applyMove(replay, activePlayer(replay), { type: 'split', tiles: cut });
    return cut.map(tileId => ids.indexOf(tileId)).join('');
  }
  for (const turn of game.history) {
    const positions = writeCut(turn.cut);
    replay = applyMove(replay, activePlayer(replay), { type: 'choose', parcel: turn.choice });
    records.push(positions + (turn.choice === 0 ? 'a' : 'b'));
  }
  if (game.phase === 'choose') records.push(writeCut(game.cut));
  if (game.round !== replay.round || game.phase !== replay.phase) throw invalidLink();
  const body = version + '.' + seed + '.' + records.join('-');
  return body + '.' + checksum(body);
}

export function decodeTurn(payload) {
  try {
    if (typeof payload !== 'string' || !payload.length || payload.length > MAX_PAYLOAD) throw invalidLink();
    const parts = payload.split('.');
    if (parts.length !== 4 || !['1', '2'].includes(parts[0]) || checksum(parts.slice(0, 3).join('.')) !== parts[3]) throw invalidLink();
    const records = parts[2] ? parts[2].split('-') : [];
    if (records.length > MAX_ROUNDS) throw invalidLink();
    let game = makeGame(readSeed(parts[1]), Number(parts[0]));
    for (const [index, record] of records.entries()) {
      const match = /^([0-4]{1,4})([ab]?)$/.exec(record);
      if (!match || (!match[2] && index !== records.length - 1)) throw invalidLink();
      const ids = provinceIds(game);
      const tiles = Array.from(match[1], position => ids[Number(position)]);
      game = applyMove(game, activePlayer(game), { type: 'split', tiles });
      if (match[2]) {
        game = applyMove(game, activePlayer(game), { type: 'choose', parcel: match[2] === 'a' ? 0 : 1 });
      }
    }
    return game;
  } catch {
    throw invalidLink();
  }
}
