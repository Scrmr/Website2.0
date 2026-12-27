import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import vm from 'node:vm';

const site = new URL('../', import.meta.url);
const script = await readFile(new URL('poetry.js', site), 'utf8');
const enabled = { livePoetry: true, poetryBudget: 'shared-v1', sisyphus: 'ascent-v1' };
const technicalCopy = /\b(?:OpenAI|AI|live verse)\b/i;
function client(fetch, origin = 'https://ignasz.uk', timers = {}) {
  const window = {};
  vm.runInNewContext(script, { window, location: { origin }, fetch, AbortController, Date, setTimeout, clearTimeout, ...timers });
  return window.Poetry;
}

async function availableClient(post) {
  const api = client((url, init) => init.method === 'GET' ? Response.json(enabled) : post(url, init));
  assert.equal(await api.ready, true);
  return api;
}

test('all five projects and both sets of local game assets resolve', async () => {
  const home = await readFile(new URL('index.html', site), 'utf8');
  const links = Array.from(home.matchAll(/<a href="([^"]+)"/g), m => m[1]);
  assert.equal(new Set(links).size, 5);
  assert.ok(links.includes('vesper/'));
  assert.ok(!links.some(link => link.startsWith('game-of-life/')));
  for (const path of [...links, 'images/engravings.jpg', 'images/iz.svg', 'images/vesper.svg']) {
    await access(new URL(path.endsWith('/') ? path + 'index.html' : path, site));
  }
  for (const path of ['caesar-poem/index.html', 'Sisyphus/index.html']) {
    const page = new URL(path, site);
    const html = await readFile(page, 'utf8');
    assert.match(html, /<script defer src="\.\.\/poetry\.js[^"]*"><\/script>\s*<script defer/);
    assert.match(html, /id="(?:source|live-writing)" hidden/);
    if (path.startsWith('Sisyphus')) assert.doesNotMatch(html, technicalCopy);
    else assert.match(html, /OpenAI/);
    for (const [, asset] of html.matchAll(/(?:src|href)="([^"]+)"/g)) await access(new URL(asset, page));
  }
});

test('loading either game is free, and local previews cannot call production', async () => {
  let calls = 0;
  const api = client(() => { calls++; }, 'https://preview.invalid');
  assert.equal(await api.ready, false);
  await assert.rejects(api.poem('test'), { code: 'offline' });
  await assert.rejects(api.phrases([]), { code: 'offline' });
  assert.equal(calls, 0);
});

test('only an anonymous, uncached status check can enable the budgeted service', async () => {
  for (const response of [
    Response.json({ livePoetry: true }),
    Response.json({ ...enabled, livePoetry: 'true' }),
    Response.json({ ...enabled, poetryBudget: 'old' }),
    Response.json({ ...enabled, livePoetry: false }),
    Response.json(enabled, { status: 503 }),
    new Response('not JSON'),
    null,
  ]) {
    const calls = [];
    const api = client((url, init) => {
      calls.push([url, init]);
      if (!response) throw new TypeError('offline');
      return response;
    });
    assert.equal(await api.ready, false);
    await assert.rejects(api.poem('test'), { code: 'offline' });
    await assert.rejects(api.phrases([]), { code: 'offline' });
    assert.equal(calls.length, 1);
    const [[url, init]] = calls;
    assert.equal(url, 'https://poemgenerator-492211.appspot.com/');
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.redirect, 'error');
  }
});

test('a stalled status check times out without enabling either route', async () => {
  let expire;
  const api = client((url, {signal}) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }), 'https://ignasz.uk', { setTimeout(fn) { expire = fn; } });
  await assert.rejects(api.poem('test'), { code: 'offline' });
  expire();
  assert.equal(await api.ready, false);
});

test('both live actions use the deployed routes, without automatic retries', async () => {
  const calls = [];
  const api = await availableClient(async (url, init) => {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.method, 'POST');
    calls.push([url, JSON.parse(init.body)]);
    return Response.json(url.endsWith('/generate-poem')
      ? { poem: 'Silver rivers carry dreams', encryptedWordIndices: [0, 1, 2] }
      : { phrases: ['first', 'second', 'third'] });
  });
  assert.equal(calls.length, 0);
  assert.equal((await api.poem('snow')).poem, 'Silver rivers carry dreams');
  assert.deepEqual(await api.phrases(['A line']), ['first', 'second', 'third']);
  assert.deepEqual(calls, [
    ['https://poemgenerator-492211.appspot.com/generate-poem', { input: 'snow' }],
    ['https://poemgenerator-492211.appspot.com/api/generatePhrases', { poemSoFar: ['A line'], lineNumber: 2 }],
  ]);
});

const limited = () => new Response('', { status: 429, headers: { 'Retry-After': '45' } });

test('the server cooldown gates free status checks and never replays a paid request', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const methods = [];
  const api = client((url, {method}) => {
    methods.push(method);
    return method === 'GET' ? Response.json(enabled) : limited();
  });
  await api.ready;
  await assert.rejects(api.phrases([]), {code: 'limited'});
  assert.equal(api.retryAt, Date.now() + 45000);
  t.mock.timers.tick(44999);
  assert.equal(await api.refresh(), false);
  assert.deepEqual(methods, ['GET', 'POST']);
  t.mock.timers.tick(1);
  assert.equal(await api.refresh(), true);
  assert.equal(api.ascentReady, true);
  assert.deepEqual(methods, ['GET', 'POST', 'GET']);
});

test('provider failure, invalid response and cancellation leave control with the player', async () => {
  const offline = await availableClient(() => Response.json({code: 'quota'}, {status: 503}));
  await assert.rejects(offline.poem('dawn'), { code: 'quota', retryable: false });
  await assert.rejects(offline.phrases([]), { code: 'offline' });
  const broken = await availableClient(() => new Response('Unavailable'));
  await assert.rejects(broken.phrases([]), { code: 'invalid_output', retryable: true });
  const pending = await availableClient((url, {signal}) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  const controller = new AbortController();
  const request = pending.phrases([], controller.signal);
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
});

// Run the actual event handlers against a small in-memory document. All network
// calls, including the initial health check, are intercepted by the test.
async function game(path, reply, status = enabled, storage = new Map()) {
  function element() {
    const events = {}, nodes = {};

    return {
      value: '', textContent: '', children: [], dataset: {},
      querySelector(selector) { return nodes[selector] ??= element(); },
      classList: { add() {}, toggle() {} }, style: { setProperty() {} },
      setAttribute() {}, focus() {},
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      showModal() { this.open = true; },
      close() { this.open = false; if (events.close) this.fire('close'); },
      addEventListener(type, fn) { events[type] = fn; },
      fire(type = 'click') { return events[type]({ preventDefault() {} }); },
    };
  }
  const elements = {};
  const get = id => elements[id] ??= element();
  const choices = Array.from({length: 3}, () => ({ ...element(), lastElementChild: element() }));
  const document = {
    ...element(), body: element(), getElementById: get,
    createElement: element, createDocumentFragment: element,
    querySelector: get, querySelectorAll: () => choices,
  };
  const posts = [];
  const sessionStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k,v) };
  const Poetry = client((url, init) => {
    if (init.method === 'GET') return Response.json(status);
    posts.push(JSON.parse(init.body));
    return reply(init.signal, posts.at(-1));
  }, undefined, {sessionStorage});
  const code = await readFile(new URL(path, site), 'utf8');
  const context = vm.createContext({
    document, window: { ...element(), Poetry, Slope: { show() {}, preview() {} } }, AbortController,
    Date, clearTimeout, setTimeout: (fn, delay) => setTimeout(fn, delay).unref(),
    sessionStorage,
  });
  if (path.startsWith('Sisyphus')) {
    vm.runInContext(await readFile(new URL('Sisyphus/ascent.js', site), 'utf8'), context);
  }
  vm.runInContext(code, context);
  await Poetry.ready;
  await new Promise(resolve => setImmediate(resolve));
  return {get, posts, choices, storage, body: document.body};
}

test('both games remain playable when the server has no shared budget', async () => {
  const legacy = {livePoetry: true};
  const caesar = await game('caesar-poem/script.js', null, legacy);
  assert.equal(caesar.get('live-writing').hidden, true);
  caesar.get('another').fire();
  assert.match(caesar.get('source').textContent, /Memory/);
  const sisyphus = await game('Sisyphus/game.js', null, legacy);
  assert.equal(sisyphus.get('source').hidden, true);
  sisyphus.get('written').fire();
  sisyphus.choices[0].fire();
  assert.equal(sisyphus.get('poem').children.length, 1);
  assert.equal(caesar.posts.length + sisyphus.posts.length, 0);
});

test('generating a poem is explicit and the next poem returns to the collection', async () => {
  const {get, posts} = await game('caesar-poem/script.js', () => Response.json({
    poem: 'Silver rivers carry dreams\nunder sheets of ice.', encryptedWordIndices: [0, 1, 2],
  }));
  get('custom').fire();
  get('word-input').value = 'winter';
  assert.equal(posts.length, 0);
  await get('theme').fire('submit');
  assert.deepEqual(posts, [{input: 'winter'}]);
  assert.equal(get('composer').open, false);
  assert.equal(get('source').textContent, 'Written for you');
  get('another').fire();
  assert.match(get('source').textContent, /Dusk/);
  assert.equal(posts.length, 1);
});

test('Caesar keeps all eight themes and the active puzzle after two unsuccessful attempts', async () => {
  const {get, posts} = await game('caesar-poem/script.js', () => Response.json({code: 'timeout'}, {status: 504}));
  assert.equal(get('live-writing').hidden, false);
  get('custom').fire();
  assert.equal(get('themes').children.length, 8);
  const original = get('poem-container').children[0];
  const theme = get('word-input');
  theme.value = 'autumn rain';
  theme.fire('input');
  assert.equal(posts.length, 0);
  await get('theme').fire('submit');
  assert.equal(posts.length, 1);
  assert.equal(get('generate-btn').textContent, 'Try again');
  await get('theme').fire('submit');
  assert.equal(get('generate-btn').disabled, true);
  await get('theme').fire('submit');
  assert.equal(posts.length, 2);
  assert.equal(get('poem-container').children[0], original);
  assert.equal(theme.value, 'autumn rain');
  get('themes').children[2].fire();
  assert.match(get('source').textContent, /Fortune/);
  assert.equal(theme.value, 'autumn rain');
});

test('a quota response blocks repeated Caesar submissions even after editing the theme', async () => {
  const {get, posts} = await game('caesar-poem/script.js', () => new Response('', {status: 429}));
  get('custom').fire();
  get('word-input').value = 'light';
  await get('theme').fire('submit');
  get('word-input').value = 'dawn';
  get('word-input').fire('input');
  assert.equal(get('generate-btn').disabled, true);
  await get('theme').fire('submit');
  assert.equal(posts.length, 1);
  assert.equal(get('local').hidden, false);
});

const climb = (reply, status, storage) => game('Sisyphus/game.js', reply, status, storage);
const sample = (_, {lineNumber}) => Response.json({phrases:
  ['I lift my hands', 'I walk in step', 'I feel the sun'].map(line => line + ' ' + lineNumber),
});
const route = [1, 1, 0, 1, 0, 2, 2, 2];

test('the whole poem stays inline during play, revision, replay and reload', async () => {
  const html = await readFile(new URL('Sisyphus/index.html', site), 'utf8');
  assert.doesNotMatch(html, /id="read"/);
  const {get, choices, storage, posts} = await climb(sample);
  await get('written').fire();
  const poem = get('poem');
  const expected = [];
  for (const pick of route) {
    const previous = [...poem.children];
    expected.push(choices[pick].querySelector('.line').textContent);
    await choices[pick].fire();
    assert.equal(get('verse').hidden, false);
    assert.deepEqual(poem.children.map(line => line.textContent), expected);
    previous.forEach((line, i) => assert.equal(poem.children[i], line));
  }
  get('revise').fire();
  expected.pop();
  const restored = await climb(sample, enabled, storage);
  assert.equal(restored.get('verse').hidden, false);
  assert.deepEqual(restored.get('poem').children.map(line => line.textContent), expected);
  await restored.choices[0].fire();
  assert.equal(restored.get('poem').children.length, 8);
  restored.get('again').fire();
  assert.equal(restored.get('verse').hidden, true);
  assert.equal(restored.get('poem').children.length, 0);
  assert.equal(posts.length + restored.posts.length, 0);
});

function checkStory(get) {
  for (const id of ['notice', 'status', 'credit', 'mode', 'written', 'continue-live', 'use-book']) {
    assert.doesNotMatch(get(id).textContent, technicalCopy);
  }
}

test('the live ascent requires a compatible server and an explicit start', async () => {
  const old = await climb(sample, {...enabled,sisyphus:undefined});
  assert.equal(old.get('source').hidden,true);
  checkStory(old.get);
  await old.get('begin').fire();
  assert.equal(old.posts.length,0);
  const {get, choices, posts, body} = await climb(sample);
  assert.equal(body.dataset.screen, 'intro');
  assert.equal(get('source').hidden, false);
  assert.match(get('notice').textContent, /Fates/);
  checkStory(get);
  assert.equal(posts.length, 0);
  await get('begin').fire();
  checkStory(get);
  const poem = [];
  for (const [i, pick] of route.entries()) {
    assert.deepEqual(posts[i], {poemSoFar: poem.slice(), lineNumber:i + 1});
    poem.push(choices[pick].querySelector('.line').textContent);
    await choices[pick].fire();
    assert.equal(get('poem').children.length, i + 1);
    assert.equal(get('poem').children.at(-1).textContent, poem[i]);
  }
  assert.equal(posts.length, 8);
  assert.equal(body.dataset.screen, 'end');
  assert.match(get('ending').textContent, /stillness/);
  get('carry').fire();
  get('page-lines').children[4].fire();
  assert.equal(body.dataset.screen,'intro');
  assert.equal(get('opening').textContent,poem[4]);
  assert.match(get('promise').textContent,/shorter/i);
  assert.match(get('promise').textContent,/10 steps/);
  assert.equal(posts.length, 8);
  await get('begin').fire();
  assert.deepEqual(posts[8], {poemSoFar:[poem[4]], lineNumber:2});
  assert.equal(get('undo').disabled,true);
  assert.match(get('goal').textContent,/step 10/);
});

test('revising restores the choices and replaying a branch does not buy the same lines twice', async () => {
  const {get, choices, posts} = await climb(sample);
  await get('begin').fire();
  await choices[0].fire();
  const line = choices[2].querySelector('.line').textContent;
  get('undo').fire();
  assert.equal(get('poem').children.length,0);
  await choices[0].fire();
  assert.equal(choices[2].querySelector('.line').textContent,line);
  assert.equal(posts.length,2);
  get('undo').fire();
  await choices[2].fire();
  assert.equal(posts.length,3);
  assert.deepEqual(posts[2].poemSoFar, ['I feel the sun 1']);
});

test('offline ascent can be lost, revised and won without a single generation call', async () => {
  const {get, choices, posts, body, storage} = await climb(sample);
  get('written').fire();
  for (let i=0;i<8;i++) await choices[2].fire();
  assert.equal(body.dataset.screen,'end');
  assert.match(get('ending').textContent,/short/);
  get('revise').fire();
  get('hint').fire();
  assert.match(get('advice').textContent,/Revise/);
  for (let i=0;i<7;i++) get('undo').fire();
  for (const pick of route) await choices[pick].fire();
  assert.match(get('ending').textContent,/stillness/);
  get('again').fire();
  assert.equal(get('poem').children.length,0);
  assert.equal(posts.length,0);
  const reload = await climb(sample, enabled, storage);
  assert.equal(reload.get('chapter').textContent, 'Ascent 2');
  const fresh = await climb(sample);
  assert.equal(fresh.get('chapter').textContent, 'The bargain');
});

test('failed or malformed generations automatically switch to written verse and preserve the poem', async () => {
  for (const fail of [
    () => Response.json({code:'quota'}, {status:503}),
    () => Response.json({phrases:['bad']}),
    () => { throw new TypeError('offline'); },
  ]) {
    const {get, posts, choices} = await climb((signal, body) =>
      body.lineNumber === 1 ? sample(signal, body) : fail());
    await get('begin').fire();
    await choices[2].fire();
    assert.deepEqual(posts[1], {poemSoFar:['I feel the sun 1'],lineNumber:2});
    assert.equal(get('poem').children[0].textContent,'I feel the sun 1');
    assert.match(get('credit').textContent,/memory/i);
    checkStory(get);
    for (let i=0;i<7;i++) await choices[0].fire();
    assert.equal(get('poem').children.length,8);
    assert.equal(posts.length,2);
  }
});

test('the next ascent unlocks in the same tab after a cooldown, without a paid retry', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const {get, posts, choices} = await climb(limited);
  await get('begin').fire();
  for (const pick of route) await choices[pick].fire();
  get('again').fire();
  assert.equal(get('source').hidden, true);
  assert.match(get('notice').textContent, /Try again at/);
  checkStory(get);
  t.mock.timers.tick(44999);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(get('source').hidden, true);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(get('source').hidden, false);
  assert.equal(posts.length, 1);
});

test('a cooldown survives reload and the Fates only return to the poem on request', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const first = await climb((signal, body) => body.lineNumber === 1 ? sample(signal, body) : limited());
  await first.get('begin').fire();
  await first.choices[1].fire();
  const {get, posts} = await climb(sample, enabled, first.storage);
  assert.match(get('credit').textContent, /Try again at/);
  assert.equal(get('mode').hidden, true);
  assert.equal(get('poem').children[0].textContent, 'I walk in step 1');
  t.mock.timers.tick(45000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(get('mode').hidden, false);
  assert.equal(get('mode').textContent, 'Call the Fates');
  assert.equal(posts.length, 0);
  await get('mode').fire();
  assert.deepEqual(posts, [{poemSoFar:['I walk in step 1'], lineNumber:2}]);
  assert.equal(get('credit').textContent, '');
});

test('a failed startup check can be repeated without reloading or spending', async () => {
  const status = {...enabled, livePoetry:false};
  const {get, posts} = await climb(sample, status);
  assert.equal(get('retry').hidden, false);
  status.livePoetry = true;
  await get('retry').fire();
  assert.equal(get('source').hidden, false);
  assert.equal(get('retry').hidden, true);
  assert.equal(posts.length, 0);
});

test('going offline cancels pending suggestions and cannot be undone by a late reply', async () => {
  let finish, signal;
  const {get, posts, choices} = await climb(s => {
    signal=s;
    return new Promise(resolve=>{ finish=resolve; });
  });
  const pending=get('begin').fire();
  assert.equal(get('choices').hidden,true);
  assert.equal(get('status').textContent, 'The Fates are weaving the next three lines…');
  checkStory(get);
  get('use-book').fire();
  assert.equal(signal.aborted,true);
  const original=choices[0].querySelector('.line').textContent;
  finish(sample(null,{lineNumber:1}));
  await pending;
  assert.equal(choices[0].querySelector('.line').textContent,original);
  await choices[0].fire();
  assert.equal(posts.length,1);
});

test('reload restores a live draft without spending, and a previous free-text draft stays private', async () => {
  const storage = new Map([['sisyphus.draft.v1',JSON.stringify({history:[{line:'Only for me'}]})]]);
  const original=await climb(sample,enabled,storage);
  original.get('previous').fire();
  assert.equal(original.get('page-lines').children[0].textContent,'Only for me');
  await original.get('begin').fire();
  await original.choices[1].fire();
  const {get, choices, posts}=await climb(sample,enabled,storage);
  assert.equal(posts.length,0);
  assert.equal(get('poem').children[0].textContent,'I walk in step 1');
  assert.equal(get('continue-live').hidden,false);
  checkStory(get);
  await get('continue-live').fire();
  assert.equal(posts.length,0);
  await choices[1].fire();
  assert.deepEqual(posts,[{poemSoFar:['I walk in step 1','I walk in step 2'],lineNumber:3}]);
  get('mode').fire();
  await choices[2].fire();
  assert.equal(posts.length,1);
});
