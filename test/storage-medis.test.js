import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudStore } from '../medis/server/storage.mjs';

function fixture(handle) {
  let renewals = 0;
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    if (url.hostname === 'metadata.google.internal') {
      assert.equal(init.headers['Metadata-Flavor'], 'Google');
      return Response.json({ access_token: 'test' + ++renewals, expires_in: 3600 });
    }
    assert.equal(url.origin, 'https://storage.googleapis.com');
    assert.equal(init.headers.Authorization, 'Bearer test' + renewals);
    return handle(url, init, renewals);
  };
  return cloudStore({ bucket: 'unit.appspot.com', fetchImpl });
}

test('Scoped reads and conditional writes keep exact generations and binary contents', async () => {
  const bin = Buffer.from([0, 1, 255, 128]);
  const revision = '18014398509481987';
  const conditions = [];
  const store = fixture((url, init, tokens) => {
    assert.equal(tokens, 1);
    if (init.method === 'POST') {
      assert.equal(url.pathname, '/upload/storage/v1/b/unit.appspot.com/o');
      assert.equal(url.searchParams.get('name'), 'private-medis-v1/archive/entry');
      assert.deepEqual(init.body, bin);
      const condition = url.searchParams.get('ifGenerationMatch');
      conditions.push(condition);
      return new Response(null, { status: condition === revision ? 412 : 200 });
    }
    if (url.pathname.endsWith('/missing')) return new Response('NoSuchKey', { status: 404 });
    assert.equal(url.pathname, '/unit.appspot.com/private-medis-v1/archive/entry');
    return new Response(bin, { headers: { 'x-goog-generation': revision } });
  });
  assert.equal(await store.get('missing'), null);
  assert.equal(await store.put('archive/entry', bin), true);
  assert.deepEqual(await store.get('archive/entry'), { value: bin, generation: revision });
  assert.equal(await store.put('archive/entry', bin, revision), false);
  assert.deepEqual(conditions, ['0', revision]);
});

test('A rejected token is renewed, and provider errors cannot be mistaken for missing records', async () => {
  const store = fixture((url, init, tokens) => {
    if (tokens === 1) return new Response(null, { status: 401 });
    if (url.pathname.endsWith('/absent')) return new Response('NoSuchBucket', { status: 404 });
    if (url.pathname.endsWith('/denied')) return new Response('private detail', { status: 403 });
    return new Response('missing generation header');
  });
  await assert.rejects(store.get('absent'), /failed \(404\)/);
  await assert.rejects(store.get('denied'), { message: 'Storage request failed (403)' });
  await assert.rejects(store.get('other'), /Missing object generation/);
  await assert.rejects(store.get('../outside'), /Invalid storage key/);
  await assert.rejects(store.put('entry', Buffer.alloc(0), 123), /Invalid storage write/);
});
