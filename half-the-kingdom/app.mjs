import { makeGame, validSplit, applyMove, scores, activePlayer, cpuMove } from './game.mjs?v=2';
import { renderAtlas } from './atlas.mjs?v=2';
import { encodeTurn, decodeTurn } from './correspondence.mjs?v=2';

import { connections } from './connections.mjs?v=2';

const $ = (selector) => document.querySelector(selector);
const houses = ['Alder', 'Ember'];
const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
const demo = makeGame(137);
const practiceKey = 'half-kingdom-practice-v1';
const linkSessionKey = 'half-kingdom-link-v1';
const apiHost = ['ignasz.uk', 'www.ignasz.uk', 'scrmr.github.io'].includes(location.hostname)
  ? 'https://half-the-kingdom-dot-poemgenerator-492211.nw.r.appspot.com' : '';
const roomsAPI = apiHost + '/api/half-the-kingdom/rooms';
let mode = 'lobby';
let game = demo;
let room = null;
let online = null;
let token = '';
let seat = 0;
let selection = [];
let parcel = null;
let busy = false;
let errorMessage = '';
let cpuTimer = null;
let pollTimer = null;
let networkWarning = false;
let session = 0;
let createKey = '';
let joinKey = '';

function icon(name) {
  return '<svg aria-hidden="true" focusable="false"><use href="#i-' + name + '"/></svg>';
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
}

function storage(type, method, ...args) {
  try { return window[type][method](...args); } catch { return null; }
}

function seed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

function newRequestKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

function announce(message) {
  $('#announce').textContent = message;
}

function inviteURL() {
  const url = new URL(location.href);
  url.hash = '';
  url.search = '';
  if (room) url.searchParams.set('room', room);
  return url.href;
}

function locationRoom(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set('room', id);
  else url.searchParams.delete('room');
  url.hash = '';
  history.replaceState(null, '', url);
}

function seatKey(id) {
  return 'half-kingdom-seat-' + id;
}

async function request(path, body, auth = '') {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) headers.Authorization = 'Bearer ' + auth;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST', headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal, cache: 'no-store'
    });
    let payload;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok || !payload || payload.error) {
      const message = payload?.error || 'The game server could not answer. Please try again.';
      throw Object.assign(new Error(message), {status:response.status});
    }
    return payload;
  } catch (error) {
    if (error.name === 'AbortError' || error instanceof TypeError) {
      throw new Error('Connection interrupted. Check your connection and try again.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function roomPath(suffix = '') {
  return roomsAPI + '/' + encodeURIComponent(room) + suffix;
}

function clearDraft() {
  selection = [];
  parcel = null;
}

function stopTasks() {
  session++;
  clearTimeout(cpuTimer);
  clearTimeout(pollTimer);
  cpuTimer = null;
  pollTimer = null;
  busy = false;
}

function toLobby() {
  stopTasks();
  storage('sessionStorage', 'removeItem', practiceKey);
  storage('sessionStorage', 'removeItem', linkSessionKey);
  mode = 'lobby';
  game = demo;
  room = null;
  online = null;
  token = '';
  errorMessage = '';
  networkWarning = false;
  createKey = '';
  joinKey = '';
  clearDraft();
  locationRoom(null);
  render();
}

function savePractice() {
  storage('sessionStorage', 'setItem', practiceKey, JSON.stringify({game, seat}));
}

function rememberTurn() {
  storage('sessionStorage', 'setItem', linkSessionKey, JSON.stringify({
    source:location.hash, turn:encodeTurn(game), seat
  }));
}

function startTurnGame() {
  stopTasks();
  clearDraft();
  mode = 'turnlink';
  game = makeGame(seed());
  seat = 0;
  room = null;
  online = null;
  errorMessage = '';
  networkWarning = false;
  locationRoom(null);
  const url = new URL(location.href);
  url.hash = 'correspondence';
  history.replaceState(null, '', url);
  storage('sessionStorage', 'removeItem', practiceKey);
  rememberTurn();
  render();
  announce('Link duel started. Draw a border, then send the turn link to your friend.');
}

function turnURL() {
  const url = new URL(location.href);
  url.search = '';
  url.hash = 'turn=' + encodeTurn(game);
  return url.href;
}

function startPractice() {
  stopTasks();
  clearDraft();
  mode = 'practice';
  game = makeGame(seed());
  seat = 0;
  online = null;
  room = null;
  errorMessage = '';
  locationRoom(null);
  savePractice();
  render();
  announce('Practice game started. You are House Alder. Draw the first border.');
}

function receive(state) {
  if (online && state.room === online.room && state.version < online.version) return false;
  const changed = !online || state.version !== online.version || state.status !== online.status;
  const wasWaiting = online?.status === 'waiting';
  const lastPhase = game.phase;
  if (changed) clearDraft();
  online = state;
  room = state.room;
  seat = state.seat;
  game = state.game;
  mode = 'online';
  if (changed && wasWaiting && state.status === 'playing') announce('Your rival has arrived. The duel begins.');
  else if (changed && lastPhase !== game.phase && game.phase === 'finished') announce(outcome());
  else if (changed && state.status === 'playing' && activePlayer(game) === seat) {
    announce(game.phase === 'split' ? 'Your turn. Draw the border.' : 'Your turn. Choose a parcel.');
  }
  return changed;
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (mode !== 'online') return;
  const current = session;
  pollTimer = setTimeout(async () => {
    if (current !== session || mode !== 'online') return;
    if (!busy) {
      try {
        const next = await request(roomPath(), undefined, token);
        if (current !== session) return;
        const changed = receive(next);
        const recovered = networkWarning;
        networkWarning = false;
        if (changed || recovered) render();
      } catch {
        if (current !== session) return;
        if (!networkWarning) {
          networkWarning = true;
          render();
        }
      }
    }
    if (current === session) schedulePoll();
  }, document.hidden ? 4500 : 1600);
}

async function openRoom(join = false) {
  if (busy) return;
  busy = true;
  errorMessage = '';
  render();
  const current = session;
  try {
    let state;
    if (join) {
      joinKey ||= storage('sessionStorage', 'getItem', 'half-kingdom-join-' + room) || newRequestKey();
      storage('sessionStorage', 'setItem', 'half-kingdom-join-' + room, joinKey);
      state = await request(roomPath('/join'), {requestKey:joinKey});
    } else {
      createKey ||= newRequestKey();
      state = await request(roomsAPI, {requestKey:createKey});
    }
    if (current !== session) return;
    token = state.token;
    if (!token) throw new Error('Your seat could not be saved. Please try again.');
    storage('localStorage', 'setItem', seatKey(state.room), token);
    storage('sessionStorage', 'removeItem', practiceKey);
    receive(state);
    locationRoom(room);
    schedulePoll();
  } catch (error) {
    if (current === session) errorMessage = error.message;
  } finally {
    if (current === session) { busy = false; render(); }
  }
}

async function restoreRoom() {
  const current = session;
  busy = true;
  errorMessage = '';
  render();
  try {
    const state = await request(roomPath(), undefined, token);
    if (current !== session) return;
    receive(state);
    schedulePoll();
  } catch (error) {
    if (current !== session) return;
    if (error.status === 401 || error.status === 403) {
      storage('localStorage', 'removeItem', seatKey(room));
      token = '';
    }
    errorMessage = error.message;
  } finally {
    if (current === session) { busy = false; render(); }
  }
}

function scheduleCPU() {
  clearTimeout(cpuTimer);
  if (mode !== 'practice' || game.phase === 'finished' || activePlayer(game) === seat) return;
  cpuTimer = setTimeout(() => {
    try {
      game = applyMove(game, activePlayer(game), cpuMove(game));
      clearDraft();
      savePractice();
      render();
      if (game.phase === 'finished') announce(outcome());
      else if (activePlayer(game) === seat) announce(game.phase === 'split' ? 'Your turn to draw the border.' : 'Your turn to choose land.');
      scheduleCPU();
    } catch (error) {
      errorMessage = 'The practice opponent could not finish its move. ' + error.message;
      render();
    }
  }, game.phase === 'split' ? 1050 : 600);
}

async function onlineAction(suffix, body) {
  const current = session;
  if (busy) return;
  busy = true;
  errorMessage = '';
  render();
  try {
    const state = await request(roomPath(suffix), {...body, version:online.version}, token);
    if (current === session) { receive(state); networkWarning = false; }
  } catch (error) {
    if (current !== session) return;
    errorMessage = error.message;
    if (error.status === 409) {
      try {
        const latest = await request(roomPath(), undefined, token);
        if (current === session) receive(latest);
      } catch { /* Polling retries a failed refresh. */ }
    }
  } finally {
    if (current === session) { busy = false; render(); schedulePoll(); }
  }
}

function humanTurn() {
  return (mode === 'practice' || mode === 'turnlink' || (mode === 'online' && online?.status === 'playing')) &&
    game.phase !== 'finished' && activePlayer(game) === seat;
}

async function commit() {
  if (!humanTurn() || busy) return;
  const split = game.phase === 'split';
  if (split ? !validSplit(game, selection) : parcel === null) return;
  const action = split ? {type:'split',tiles:[...selection]} : {type:'choose',parcel};
  if (mode === 'online') { await onlineAction('/move', {action}); return; }
  try {
    game = applyMove(game, seat, action);
    clearDraft();
    if (mode === 'turnlink') rememberTurn();
    else savePractice();
    render();
    if (game.phase === 'finished') announce(outcome());
    if (mode === 'practice') scheduleCPU();
    else if (activePlayer(game) !== seat) announce('Your move is ready to send. Copy the turn link for your friend.');
  } catch (error) {
    errorMessage = error.message;
    render();
  }
}

function onTile(id) {
  if (!humanTurn() || busy) return;
  const tile = game.tiles.find((item) => item.id === id);
  if (!tile || tile.province !== game.round) return;
  errorMessage = '';
  if (game.phase === 'split') {
    selection = selection.includes(id) ? selection.filter((selected) => selected !== id) : [...selection, id];
  } else {
    parcel = game.cut.includes(id) ? 0 : 1;
  }
  render();
}

function outcome() {
  const [west, east] = scores(game);
  if (west === east) return 'A shared crown';
  const winner = west > east ? 0 : 1;
  return winner === seat ? 'You win the valley' : 'House ' + houses[winner] + ' wins';
}

function button(action, label, symbol = '', secondary = false, disabled = false) {
  return '<button class="btn ' + (secondary ? 'secondary' : 'primary') + '" type="button" data-act="' + action + '"' +
    (disabled ? ' disabled' : '') + '>' + (symbol ? icon(symbol) : '') + label + '</button>';
}

function panel(label, title, body, actions = '') {
  return '<div class="turn-content"><div class="card-label">' + label + '</div><h2>' + title +
    '</h2>' + body + (actions ? '<div class="actions">' + actions + '</div>' : '') +
    (errorMessage ? '<div class="feedback" role="alert">' + escapeHTML(errorMessage) + '</div>' : '') +
    (networkWarning && mode === 'online' ? '<div class="feedback" role="status">Reconnecting to your table…</div>' : '') + '</div>';
}

function inviteField(turn = false) {
  return '<label class="link-label" for="invite-link">' + (turn ? 'Link for your friend' : 'Private room link') +
    '</label><div class="share-field"><input id="invite-link" readonly value="' +
    escapeHTML(turn ? turnURL() : inviteURL()) + '"><button class="copy-btn" data-act="copy" type="button">' +
    (turn ? 'Copy turn link' : 'Copy link') + '</button></div>';
}

function byLinkButton() {
  return '<button class="text-btn alternative" data-act="turn-game"' + (busy ? ' disabled' : '') + '>Play by turn link</button>';
}

function turnHTML() {
  if (mode === 'lobby') {
    return panel('Two-player strategy', 'Take your seat',
      '<p class="pitch">Draw the border. Let your rival choose. Link towns and cities to your capital. A single port can bring a distant shore within reach.</p><div class="lobby-meta"><span>2 players</span><i></i><span>15–20 minutes</span></div>',
      button('host', busy ? 'Opening table…' : 'Play with a friend', 'friends', false, busy) +
      button('practice', 'Practice', 'knight', true, busy) + byLinkButton());
  }
  if (mode === 'invite') {
    if (token) return panel('Private table', 'Return to your seat',
      '<p>Reconnect to your house to continue this duel.</p>',
      button('reconnect', busy ? 'Connecting…' : 'Reconnect', 'link', false, busy) +
      button('home', 'Main menu', '', true, busy) + (errorMessage ? byLinkButton() : ''));
    return panel('Private table', 'A seat awaits',
      '<p>Your friend has invited you to rule House Ember. Join the table to begin the duel.</p>',
      button('join', busy ? 'Joining…' : 'Join game', 'friends', false, busy) +
      button('home', 'Main menu', '', true, busy) + (errorMessage ? byLinkButton() : ''));
  }
  if (mode === 'online' && online.status === 'waiting') {
    return panel('Private table', 'Invite your rival',
      '<p>You hold the seat of House Alder. Send this link to your friend. The duel begins when they join.</p>' + inviteField());
  }
  if (game.phase === 'finished') {
    const points = scores(game);
    const summary = '<p>House Alder scored ' + amount(points[0], 'point') + '. House Ember scored ' +
      amount(points[1], 'point') + '. All eight provinces have been claimed.</p>';
    const votes = online?.rematchVotes || [false, false];
    const label = votes[seat] ? 'Rematch requested' : votes[1 - seat] ? 'Accept rematch' : 'Request rematch';
    const showFinalLink = mode === 'turnlink' && game.history.at(-1)?.chooser === seat;
    return panel('Final reckoning', outcome(), summary + (showFinalLink ? '<p class="share-final">Send the final valley to your rival.</p>' + inviteField(true) : ''),
      (mode === 'practice' ? button('practice', 'Play a new valley', 'knight') : mode === 'turnlink' ?
        button('turn-game', 'Start a new duel', 'friends') : button('rematch', label, 'friends', false, busy || votes[seat])) +
      button('home', 'Main menu', '', true));
  }
  const split = game.phase === 'split';
  const turn = activePlayer(game);
  const badge = '<div class="status-line"><span class="tag ' + (turn === 1 ? 'ember' : '') + '">House ' + houses[turn] + '</span><span>' + (turn === seat ? 'Your turn' : mode === 'practice' ? 'Practice opponent' : 'Your rival') + '</span></div>';
  if (turn !== seat) {
    if (mode === 'turnlink') {
      return panel('Turn-link duel', 'Pass the turn',
        '<p>Send this position to House ' + houses[turn] + ' in your chat. Open the new link your friend sends back to play again.</p>' + inviteField(true));
    }
    const who = 'House ' + houses[turn];
    return panel('Province ' + numerals[game.round], split ? 'Awaiting the border' : 'Awaiting a choice',
      '<p>' + who + (split ? ' is dividing this province into two connected parcels.' : ' will take one parcel. The other becomes yours.') + '</p>' + badge);
  }
  if (split) {
    const count = selection.length;
    const valid = validSplit(game, selection);
    const guidance = count && !valid ? '<p class="selection-help">' + (count === 5 ? 'Leave at least one hex for Parcel II.' : 'Both parcels must connect edge to edge.') + '</p>' : '';
    const meter = '<div class="draft-meter"><span>Parcel I · ' + count + ' hex' + (count === 1 ? '' : 'es') + '</span><span>Parcel II · ' + (5-count) + ' hex' + (count === 4 ? '' : 'es') + '</span></div>';
    return panel('Province ' + numerals[game.round], 'Draw the border',
      '<p>Select hexes for Parcel I. Your rival can take either parcel.</p>' + badge + meter +
      '<div class="utility-row"><span>' + (valid ? 'Both parcels are connected' : 'Select 1–4 hexes') + '</span><button class="text-btn" data-act="clear"' + (!count || busy ? ' disabled' : '') + '>Clear</button></div>' + guidance,
      button('commit', busy ? 'Sending…' : 'Seal the border', 'check', false, busy || !valid));
  }
  const sizes = [game.cut.length, 5-game.cut.length];
  const choices = sizes.map((size, index) => '<button type="button" class="parcel-btn" data-act="pick-' + index +
    '" aria-pressed="' + (parcel === index) + '">Parcel ' + numerals[index] + ' · ' + size + '</button>').join('');
  return panel('Province ' + numerals[game.round], 'Choose your parcel',
    '<p>Choose a parcel to preview both scores. Your rival gets the other parcel.</p>' + badge +
    '<div class="pick-buttons">' + choices + '</div>',
    button('commit', busy ? 'Sending…' : parcel === null ? 'Claim a parcel' : 'Claim Parcel ' + numerals[parcel], 'flag', false, parcel === null || busy));
}

function amount(n, noun) {
  return n + ' ' + noun + (n === 1 ? '' : 's');
}

function describe(gains) {
  const scoring = gains.filter(g => g.points);
  const sea = gains.some(g => g.bySea);
  if (!scoring.length) return sea ? 'Sea route opened' : 'Port connected';
  const groups = [];
  for (const earlier of [false, true]) {
    const items = scoring.filter(g => g.earlier === earlier);
    if (!items.length) continue;
    const cities = items.filter(g => g.points === 2).length;
    const towns = items.length - cities;
    const parts = [];
    if (cities) parts.push(cities === 1 ? '1 city' : cities + ' cities');
    if (towns) parts.push(amount(towns, 'town'));
    groups.push(parts.join(' and ') + (earlier ? ' reconnected' : ''));
  }
  return groups.join(' · ') + (scoring.some(g => g.bySea) ? ' by sea' : '');
}

let animatedGame = null;
let startedAt = 0;

function drawMap(preview, projection) {
  const board = projection || game;
  const changes = preview ? [] : connections(board).filter(c => c.gains.length);
  const last = board.history.at(-1);
  if (animatedGame !== last && !projection) {
    animatedGame = last;
    startedAt = performance.now();
  }
  const show = !preview && !!last;
  $('#dispatch').hidden = !show;
  if (show) {
    $('#dispatch-title').textContent = projection ? 'Preview' : 'Province ' + numerals[last.round];
    $('#replay').hidden = !!projection || !changes.length;
    const lines = changes.map(({ player, total, gains }) =>
      '<div><b class="' + (player ? 'east' : 'west') + '">' + houses[player] +
      (total ? ' +' + total : '') + '</b><span>' + describe(gains) + '</span></div>');
    const message = lines.join('') || '<div>No new connections</div>';
    if ($('#dispatch-lines').innerHTML !== message) $('#dispatch-lines').innerHTML = message;
  }
  renderAtlas($('#atlas'), game, {
    selection, parcel, onTile, interactive:humanTurn() && !busy, showNext:true,
    legend:document.querySelectorAll('[data-symbol]'), changes,
    elapsed:performance.now() - startedAt, preview:!!projection
  });
}

$('#replay').addEventListener('click', () => {
  startedAt = performance.now();
  drawMap(false, null);
});

function render() {
  const uiMode = mode === 'online' ? online.status : mode;
  const preview = mode === 'lobby' || mode === 'invite' || uiMode === 'waiting';
  $('#table').dataset.mode = uiMode;
  $('#menu-button').hidden = mode === 'lobby' || mode === 'invite';
  const focusedAction = document.activeElement?.dataset?.act;
  $('#turn-panel').innerHTML = turnHTML();
  if (focusedAction) {
    const restored = [...$('#turn-panel').querySelectorAll('[data-act]')].find(el => el.dataset.act === focusedAction && !el.disabled);
    restored?.focus({preventScroll:true});
  }
  $('#map-status').innerHTML = icon(preview ? 'move' : mode === 'practice' ? 'knight' : mode === 'turnlink' ? 'link' : 'friends') +
    (preview ? '8 provinces' : mode === 'practice' ? 'Practice duel' : mode === 'turnlink' ? 'Turn-link duel' : 'Private duel');
  for (const item of document.querySelectorAll('[data-modern]')) item.hidden = game.version !== 2;
  let projection = null;
  const points = scores(game);
  if (game.phase === 'choose' && parcel !== null && humanTurn()) {
    projection = applyMove(game, seat, {type:'choose',parcel});
  }
  const projected = projection && scores(projection);
  $('#scores').innerHTML = houses.map((house, index) => {
    const label = preview && mode !== 'online' ? (index === 0 ? 'West capital' : 'East capital') :
      index === seat ? 'Your house' : mode === 'practice' ? 'Practice opponent' : 'Your rival';
    const delta = projected ? projected[index] - points[index] : 0;
    return '<div class="house"><span class="crest ' + (index ? 'ember' : '') + '">' +
      icon(index ? 'sun' : 'leaf') + '</span><div class="house-copy"><strong><span>House </span>' + house + '</strong><small>' +
      label + '</small></div><div class="house-score" aria-label="' + amount(points[index], 'point') +
      (delta ? ', ' + amount(projected[index], 'point') + ' if claimed' : '') + '">' + (delta ? '<span class="score-delta">' + points[index] + ' →</span>' + projected[index] : points[index]) + '</div></div>';
  }).join('');
  const finished = game.phase === 'finished';
  $('#progress-caption').textContent = finished ? '8 of 8 settled' : preview ? 'Eight provinces to settle' : 'Province ' + (game.round + 1) + ' of 8';
  $('#province-track').innerHTML = numerals.map((label,index) => {
    const status = preview ? 'unclaimed' : index < game.round ? 'settled' : index === game.round ? 'current' : 'upcoming';
    return '<li class="' + (status === 'settled' ? 'done' : status === 'current' ? 'current' : '') +
      '" aria-label="Province ' + label + ', ' + status + '"><span>' + label + '</span></li>';
  }).join('');
  drawMap(preview, projection);
}

async function copyInvite(buttonElement) {
  let copied = false;
  const value = $('#invite-link').value;
  const label = buttonElement.textContent;
  try {
    await navigator.clipboard.writeText(value);
    copied = true;
  } catch {
    const field = $('#invite-link');
    field.focus();
    field.select();
    try { copied = document.execCommand('copy'); } catch { /* The link is selected for manual copy. */ }
  }
  buttonElement.textContent = copied ? 'Copied!' : 'Select & copy';
  announce(copied ? 'Link copied.' : 'The link is selected. Copy it and send it to your friend.');
  setTimeout(() => { if (buttonElement.isConnected) buttonElement.textContent = label; }, 2200);
}

$('#turn-panel').addEventListener('click', (event) => {
  const target = event.target.closest('button[data-act]');
  if (!target || target.disabled) return;
  const act = target.dataset.act;
  if (act === 'host') openRoom();
  else if (act === 'join') openRoom(true);
  else if (act === 'reconnect') restoreRoom();
  else if (act === 'practice') startPractice();
  else if (act === 'turn-game') startTurnGame();
  else if (act === 'copy') copyInvite(target);
  else if (act === 'commit') commit();
  else if (act === 'rematch') onlineAction('/rematch', {});
  else if (act === 'home') toLobby();
  else if (act === 'clear') { selection = []; render(); }
  else if (act.startsWith('pick-') && humanTurn() && !busy) { parcel = Number(act.slice(-1)); render(); }
});
$('#rules-button').addEventListener('click', () => $('#rules-dialog').showModal());
$('#menu-button').addEventListener('click', () => {
  $('#menu-description').textContent = mode === 'online' ? 'Keep the room link to return to this duel from the same browser.' :
    mode === 'turnlink' ? 'Keep the latest turn link before you leave. You can use it to reopen that position.' : 'Leaving the table will end this practice game.';
  $('#menu-dialog').showModal();
});
$('#return-menu').addEventListener('click', () => { $('#menu-dialog').close(); toLobby(); });
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('[data-close]')) dialog.close();
  });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && mode === 'online') schedulePoll(); });

const invitedRoom = new URL(location.href).searchParams.get('room');
window.addEventListener('hashchange', () => location.reload());
if (location.hash.startsWith('#turn=') || location.hash === '#correspondence') {
  try {
    const previous = JSON.parse(storage('sessionStorage', 'getItem', linkSessionKey) || 'null');
    if (previous?.source === location.hash && [0,1].includes(previous.seat)) {
      game = decodeTurn(previous.turn);
      seat = previous.seat;
    } else {
      if (location.hash === '#correspondence') throw new Error('This turn was saved in another tab. Start a new duel or open the latest link your friend sent.');
      game = decodeTurn(location.hash.slice('#turn='.length));
      seat = game.phase === 'finished' ? 1 - game.history.at(-1).chooser : activePlayer(game);
    }
    mode = 'turnlink';
    rememberTurn();
  } catch (error) {
    errorMessage = 'This turn link could not be opened. ' + error.message;
    mode = 'lobby';
    game = demo;
  }
  render();
} else if (invitedRoom) {
  room = invitedRoom;
  token = storage('localStorage', 'getItem', seatKey(room)) || '';
  mode = 'invite';
  if (token) restoreRoom();
  else render();
} else {
  const saved = storage('sessionStorage', 'getItem', practiceKey);
  if (saved) {
    try {
      const prior = JSON.parse(saved);
      if (Array.isArray(prior.game?.tiles) && prior.game.tiles.length === demo.tiles.length &&
          ['split','choose','finished'].includes(prior.game.phase) && prior.seat === 0) {
        mode = 'practice';
        game = prior.game;
        seat = prior.seat;
      }
    } catch { storage('sessionStorage', 'removeItem', practiceKey); }
  }
  render();
  scheduleCPU();
}
