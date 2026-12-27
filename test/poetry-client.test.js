import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import vm from 'node:vm';

const site = new URL('../', import.meta.url);
const script = await readFile(new URL('poetry.js', site), 'utf8');
function client(fetch, origin = 'https://ignasz.uk') {
  const window = {};
  vm.runInNewContext(script, { window, location: { origin }, fetch, AbortController, setTimeout, clearTimeout });
  return window.Poetry;
}

test('all five projects and both sets of local game assets resolve', async () => {
  const home = await readFile(new URL('index.html', site), 'utf8');
  const links = Array.from(home.matchAll(/<a href="([^"]+)"/g), m => m[1]);
  assert.equal(new Set(links).size, 5);
  for (const path of [...links, 'images/engravings.jpg', 'images/iz.svg']) {
    await access(new URL(path, site));
  }
  for (const path of ['caesar-poem/index.html', 'Sisyphus/index.html']) {
    const page = new URL(path, site);
    const html = await readFile(page, 'utf8');
    assert.doesNotMatch(html, /<script[^>]+src="[^"]*poetry\.js/);
    for (const [, asset] of html.matchAll(/(?:src|href)="([^"]+)"/g)) await access(new URL(asset, page));
  }
});

test('loading either game is free, and local previews cannot call production', async () => {
  let calls = 0;
  const api = client(() => { calls++; }, 'https://preview.invalid');
  await assert.rejects(api.poem('test'), { code: 'offline' });
  await assert.rejects(api.phrases([]), { code: 'offline' });
  assert.equal(calls, 0);
});

test('both live actions use the deployed routes, without automatic retries', async () => {
  const calls = [];
  const api = client(async (url, init) => {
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

test('provider failure, invalid response and cancellation leave control with the player', async () => {
  const offline = client(() => Response.json({code: 'quota'}, {status: 503}));
  await assert.rejects(offline.poem('dawn'), { code: 'quota' });
  const broken = client(() => new Response('Unavailable'));
  await assert.rejects(broken.phrases([]), { code: 'invalid_output' });
  const pending = client((url, {signal}) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  const controller = new AbortController();
  const request = pending.phrases([], controller.signal);
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
});
