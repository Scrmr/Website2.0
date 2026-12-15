import { createServer } from 'node:http';
import { cloudStore } from './storage.mjs';
import { handler } from './handler.mjs';
import { vault } from './vault.mjs';

import { installCaptions } from './upgrade.mjs';

const key = Buffer.from(process.env.MEDIS_KEY || '', 'hex');
const store = vault(cloudStore(), key);
// The deployment health check must not succeed before verification.
await installCaptions(store);
const app = handler(store, key);
createServer({ requestTimeout: 30000 }, app).listen(Number(process.env.PORT || 8080));
