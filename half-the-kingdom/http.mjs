import { Readable } from 'node:stream';
import { handleRoomRequest } from './rooms.mjs';
import { createGcsRoomStore, createMemoryRoomStore } from './room-store.mjs';

const route = '/api/half-the-kingdom/rooms';

// Mount before Express's JSON parser so the room API can enforce its own body limit.
export function mountKingdomRooms(app) {
  const store = process.env.GAE_ENV === 'standard' || process.env.KINGDOM_BUCKET
    ? createGcsRoomStore({ bucket: process.env.KINGDOM_BUCKET, projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT })
    : createMemoryRoomStore();
  app.use(route, async (req, res, next) => {
    try {
      if (req.method === 'POST' && !req.is('application/json')) {
        return res.status(415).json({ error: 'Send a JSON game request.' });
      }
      const options = { method: req.method, headers: new Headers() };
      for (const key of ['authorization', 'content-type', 'content-length']) {
        if (req.headers[key]) options.headers.set(key, req.headers[key]);
      }
      if (req.method === 'POST') {
        options.body = Readable.toWeb(req);
        options.duplex = 'half';
      }
      const suffix = req.originalUrl.slice(route.length);
      const request = new Request('https://kingdom.invalid/api/rooms' + suffix, options);
      const result = await handleRoomRequest(request, store);
      result.headers.forEach((value, key) => res.setHeader(key, value));
      res.status(result.status).send(await result.text());
    } catch (error) {
      next(error);
    }
  });
}
