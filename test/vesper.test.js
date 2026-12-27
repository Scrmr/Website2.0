import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';

const root = new URL('../vesper/', import.meta.url);
const file = path => readFile(new URL(path, root));

test('Vesper links home and loads the web player with browser saves enabled', async () => {
  const html = (await file('index.html')).toString();
  assert.match(html, /href="\.\.\/" aria-label="Home/);
  assert.match(html, /<canvas id="game"/);
  const version = '0.8.0';
  assert.ok(html.includes(`src="./player.js?v=${version}"`));
  await file('vesper.css');
  await file('../images/vesper.svg');
  const player = (await file('player.js')).toString();
  assert.match(player, /autoSyncPersistentDataPath:\s*true/);
  assert.ok(player.includes(`const version = '${version}'`));
  assert.match(player, /productVersion:\s*version/);
  assert.ok(player.includes("build + suffix + '?v=' + version"));
  assert.match(player, /\.\/Build\/Vesper/);
  for (const suffix of ['.data.unityweb', '.framework.js.unityweb', '.wasm.unityweb', '.loader.js']) {
    assert.ok(player.includes(`asset('${suffix}')`), suffix);
  }
});

test('the Unity export is complete and can decompress on static hosting', async () => {
  const readBuild = async part => gunzipSync(await file('Build/Vesper.' + part + '.unityweb'));
  assert.match((await file('Build/Vesper.loader.js')).toString(), /function createUnityInstance\(/);
  assert.ok((await readBuild('framework.js')).includes('unityFramework'));
  assert.ok(WebAssembly.validate(await readBuild('wasm')));
  const data = await readBuild('data');
  assert.equal(data.subarray(0, 16).toString(), 'UnityWebData1.0\0');
  const header = data.readUInt32LE(16);
  assert.ok(header > 20 && header <= data.length);
  for (let offset = 20; offset < header;) {
    const start = data.readUInt32LE(offset);
    const length = data.readUInt32LE(offset + 4);
    const nameLength = data.readUInt32LE(offset + 8);
    assert.ok(start >= header && start + length <= data.length);
    offset += 12 + nameLength;
    assert.ok(offset <= header);
  }
});
