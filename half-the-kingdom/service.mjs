import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { createGcsRoomStore } from './room-store.mjs';
import { handleRoomRequest } from './rooms.mjs';

const service = 'half-the-kingdom';
const api = '/api/half-the-kingdom/rooms';
const origins = new Set(['https://ignasz.uk', 'https://www.ignasz.uk']);
const allowedHeaders = new Set(['authorization', 'content-type']);

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

export function createKingdomServer(store = createGcsRoomStore()) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (req.method === 'GET' && path === '/health') {
        return json(res, 200, { ok: true, service, version: process.env.GAE_VERSION || 'local' });
      }
      if (path !== api && !path.startsWith(api + '/')) return json(res, 404, { error: 'Room endpoint not found.' });

      const origin = req.headers.origin;
      res.setHeader('Vary', 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
      if ((origin || req.method === 'POST' || req.method === 'OPTIONS') && !origins.has(origin)) {
        return json(res, 403, { error: 'Open this game on ignasz.uk.' });
      }
      if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
      if (req.method === 'OPTIONS') {
        const method = req.headers['access-control-request-method'];
        const headers = (req.headers['access-control-request-headers'] || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
        if (!['GET', 'POST'].includes(method) || headers.some(header => !allowedHeaders.has(header))) {
          return json(res, 403, { error: 'Unsupported game request.' });
        }
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Max-Age', '600');
        res.writeHead(204);
        return res.end();
      }
      if (req.method !== 'POST' && req.method !== 'GET') {
        res.setHeader('Allow', 'GET, POST, OPTIONS');
        return json(res, 405, { error: 'Unsupported game request.' });
      }
      const headers = new Headers();
      for (const key of ['authorization', 'content-type', 'content-length']) {
        if (typeof req.headers[key] === 'string') headers.set(key, req.headers[key]);
      }
      const init = { method: req.method, headers };
      if (req.method === 'POST') {
        if (headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          return json(res, 415, { error: 'Send a JSON game request.' });
        }
        init.body = Readable.toWeb(req);
        init.duplex = 'half';
      }
      const request = new Request('https://kingdom.invalid/api/rooms' + path.slice(api.length), init);
      const response = await handleRoomRequest(request, store);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.writeHead(response.status);
      res.end(await response.text());
    } catch {
      if (!res.headersSent) return json(res, 500, { error: 'The game service could not process this request.' });
      res.end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createKingdomServer().listen(Number(process.env.PORT || 8080), '0.0.0.0');
}
