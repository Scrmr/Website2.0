import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { createKingdomServer } from '../half-the-kingdom/service.mjs';
import { createMemoryRoomStore } from '../half-the-kingdom/room-store.mjs';
import { verifyKingdom } from './verify-kingdom.mjs';

async function verifyService(base, version) {
  const healthUrl = new URL('/health', base);
  // A just-promoted version can take a short time to appear at the service hostname.
  for (let attempt = 0; ; attempt++) {
    try {
      const health = await fetch(healthUrl, { signal: AbortSignal.timeout(15000) });
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { ok: true, service: 'half-the-kingdom', version });
      break;
    } catch (error) {
      if (attempt === 5) throw error;
      await wait(2500);
    }
  }
  const endpoint = new URL('/api/half-the-kingdom/rooms', base);
  async function call(method, headers, path = '') {
    return fetch(endpoint.href + path, { method, headers, signal: AbortSignal.timeout(15000) });
  }
  for (const origin of ['https://ignasz.uk', 'https://www.ignasz.uk']) {
    const response = await call('OPTIONS', {
      Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization',
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.match(response.headers.get('access-control-allow-headers') || '', /authorization/i);
  }
  const foreign = await call('POST', { Origin: 'https://example.com', 'Content-Type': 'application/json' });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  assert.equal((await call('POST', { 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await call('POST', { Origin: 'https://ignasz.uk', 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await call('POST', { Origin: 'https://ignasz.uk', 'Content-Type': 'application/json' }, '/000000000000000000000000/move')).status, 401);
  await verifyKingdom(base);
}

if (process.argv[2] === '--local') {
  const server = createKingdomServer(createMemoryRoomStore());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await verifyService('http://127.0.0.1:' + server.address().port, 'local');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
} else {
  assert.ok(process.env.BASE_URL && process.env.VERSION_ID, 'A service URL and version are required.');
  await verifyService(process.env.BASE_URL, process.env.VERSION_ID);
}
