/* A province is divided into two connected parcels. The chooser claims one and
   the mapmaker receives the other. All exported rules work on plain JSON. */

const directions = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const westRows = [
  { r: -2, x: -4, land: "BBB" },
  { r: -1, x: -7, land: "AABDD" },
  { r: 0, x: -8, land: "AKBCD" },
  { r: 1, x: -9, land: "AACCD" },
  { r: 2, x: -4, land: "CCD" }
];

// x is twice the on-screen horizontal coordinate. A half-turn about x=1
// creates equal routes to both capitals without a seam down the valley.
const layout = [];
for (const { r, x, land } of westRows) {
  Array.from(land).forEach((region, col) => {
    const position = x + col * 2;
    layout.push({ q: (position - r) / 2, r, region, side: 0 });
    layout.push({ q: (2 - position + r) / 2, r: -r, region, side: 1 });
  });
}
layout.sort((a, b) => a.r - b.r || a.q - b.q);
const coordinateKey = (q, r) => q + "," + r;
const lookup = new Map(layout.map((tile, i) => [coordinateKey(tile.q, tile.r), i]));
const neighbors = layout.map(({ q, r }) =>
  directions.map(([dq, dr]) => lookup.get(coordinateKey(q + dq, r + dr))).filter(i => i !== undefined)
);
const capitals = [0, 1].map(side => layout.findIndex(t => t.side === side && t.region === "K"));
const ids = layout.map((_, i) => "t" + String(i + 1).padStart(2, "0"));
const indexOfId = new Map(ids.map((id, index) => [id, index]));

function seededRandom(seed) {
  let state = 2166136261;
  for (const char of String(seed)) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state += 0x6D2B79F5;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, random) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Preserve the seed's original geography. Leave one approach to a capital
// open until after both central provinces have been divided.
const schedule = [0, 1, 2, 3, 5, 7, 6, 4];

function placeLandmarks(tiles, order, random) {
  function pair(region, eligible, feature) {
    const choices = layout.flatMap((t, i) =>
      t.side === 0 && t.region === region && eligible(tiles[i], i) ? [i] : []);
    const i = choices[Math.floor(random() * choices.length)];
    const { q, r } = layout[i];
    for (const j of [i, lookup.get(coordinateKey(1 - q, -r))]) {
      tiles[j][feature] = true;
      tiles[j].terrain = 'plain';
    }
  }
  // Each house has the same opportunities. Ports occupy empty coastal
  // hexes only. Each of these three regions has at least three coast hexes.
  for (const region of [order[2], 'D']) pair(region, t => t.town, 'city');
  for (const region of ['A', 'B', 'C']) {
    pair(region, (t, i) => !t.town && neighbors[i].length < 6, 'port');
  }
}

export function makeGame(seed = Math.floor(Math.random() * 0x100000000), version = 2) {
  if (version !== 1 && version !== 2) throw new Error('Unknown kingdom rules.');
  const random = seededRandom(seed);
  const order = ["A", ...shuffle(["B", "C"], random), "D"];
  const leftFirst = random() < 0.5 ? 0 : 1;
  const province = new Map();
  order.forEach((region, i) => {
    const firstSide = (leftFirst + i) % 2;
    province.set(region + firstSide, 2 * i);
    province.set(region + (1 - firstSide), 2 * i + 1);
  });

  const townLocations = new Set();
  for (const region of order) {
    const candidates = layout.filter(t => t.region === region && t.side === 0);
    for (const tile of shuffle(candidates, random).slice(0, 2)) {
      townLocations.add(coordinateKey(tile.q, tile.r));
      townLocations.add(coordinateKey(1 - tile.q, -tile.r));
    }
  }
  const tiles = layout.map(({ q, r, region, side }, index) => {
    const capital = region === "K" ? side : null;
    const town = townLocations.has(coordinateKey(q, r));
    const terrainRoll = random();
    return {
      id: ids[index], q, r, province: capital === null ? province.get(region + side) : -1,
      capital, town, terrain: town || capital !== null || terrainRoll < 0.42 ? "plain" : terrainRoll < 0.79 ? "forest" : "hill",
      owner: capital
    };
  });
  const game = { seed, tiles, round: 0, phase: "split", cut: null, history: [] };
  if (version === 2) {
    game.version = 2;
    for (const tile of tiles) tile.province = schedule.indexOf(tile.province);
    placeLandmarks(tiles, order, random);
  }
  return game;
}

export function activePlayer(game) {
  if (game.phase === "finished") return -1;
  return game.phase === "choose" ? 1 - game.round % 2 : game.round % 2;
}

function reachable(start, allowed, tiles, parents) {
  const visited = new Set([start]);
  const queue = [start];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    // Only supply routes can cross water. A border must always be contiguous on land.
    const edges = tiles?.[current].port ? portEdges(tiles, current) : neighbors[current];
    for (const neighbor of edges) {
      if (!visited.has(neighbor) && allowed(neighbor)) {
        if (parents) parents.set(ids[neighbor], ids[current]);
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return visited;
}

function portEdges(tiles, current) {
  const edges = neighbors[current].slice();
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i].port && i !== current && !edges.includes(i)) edges.push(i);
  }
  return edges;
}

export function connectedTiles(game, player, parents) {
  if (player !== 0 && player !== 1) return [];
  return Array.from(reachable(capitals[player], index => game.tiles[index].owner === player, game.tiles, parents), index => ids[index]);
}

export const pointsFor = tile => tile.city ? 2 : tile.town ? 1 : 0;

export function scores(game) {
  return [0, 1].map(player => {
    const connected = reachable(capitals[player], index => game.tiles[index].owner === player, game.tiles);
    let score = 0;
    for (const index of connected) score += pointsFor(game.tiles[index]);
    return score;
  });
}

function provinceIndices(game) {
  return game.tiles.flatMap((tile, i) => tile.province === game.round ? [i] : []);
}

function bothConnected(province, parcel) {
  const first = province.filter(i => parcel.has(i));
  const second = province.filter(i => !parcel.has(i));
  if (!first.length || !second.length) return false;
  const remainder = new Set(second);
  return reachable(first[0], i => parcel.has(i)).size === first.length &&
    reachable(second[0], i => remainder.has(i)).size === second.length;
}

export function validSplit(game, tileIds) {
  if (game.phase !== "split" || !Array.isArray(tileIds) || tileIds.length < 1 || tileIds.length > 4) return false;
  const province = provinceIndices(game);
  const parcel = new Set(tileIds.map(id => indexOfId.get(id)));
  return parcel.size === tileIds.length && Array.from(parcel).every(i => province.includes(i)) && bothConnected(province, parcel);
}

export function legalSplits(game) {
  if (game.phase !== "split") return [];
  const province = provinceIndices(game);
  const results = [];
  // Requiring the first cell in the first parcel removes mirrored duplicates.
  for (let mask = 1; mask < (1 << province.length) - 1; mask += 2) {
    const parcel = province.filter((_, i) => mask & (1 << i));
    if (bothConnected(province, new Set(parcel))) results.push(parcel.map(i => ids[i]));
  }
  return results;
}

export function applyMove(game, player, action) {
  if (game.phase === "finished") throw new Error("This match has ended.");
  if (player !== activePlayer(game)) throw new Error("It is your opponent’s turn.");
  if (game.phase === "split") {
    if (action?.type !== "split" || !validSplit(game, action.tiles)) {
      throw new Error("Both parcels must be nonempty and connected along hex edges.");
    }
    return { ...game, phase: "choose", cut: action.tiles.slice() };
  }
  if (action?.type !== "choose" || (action.parcel !== 0 && action.parcel !== 1)) {
    throw new Error("Choose one of the two parcels.");
  }
  const tiles = game.tiles.map(tile => {
    if (tile.province !== game.round) return tile;
    const parcel = game.cut.includes(tile.id) ? 0 : 1;
    return { ...tile, owner: parcel === action.parcel ? player : 1 - player };
  });
  const round = game.round + 1;
  const next = { ...game, tiles, round, cut: null, phase: round === 8 ? "finished" : "split" };
  const entry = { round: game.round, mapper: 1 - player, chooser: player, cut: game.cut.slice(), choice: action.parcel, scores: scores(next) };
  next.history = [...game.history, entry];
  return next;
}

// Shortest paths measure how many still-neutral hexes must be claimed before
// a town can score. Enemy land is impassable. A claim can change distant towns.
function distances(tiles, player) {
  const distance = Array(tiles.length).fill(Infinity);
  const queue = [capitals[player]];
  distance[queue[0]] = 0;
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    for (const neighbor of tiles[current].port ? portEdges(tiles, current) : neighbors[current]) {
      const owner = tiles[neighbor].owner;
      if (owner === 1 - player) continue;
      const cost = distance[current] + Number(owner === null);
      if (cost < distance[neighbor]) {
        distance[neighbor] = cost;
        queue.push(neighbor);
      }
    }
  }
  return distance;
}

function evaluate(game, player) {
  const distance = [distances(game.tiles, 0), distances(game.tiles, 1)];
  const totals = [0, 0];
  for (const [index, tile] of game.tiles.entries()) {
    if (!tile.town) continue;
    for (const side of [0, 1]) {
      const steps = distance[side][index];
      if (!Number.isFinite(steps)) continue;
      if (tile.owner === side) {
        totals[side] += pointsFor(tile) * (steps === 0 ? 12 : 6 / (1 + steps));
      } else if (tile.owner === null) {
        totals[side] += pointsFor(tile) * 3 / (1 + steps);
      }
    }
  }
  return totals[player] - totals[1 - player];
}

function possibleChoices(game) {
  const chooser = activePlayer(game);
  return [0, 1].map(parcel => {
    const action = { type: "choose", parcel };
    return { action, state: applyMove(game, chooser, action) };
  });
}

function bestSplit(game, player) {
  let best = { value: -Infinity, action: null };
  for (const tiles of legalSplits(game)) {
    const action = { type: "split", tiles };
    const proposed = applyMove(game, player, action);
    const value = Math.min(...possibleChoices(proposed).map(({ state }) => evaluate(state, player)));
    if (value > best.value) best = { value, action };
  }
  return best;
}

export function cpuMove(game) {
  const player = activePlayer(game);
  if (player === -1) throw new Error("This match has ended.");
  if (game.phase === "split") return bestSplit(game, player).action;
  let best = { value: -Infinity, action: null };
  for (const { action, state } of possibleChoices(game)) {
    // The chooser draws the next border. Compare both claims with that
    // advantage in mind, including the opponent's stronger response.
    const value = state.phase === "finished" ? evaluate(state, player) : bestSplit(state, player).value;
    if (value > best.value) best = { value, action };
  }
  return best.action;
}
