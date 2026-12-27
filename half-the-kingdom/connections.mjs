import { connectedTiles, pointsFor } from './game.mjs?v=2';

// Follow the same paths the rules use. Removing just the last province also
// reconstructs the previous position for a reloaded game or an incoming link.
export function connections(game) {
  if (!game.round) return [];
  const province = game.round - 1;
  const previous = { tiles: game.tiles.map(t =>
    t.province === province ? { ...t, owner: null } : t) };
  const byId = new Map(game.tiles.map(t => [t.id, t]));
  return [0, 1].map(player => {
    const old = new Set(connectedTiles(previous, player));
    const parent = new Map();
    const reached = connectedTiles(game, player, parent);
    const steps = new Map();
    const gains = [];
    let total = 0;
    for (const id of reached) {
      const tile = byId.get(id);
      if (old.has(id) || (!tile.port && !tile.town)) continue;
      const path = [];
      for (let to = id; parent.has(to); to = parent.get(to)) path.unshift(to);
      let bySea = false;
      for (const [depth, to] of path.entries()) {
        const from = parent.get(to);
        const a = byId.get(from), b = byId.get(to);
        const dq = a.q - b.q, dr = a.r - b.r;
        const sea = Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) > 1;
        if (sea) bySea = true;
        steps.set(to, { from, to, sea, depth });
      }
      const points = pointsFor(tile);
      total += points;
      gains.push({ id, points, bySea, depth: path.length, earlier: tile.province < province });
    }
    return { player, total, gains, steps: [...steps.values()] };
  });
}
