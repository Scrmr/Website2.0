import { connectedTiles } from './game.mjs?v=2';

const HEX_RADIUS = 34;
const ROOT_THREE = Math.sqrt(3);
const TAU = 2 * Math.PI;
const instances = new WeakMap();
let instanceNumber = 0;

function number(value) {
  return Number(value.toFixed(2));
}

function point(x, y) {
  return [number(x), number(y)];
}

function centre(tile) {
  return [HEX_RADIUS * ROOT_THREE * (tile.q + tile.r / 2), HEX_RADIUS * 1.5 * tile.r];
}

function corners([x, y]) {
  return Array.from({ length: 6 }, (_, i) => {
    const angle = (i / 6 - 0.25) * TAU;
    return point(x + HEX_RADIUS * Math.cos(angle), y + HEX_RADIUS * Math.sin(angle));
  });
}

function featureEdges(cells) {
  const edges = new Map();
  for (const { vertices } of cells) {
    vertices.forEach((a, i) => {
      const b = vertices[(i + 1) % 6];
      const key = [a.join(','), b.join(',')].sort().join(':');
      if (edges.has(key)) edges.delete(key);
      else edges.set(key, { a, b });
    });
  }
  return edges.values();
}

// Join adjacent border edges so joins and dash lengths stay continuous around a province.
function perimeter(cells, irregular = false) {
  const remaining = new Map();
  for (const edge of featureEdges(cells)) {
    const key = edge.a.join(',');
    if (!remaining.has(key)) remaining.set(key, []);
    remaining.get(key).push(edge);
  }
  let path = '';
  while (remaining.size) {
    const start = remaining.keys().next().value;
    let cursor = start;
    path += 'M' + start;
    do {
      const next = remaining.get(cursor);
      if (!next) break;
      const { a, b } = next.pop();
      if (!next.length) remaining.delete(cursor);
      if (irregular) {
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const phase = Math.sin(a[0] * 2.41 + b[1] * 1.73);
        for (let k = 1; k < 8; k++) {
          const t = k / 8;
          const bump = (2.8 + Math.sin(phase * 13 + k * 2.8) * 1.8) * Math.sin(t * Math.PI);
          path += 'L' + point(a[0] + dx * t + dy / HEX_RADIUS * bump, a[1] + dy * t - dx / HEX_RADIUS * bump);
        }
      }
      path += 'L' + b;
      cursor = b.join(',');
    } while (cursor !== start);
    path += 'Z';
  }
  return path;
}

function art(id) {
  // Each little engraving has a light-facing side, a shaded side, and a few ink cuts.
  return `
    <pattern id="${id}-paper" width="43" height="35" patternUnits="userSpaceOnUse"><path d="M2 7l1.1-.2m13 6l1.6-.2m12-9l1.5.2m7 24l1-.3M10 29l2 .2m12-6l.7-.1" stroke="#706547" opacity=".29" stroke-width=".6" stroke-linecap="round"/></pattern>
    <pattern id="${id}-sea" width="98" height="59" patternUnits="userSpaceOnUse"><g fill="none" stroke="#587e78" opacity=".32" stroke-width=".8" stroke-linecap="round"><path d="M6 14q3 1.6 6 0t6 0m3 .2 2-.1M58 42q3 1.3 6-.1t5 0m3-.1h3"/><path d="M12 17q2 .7 4 .1m47 28 4-.1" opacity=".65"/></g></pattern>
    <pattern id="${id}-hatch" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M-1 1l2-2M0 6l6-6M5 7l2-2" fill="none" stroke="#356861" opacity=".45" stroke-width=".95"/></pattern>
    <pattern id="${id}-dots" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".85" fill="#9a682b" opacity=".48"/></pattern>
    <linearGradient id="${id}-water" x1=".08" y1="0" x2=".86" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#c7d4ba"/><stop offset=".43" stop-color="#b8cdb9"/><stop offset=".76" stop-color="#a8c4b6"/><stop offset="1" stop-color="#b8cbaf"/></linearGradient>
    <radialGradient id="${id}-light"><stop stop-color="#fcf2cd" stop-opacity=".28"/><stop offset="1" stop-color="#fcf2cd" stop-opacity="0"/></radialGradient>
    <g id="${id}-fir" stroke="#425b45" stroke-width=".85" stroke-linejoin="round" stroke-linecap="round">
      <path d="M-.8 0v3.2l2.1-.3L.8-.2" fill="#745c3d"/><path d="M0-14.5-3.2-8.6l1.4-.3-3.1 5.1 1.8-.6L-6 .3Q-1 2.6 5.6 0L3-4.2l1.7.5-3.1-5 1.4.4Z" fill="#a4ad80"/><path d="M0-13.4.1-7.4l1.1-.3L0-4.1l1.5-.5L.2 1Q3.5 1.2 5.6 0L3-4.2l1.7.5-3.1-5 1.4.4Z" fill="#647c5c" stroke="none"/><path d="m-2.4-4.2 2 .2m-3.6 2.7 2 .2m4.2-5.8 1 .3" fill="none" stroke-width=".55"/>
    </g>
    <g id="${id}-woods"><path d="M-18.8 8.7q11 4.5 34.3 1.1m-31 1.4q7 2 12.8 1.7m8.2.3 5.6-.7" fill="none" stroke="#827b59" stroke-width=".7" opacity=".7"/><use href="#${id}-fir" transform="translate(-13 3) scale(.8)"/><use href="#${id}-fir" transform="translate(1 -1) scale(.94)"/><use href="#${id}-fir" transform="translate(12 5) scale(.91)"/><use href="#${id}-fir" transform="translate(-5 8.5) scale(1.03)"/></g>
    <g id="${id}-mountains" stroke="#705f49" stroke-linecap="round" stroke-linejoin="round">
      <path d="M-21 9q5.9-6.4 9-13l3-4.3 3.5 6.1 4 5.8L5 9.8" fill="#c9b794" stroke-width="1"/>
      <path d="m-9-8.3 1.3 7.6 1.6-.5-.2 3.1 4.9 7.1 6.4.8-6.5-5.4-5.2-7.1Z" fill="#a39370" stroke="none"/>
      <path d="M-14.5 10.5-9 5.4-2-7.4l3.5-5.8 3.2-4.4 2.2 4.4 4.3 5.8 3.7 7.6L21 9.8l-6.5.8-5.8-.6-4 1-3-.6-8.9 1.3Z" fill="#d8c9a7" stroke-width="1.15"/>
      <path d="M4.7-17.1 4.2-8l2.2 1.5-1 2.5 3.4 4.2 1.8 5.2 3.9 4.8 6.3-.6L15 .3l-3.7-7.7-4.3-5.8Z" fill="#ab9874" stroke="none"/>
      <g fill="none" stroke-width=".75"><path d="m-2.1-6.1 2.4.4L2-8.2l2.3.2 1.4-2.6 2.9 1.7m-16.5 12 2.8-3.6m-4 7.1 4.3-5m3.3 3.7 4.2-6.1m-3.1 8 2.1-2.8m7.9-3.5 3.7 5.1m-2.7-1 3.7 4.5m-.4-8.3 3.3 4.8m-5.5-9.4 1.8 2.3M-19.5 12.1l4 .1m3 .8 7.1.1m12.8-.8 6.3-.2"/></g>
    </g>
    <g id="${id}-grass" fill="none" stroke="#7e8158" stroke-width=".83" stroke-linecap="round" stroke-linejoin="round"><path d="m-10 3-2-2m3 2-.5-4m1 3.7 1.6-2.5M8-2l-1.9-2.1m3 2.1.7-3.4m1 3.1 1.7-1.3M-15 6h3m7-3 2-.2m12 4 3-.1"/><path d="M-14 7.5q2 .4 3 0m13-11h2.4" opacity=".5"/></g>
    <g id="${id}-town" stroke="#69573e" stroke-linejoin="round" stroke-linecap="round">
      <path d="M-18.5 10q8-5 18-4.5t17.9 2q-4.1 5.5-18.1 6.1t-17.8-3.6Z" fill="#aca17a" opacity=".44" stroke="none"/>
      <g stroke-width=".95"><path d="M-14 2.2-8 5l.1 6-6.2-2.5Z" fill="#f1d8a1"/><path d="m-8 5 5.8-2.1v6.4l-5.8 1.9Z" fill="#c0a77c"/><path d="m-16 2.4 4.9-6 5.9 2.4L-8 5.1Z" fill="#ae714f"/><path d="m-8 5.1 2.8-6.3 4.7 4-2.2.7-2.5-3.2Z" fill="#8f5f45"/>
      <path d="M-.7-6.1 4-8.4l3.7 2.2.1 12.6-4 1.6L-.6 6.3Z" fill="#e9d2a6"/><path d="m4-8.4 3.7 2.2.1 12.6-4 1.6Z" fill="#b6a27d"/><path d="M-2-5.4 3.8-16l5.4 10.5-5.7 1.8Z" fill="#a16d4e"/><path d="m3.8-16 5.4 10.5-5.7 1.8Z" fill="#805943"/>
      <path d="m2.7 4.3 5.9 2.1v5.4l-6-1.9Z" fill="#f1dfb4"/><path d="m8.6 6.4 6.1-2.7v5.5l-6.1 2.6Z" fill="#c0a980"/><path d="m1.3 4.4 4.7-5.7 5.8 2.2-3.3 5.7Z" fill="#b97d51"/><path d="m8.5 6.6 3.3-5.7 4.7 3.1-2 .8-2.3-2.2Z" fill="#986548"/></g>
      <path d="M.8-1.3v-1.4q.6-1.2 1.2 0v1.8Zm4.3-1v-1q.6-1.4 1.3-.1v.7ZM-12.2 7.7V5.9m2.1 2.9V7m13.9.4v1.8m6.6-1.1 1.1-.6v1.4l-1.1.5Z" fill="#625640" stroke-width=".7"/><path d="M-17 12.2q4 1.3 8.3 1.5m3.3.8 5.4-.2m10.5-1.9 5.1-1.5" fill="none" stroke-width=".65"/>
    </g>
    <g id="${id}-city" stroke="#624924" stroke-linejoin="round" stroke-linecap="round">
      <ellipse cy="10" rx="21" ry="5" fill="#a18755" opacity=".45" stroke="none"/>
      <path d="M-15 9V-6L0-12 15-6V9Z" fill="#f4dda3"/>
      <path d="M0-12 15-6V9H0Z" fill="#bc9357"/>
      <path d="M-18-4-13-13-8-5 0-17 8-5 13-13 18-4 0 2Z" fill="#b97523"/>
      <path d="M-6 5V-12H6V5Z" fill="#fae5a1"/><path d="M2-13 6-12V5H2Z" fill="#cc994d"/>
      <path d="M-8-11Q-8-17-2-20L0-24 2-20Q8-17 8-11L1-9Z" fill="#f4bf45" stroke-width="1.4"/>
      <path d="M0-22Q5-17 3-10L8-11Q8-16 0-22" fill="#b97321" stroke="none"/>
      <path d="M-4-13Q-4-16-2-17" stroke="#fff6b9" stroke-width="1.7" fill="none"/>
      <path d="M-2-3V-6Q0-10 2-6V-3ZM-12-1V-4M12-1V-4" stroke-width="1.5" fill="#654522"/>
      <path d="M-20-2-15 1-10-1V3L-4 5V1H4V5L10 3V-1L15 1 20-2V9L3 14H-3L-20 9Z" fill="#efd08d" stroke-width="1.35"/>
      <path d="M4 5 10 3V-1L15 1 20-2V9L4 14Z" fill="#b6874e"/>
      <path d="M-3 14V9Q0 4 3 9V14ZM-15 4V7M-10 6V8M10 6V8M15 4V7" fill="#704a28" stroke-width="1.35"/>
    </g>
    <g id="${id}-port" stroke="#254d5a" stroke-linejoin="round" stroke-linecap="round">
      <path d="M-19 8Q-14 12-9 8T1 8T11 8T21 8L15 14H-12Z" fill="#87b1ad" stroke="none"/>
      <path d="M-2 5V-20L9-17-2-14" stroke-width="1.5" fill="#b85934"/>
      <path d="M-5-14-18 2-5 0ZM0-13Q12-10 16 0Q8-2 0 2Q4-5 0-13Z" fill="#fff6d9" stroke-width="1.5"/>
      <path d="M4-10Q8-6 8-2L14-1Q10-7 4-10ZM-7-9-14 0-7-1Z" fill="#b3c9c2" stroke="none"/>
      <path d="M-20 3Q-1 7 19 2L12 10H-13Z" fill="#376174" stroke-width="1.3"/>
      <path d="M-13 6Q-3 8 11 6" stroke="#eec478" fill="none"/>
      <path d="M-21 11Q-17 14-11 11T-1 11T9 11T19 11M-13 15Q-10 16-7 15M1 15Q5 17 9 15" fill="none" stroke-width="1.45"/>
    </g>
    <g id="${id}-castle" stroke="#624f3a" stroke-linecap="round" stroke-linejoin="round">
      <path d="M-22 12q5-6.7 18.9-6.2t23.8 2.8q1 4.8-14.5 8.8-16.5.8-28.2-5.4Z" fill="#a29872" opacity=".55" stroke="none"/>
      <g stroke-width="1"><path d="M-6-10.3 2.2-13l6.2 3v15L2.2 8.4-6 5.5Z" fill="#f4e0b4"/><path d="M2.2-13 8.4-10v15L2.2 8.4Z" fill="#bbac85"/><path d="m-7.8-10.9 9.5-11.5 8.9 12.2-8.5 2.5Z" fill="currentColor"/><path d="m1.7-22.4 8.9 12.2L2-7.7Z" fill="#3d4a3f" opacity=".35" stroke="none"/>
      <path d="M-13.5-5-9.1-6l3.8 1.5.2 12.6-4.4 1.5-4-2Z" fill="#e6d3a8"/><path d="m-9.1-6 3.8 1.5.2 12.6-4.4 1.5Z" fill="#b5a27e"/><path d="m-15-4.9 5.8-9.2 5.5 9.6-5.7 1.2Z" fill="currentColor"/>
      <path d="m-17 2.3 2.7-1.1v2l2.3.7V2l2.2.7v2.1l2.3.8V3.4l2.7.9v9.5l-12.2-4.6Z" fill="#eed9ab"/>
      <path d="m-5 8.1 4.6-1.5V4.8l2.8-.9v1.9l3-.9V2.8l2.8-1v2.1l3.3-1.1v8.6L-5 16.7Z" fill="#caba91"/><path d="M1.2 14.5v-4.3q1-3.6 3.2-2.2v5.4Z" fill="#564e3d"/>
      <path d="m-18-1.5 2.4-.6v1.9l1.8.7v-1.8l2.2.6V11l-3.1 1-3.3-1.6Z" fill="#e9d5aa"/><path d="m-14.7.5 3.1-1.2V11l-3.1 1Z" fill="#b5a27d"/>
      <path d="m8.4-4.5 4.1-1.2 3.8 1.8v14.4l-4.4 1.4-3.5-2Z" fill="#e9d4a5"/><path d="m12.5-5.7 3.8 1.8v14.4l-4.4 1.4Z" fill="#b3a17b"/><path d="m6.9-4.3 5.6-9.3 5.4 10-6.2 1.4Z" fill="currentColor"/>
      <path d="M1.7-22.6V-29m.2.1q4.2 2.1 8.4.2L7.5-26l2.3 1.7q-4.4 1.8-7.8-.9" fill="currentColor" stroke-width=".95"/></g>
      <path d="M-3.3-2.3v-2.8q.65-1.7 1.4-.2v3.2Zm7.5-1.6v-1.9q.8-1.9 1.4-.5v1.9ZM-11 .6V-1m23.9 1v2.7m-2 .3v1.5m-25.4.6 1.2.3m3.5 3 .9.2M-8 10l1.2.3m-9.9 3.1 4.7 1.5m1.8 1.2 6 1.3m9.5-.2 4.4-1.2" stroke-width=".75" fill="#625941"/>
    </g>
    <g id="${id}-boat" stroke="#54766b" stroke-linejoin="round" stroke-linecap="round" fill="none">
      <path d="M-12 5q9 2.5 24-1.5l-4.4 4Q-.5 9.8-7 7.5Z" fill="#839786" stroke-width=".8"/><path d="M.3 5V-11m.3 1q6 4 7.8 10.8Q5.4 1.2 1.9 2.9Z" fill="#e1ddc0" stroke-width=".8"/><path d="M-1.1-7.4-8.7 3.3l7.2-.9Zm1.5-4.4 4.8 1.3-4.7.4" fill="#e2dfbf" stroke-width=".8"/><path d="M-13 11q2 1 4 .1m4.8.4q4 .8 8-.6m4.7-.5 3.2-.4" stroke-width=".7"/></g>
    <g id="${id}-compass" stroke="#556e5d" stroke-linejoin="round">
      <circle r="15" fill="none" stroke-width=".7"/><circle r="12.7" fill="none" stroke-width=".6" stroke-dasharray=".7 2.4"/>
      ${Array.from({ length: 4 }, (_, i) => `<g transform="rotate(${i * 90})"><path d="M0-21 3.5-2.8 0 0Z" fill="#586f5b" stroke-width=".7"/><path d="M0-21-3.5-2.8 0 0Z" fill="#d8d8b6" stroke-width=".7"/><path d="M-10.8-10.8-4.3-2.4-2.4-4.3Z" fill="#7b8a6e" stroke-width=".6"/></g>`).join('')}
      <circle r="2.5" fill="#dddbb7" stroke-width=".8"/><text y="-25" text-anchor="middle" font-family="Georgia,serif" font-size="8.5" font-weight="bold" stroke="none" fill="#455e50">N</text>
    </g>`;
}

function rim(path) {
  return `<g fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="${path}" stroke="#6e9183" stroke-width="16" opacity=".3"/><path d="${path}" stroke="#e1e1bb" stroke-width="13.5" opacity=".78"/><path d="${path}" stroke="#809b83" stroke-width="9.3" opacity=".78"/><path d="${path}" stroke="#c8d1ab" stroke-width="7.5"/><path d="${path}" stroke="#647e6c" stroke-width="2.4"/></g>`;
}

function frame(x, y, w, h) {
  const ix = x + 7, iy = y + 7, farX = x + w - 7, farY = y + h - 7;
  const corner = (px, py, rot) => `<path transform="translate(${px} ${py}) rotate(${rot})" d="M0 15V0h15M4 6V4h2" stroke-width="1.1"/>`;
  return `<g fill="none" stroke="#627c67" opacity=".65" pointer-events="none"><rect x="${ix}" y="${iy}" width="${w - 14}" height="${h - 14}" stroke-width=".5"/>${corner(ix, iy, 0)}${corner(farX, iy, 90)}${corner(farX, farY, 180)}${corner(ix, farY, 270)}</g>`;
}

function hash(tile, seed) {
  let n = 2166136261;
  for (const ch of String(seed) + ':' + tile.q + ',' + tile.r) n = Math.imul(n ^ ch.charCodeAt(0), 16777619);
  return n >>> 0;
}

function tileInfo(cell, partition, game) {
  const { tile } = cell;
  if (tile.capital === 0 || tile.capital === 1) return tile.capital === 0 ? 'Alder capital' : 'Ember capital';
  const feature = tile.city ? 'city, 2 points' : tile.port ? 'port' : tile.town ? 'town' : ({ forest: 'forest', hill: 'hills', plain: 'meadow' }[tile.terrain] || 'meadow');
  const status = tile.owner === 0 ? 'held by Alder' : tile.owner === 1 ? 'held by Ember' : 'unclaimed';
  const scoring = tile.owner === null ? '' : tile.port ? cell.connected ? ', supplied' : ', isolated' : tile.town ? cell.connected ? ', scoring' : ', isolated' : '';
  const active = tile.province === game.round && game.phase !== 'finished' ? ', active province' : '';
  const half = partition === null ? '' : ', parcel ' + (partition === 0 ? 'one' : 'two');
  return 'Province ' + (tile.province + 1) + ', hex ' + (cell.provinceIndex + 1) + ', ' + feature + ', ' + status + scoring + active + half;
}

function entry(instance, cell, game, selection, partitioning, opts) {
  const { tile, position: [cx, cy], vertices, index } = cell;
  const capital = tile.capital === 0 || tile.capital === 1;
  const active = !capital && tile.province === game.round && game.phase !== 'finished';
  const part = active && partitioning ? selection.has(tile.id) ? 0 : 1 : null;
  const choose = game.phase === 'choose';
  const chosen = choose && part !== null && part === opts.parcel;
  const interactive = !!opts.interactive && active;
  const rand = hash(tile, game.seed);
  const variation = rand % 4;
  const land = part === 0 ? '#b8cab2' : part === 1 ? '#ead39d' : active ? ['#f0dba2', '#edd79e'][variation % 2] :
    tile.owner === 0 ? ['#b1c4ab', '#a4bba0'][variation % 2] : tile.owner === 1 ? ['#d9b493', '#d4ae8e'][variation % 2] :
    ({ plain: ['#e7d8ad', '#e9dcb6', '#e2d3a9', '#eadebb'], forest: ['#d3cfaa', '#d5d1ac', '#d0cda7', '#dad4b0'], hill: ['#ddd0ab', '#e2d3b0', '#e0d1ae', '#dcccaa'] }[tile.terrain] || ['#e6d4aa'])[variation] || '#e5d6ae';
  const shape = vertices.map(p => p.join(',')).join(' ');
  const title = tileInfo(cell, part, game);
  const texture = part === 0 ? 'hatch' : part === 1 ? 'dots' : null;
  // A name and distinct heraldic charge mark each capital, even when colours appear alike.
  const sign = capital ? `<g transform="translate(0 19)"><path d="m-16-4 3.6 3-3.1 3 6.2-.5h19.1l5.2.5-2.8-3 3.2-3.1-5.1.5H-11Z" fill="${tile.capital === 0 ? '#37695e' : '#9b5e42'}" stroke="#675b40" stroke-width=".55"/><text text-anchor="middle" dominant-baseline="middle" x="0" y="-.45" font-family="Georgia,serif" fill="#ffedbd" font-size="5.7" letter-spacing=".65" font-weight="bold">${tile.capital === 0 ? 'ALDER' : 'EMBER'}</text></g>` : '';
  const symbol = capital ? 'castle' : tile.city ? 'city' : tile.port ? 'port' : tile.town ? 'town' : tile.terrain === 'forest' ? 'woods' : tile.terrain === 'hill' ? 'mountains' : 'grass';
  const mirrored = !capital && !tile.town && !tile.port && ((rand >>> 6) & 1);
  const artSize = capital ? 1.04 : tile.port ? 1 : tile.town ? 1.01 : tile.terrain === 'plain' ? .97 : [.89, .98, 1.04, .93][(rand >>> 3) % 4];
  const badge = part !== null ? `<g transform="translate(0 21.2)" pointer-events="none"><rect x="-6.4" y="-4.5" width="12.8" height="8.1" rx="2.2" fill="${part === 0 ? '#45665a' : '#896635'}"/><text dominant-baseline="middle" y="-.4" text-anchor="middle" fill="#fff2ce" font-size="7.3" font-family="Georgia,serif" font-weight="bold">${part === 0 ? 'I' : 'II'}</text></g>` : '';
  const houseInk = tile.owner === 0 ? '#37695e' : '#9b5e42';
  const ownerMark = !capital && tile.owner !== null && tile.owner !== undefined ? `<g transform="translate(0 21)" fill="${cell.connected ? houseInk : 'none'}" stroke="${houseInk}" stroke-width=".85">${tile.owner === 0 ? '<path d="m-3.6-2.6 3.6 1.8 3.6-1.8V0L0 2-3.6 0Z"/>' : '<path d="m0-3.4 3 3.4-3 3.4L-3 0Z"/>'}</g>` : '';
  const tileKey = String(tile.id).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  return `<g class="htk-cell${interactive ? ' htk-action' : ''}" data-atlas-index="${index}" data-tile="${tileKey}" ${interactive ? 'tabindex="0" role="button"' : 'role="img"'} aria-label="${title}" ${interactive ? 'aria-pressed="' + (choose ? chosen : selection.has(tile.id)) + '"' : ''}>
    <title>${title}</title><polygon class="htk-tile" points="${shape}" fill="${land}" stroke="#9d916e" stroke-width=".9" stroke-linejoin="round"/>
    ${texture ? `<polygon points="${shape}" fill="url(#${instance}-${texture})" opacity="${choose && (opts.parcel === 0 || opts.parcel === 1) && !chosen ? .49 : .85}"/>` : ''}
    <polygon points="${shape}" fill="url(#${instance}-paper)" pointer-events="none"/>
    <g transform="translate(${number(cx)} ${number(cy)})" pointer-events="none"><use href="#${instance}-${symbol}" transform="scale(${mirrored ? -artSize : artSize} ${artSize})" color="${tile.capital === 1 ? '#a6573f' : '#396d60'}"/>${sign}${badge}${ownerMark}</g>
    <polygon class="htk-hit-outline" points="${shape}" fill="none" stroke="#493e2e" stroke-width="2.2" stroke-linejoin="round" opacity="0" pointer-events="none"/>
  </g>`;
}

// Follow the outside of the island rather than drawing sea routes across land.
// Each coastline edge contributes a waypoint one short step out to sea.
function seaLane(cells) {
  const coast = new Map();
  for (const { a, b } of featureEdges(cells)) coast.set(a.join(), b);
  const ring = [];
  let start = coast.keys().next().value;
  while (coast.has(start)) {
    const a = start.split(',').map(Number), b = coast.get(start);
    ring.push(point((a[0]+b[0])/2 + (b[1]-a[1])*.48, (a[1]+b[1])/2 - (b[0]-a[0])*.48));
    coast.delete(start);
    start = b.join();
  }
  const distance = (p,q) => Math.hypot(p[0]-q[0], p[1]-q[1]);
  function dock(p) {
    return ring.reduce((best, v, i) => {
      const cost = w => distance(p,w) - .25 * Math.abs(w[1]);
      return cost(v) < cost(ring[best]) ? i : best;
    }, 0);
  }
  return (a, b) => {
    const first = dock(a), last = dock(b);
    const n = ring.length;
    const dir = (last - first + n) % n < n / 2 ? 1 : -1;
    const points = [ring[first]];
    for (let i = first; i !== last;) {
      i = (i + dir + n) % n;
      points.push(ring[i]);
    }
    const path = ['M' + a];
    points.forEach((p, i) => {
      const next = points[i+1] || b;
      path.push('Q' + p + ' ' + point((p[0]+next[0])/2, (p[1]+next[1])/2));
    });
    return path.join(' ') + ' L' + b;
  };
}

function routes(uid, cells, changes, elapsed, preview) {
  if (!changes?.some(c => c.gains.length)) return '';
  const byId = new Map(cells.map(c => [c.tile.id, c.position]));
  const lane = seaLane(cells);
  const ink = ['#125346', '#933f26'];
  let lines = '', rewards = '';
  for (const { player, steps, gains } of changes) {
    const time = new Map();
    for (const { from, to, sea } of steps) {
      const a = byId.get(from), b = byId.get(to);
      const d = sea ? lane(a,b) : 'M' + a + ' L' + b;
      const delay = time.get(from) || 0;
      const duration = sea ? 510 : 115;
      time.set(to, delay + duration);
      lines += `<g class="htk-link" style="--start:${delay-elapsed}ms;--duration:${duration}ms;color:${ink[player]}">
        <path d="${d}" pathLength="1" stroke="currentColor" stroke-width="${sea ? 5 : 4}"/>
        <path d="${d}" pathLength="1" stroke="#fff2ac" stroke-width="2"/>
        ${sea ? `<path class="htk-wake" stroke="currentColor" stroke-width="2.6" stroke-dasharray="1 7" d="${d}"/>` : ''}
      </g>`;
    }
    for (const gain of gains) {
      const [x,y] = byId.get(gain.id);
      const delay = time.get(gain.id) || 0;
      rewards += `<g class="htk-reward" transform="translate(${number(x)} ${number(y)})" style="--start:${delay-elapsed}ms;color:${ink[player]}">
        <circle class="htk-ripple" r="23" stroke="#fff9bc" stroke-width="4"/>
        <circle r="22" stroke="currentColor" stroke-width="3" opacity=".75"/>
        <circle r="22" stroke="#ffe49a" stroke-width="1.6"/>
        ${gain.points ? `<g transform="translate(15 -14)"><circle r="10.3" fill="currentColor" stroke="#ffe4a3" stroke-width="1.5"/>
          <text text-anchor="middle" y="4" fill="#fff7dc" font-family="Georgia,serif" font-weight="bold" font-size="12">+${gain.points}</text></g>` : ''}
      </g>`;
    }
  }
  // Keep the map engravings clear as the trail passes through a settlement.
  const gaps = cells.filter(({tile}) => tile.town || tile.port || tile.capital !== null)
    .map(({position: [x,y]}) => `<circle cx="${number(x)}" cy="${number(y)}" r="17" fill="black"/>`).join('');
  return `<g class="htk-routes${preview ? ' is-preview' : ''}" fill="none" pointer-events="none" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">
    <mask id="${uid}-trails" maskUnits="userSpaceOnUse" x="-400" y="-200" width="800" height="400">
      <rect x="-400" y="-200" width="800" height="400" fill="white"/>${gaps}
    </mask>
    <g mask="url(#${uid}-trails)">${lines}</g>${rewards}</g>`;
}

/**
 * Render a pointy-topped axial map. Pointer, Enter and Space activation pass through the
 * engine's original id type. The component also restores keyboard focus after redraws.
 */
export function renderAtlas(element, game, options = {}) {
  if (!element || !game?.tiles?.length) return;
  let uid = instances.get(element);
  if (!uid) {
    uid = 'htkmap-' + ++instanceNumber;
    instances.set(element, uid);
  }
  for (const use of options.legend || []) use.setAttribute('href', '#' + uid + '-' + use.dataset.symbol);
  const focused = element.contains(document.activeElement) && document.activeElement?.dataset?.atlasIndex;
  const selection = new Set(game.phase === 'choose' ? game.cut || [] : options.selection || []);
  const partitioning = game.phase === 'choose' || (game.phase === 'split' && selection.size > 0);
  const byProvince = new Map();
  const connected = new Set([...connectedTiles(game, 0), ...connectedTiles(game, 1)]);
  const cells = game.tiles.map((tile, index) => {
    const position = centre(tile);
    const provinceIndex = byProvince.get(tile.province) || 0;
    byProvince.set(tile.province, provinceIndex + 1);
    return { tile, index, provinceIndex, position, connected: connected.has(tile.id), vertices: corners(position) };
  });
  const vertices = cells.flatMap(cell => cell.vertices);
  const left = Math.min(...vertices.map(p => p[0]));
  const right = Math.max(...vertices.map(p => p[0]));
  const top = Math.min(...vertices.map(p => p[1]));
  const bottom = Math.max(...vertices.map(p => p[1]));
  const x = Math.floor(left - 33), y = Math.floor(top - 43);
  const w = Math.ceil(right - x + 33), h = Math.ceil(bottom - y + 46);
  const coast = perimeter(cells, true);
  const active = game.phase === 'finished' ? [] : cells.filter(c => c.tile.province === game.round);
  const future = options.showNext === false || game.round >= 7 ? [] : cells.filter(c => c.tile.province === game.round + 1);
  const districts = [];
  for (let i = 0; i < 8; i++) {
    const cluster = cells.filter(c => c.tile.province === i);
    if (cluster.length) districts.push(perimeter(cluster));
  }
  const border = perimeter(active);
  const selected = active.filter(c => selection.has(c.tile.id));
  const picked = (options.parcel === 0 || options.parcel === 1) && game.phase === 'choose'
    ? active.filter(c => selection.has(c.tile.id) === (options.parcel === 0)) : [];
  const currentTilePaths = cells.map(c => entry(uid, c, game, selection, partitioning, options)).join('');
  element.classList.add('htk-atlas');
  element.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="Map of the valley. Five hexes in each province.">
    <defs>${art(uid)}</defs>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${uid}-water)"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${uid}-sea)"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${uid}-light)"/>
    <g aria-hidden="true"><use href="#${uid}-boat" transform="translate(${number(x + w * .13)} ${number(y + h * .17)}) rotate(-7) scale(1.05)"/>
    <use href="#${uid}-compass" transform="translate(${number(x + w - 38)} ${number(y + 42)})"/>
    <text x="${number(x + w * .22)}" y="${number(y + h - 17)}" text-anchor="middle" fill="#4c7064" opacity=".89" font-family="Georgia,serif" font-size="12" font-style="italic" letter-spacing="1.4">The Narrow Sea</text></g>
    ${rim(coast)}<path d="${coast}" fill="#dccda4" stroke="#7d7a59" stroke-width="1.1" stroke-linejoin="round"/>
    ${currentTilePaths}
    <g fill="none" pointer-events="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
      <path d="${districts.join('')}" stroke="#897e5e" stroke-width="1.3" opacity=".8"/>
      ${future.length ? `<path d="${perimeter(future)}" stroke="#f1e4bf" stroke-width="3.5"/><path d="${perimeter(future)}" stroke="#577b72" stroke-width="1.85" stroke-dasharray="4.6 4.6"/>` : ''}
      ${border ? `<path d="${border}" stroke="#fff3c1" stroke-width="5.2"/><path d="${border}" stroke="#976927" stroke-width="3.1"/>` : ''}
      ${selected.length && selected.length < active.length ? `<path d="${perimeter(selected)}" stroke="#50665a" stroke-width="2" stroke-dasharray="3.2 2.2"/>` : ''}
      ${picked.length ? `<path d="${perimeter(picked)}" stroke="#ffedb2" stroke-width="4.9"/><path d="${perimeter(picked)}" stroke="#393f31" stroke-width="2.6"/>` : ''}
    </g>
    ${routes(uid, cells, options.changes, options.elapsed ?? 0, options.preview)}
    ${frame(x, y, w, h)}
  </svg>`;
  const actions = [...element.querySelectorAll('.htk-action')];
  for (const [i, button] of actions.entries()) {
    const run = () => options.onTile?.(cells[Number(button.dataset.atlasIndex)].tile.id);
    button.addEventListener('click', run);
    button.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (!event.repeat) run();
      } else if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        actions[(i + step + actions.length) % actions.length]?.focus();
      }
    });
  }
  if (typeof focused === 'string') element.querySelector('.htk-action[data-atlas-index="' + focused + '"]')?.focus({ preventScroll: true });
}
