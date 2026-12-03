// Each mutation replaces one whole room, conditional on the exact snapshot read.
// The public move number and the storage generation serve separate purposes.
function roomOperations(find, replace) {
  return {
    find,
    createIfAbsent(room) {
      return replace(room, '0');
    },
    claimSeat({ generation, ...room }, eastHash) {
      if (room.eastHash) return null;
      return replace({ ...room, eastHash, version: room.version + 1 }, generation);
    },
    updateIfVersion({ generation, ...room }, game, rematchBits) {
      return replace({ ...room, game, rematchBits, version: room.version + 1 }, generation);
    },
  };
}

class RoomStoreUnavailable extends Error {
  constructor(message) {
    super(message);
    this.name = 'RoomStoreUnavailable';
  }
}

// For local play and tests. An active room retains its seat on every visit.
export function createMemoryRoomStore({ maxRooms = 500, ttlMs = 72 * 60 * 60 * 1000, now = Date.now } = {}) {
  const rooms = new Map();
  let generation = 0;

  function liveEntry(id) {
    const entry = rooms.get(id);
    if (entry && entry.expires > now()) return entry;
    rooms.delete(id);
    return null;
  }

  function find(id) {
    const entry = liveEntry(id);
    if (!entry) return null;
    entry.expires = now() + ttlMs;
    return structuredClone(entry.room);
  }

  function replace(room, expectedGeneration) {
    const entry = liveEntry(room.id);
    if ((entry?.room.generation ?? '0') !== expectedGeneration) return null;
    if (!entry && rooms.size >= maxRooms) {
      for (const id of rooms.keys()) liveEntry(id);
      if (rooms.size >= maxRooms) throw new RoomStoreUnavailable('Local room capacity reached.');
    }
    const next = { ...room, generation: String(++generation) };
    rooms.set(room.id, { room: structuredClone(next), expires: now() + ttlMs });
    return next;
  }
  return roomOperations(find, replace);
}

const metadataRoot = 'http://metadata.google.internal/computeMetadata/v1';
const storageRoot = 'https://storage.googleapis.com';
const roomIdPattern = /^[0-9a-f]{24}$/;
const bucketPattern = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const generationPattern = /^[1-9][0-9]*$/;
const transient = new Set([408, 429, 500, 502, 503, 504]);
const quotaReasons = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);
const knownReasons = new Set([...quotaReasons, 'forbidden', 'AccessDenied', 'insufficientPermissions', 'backendError', 'conditionNotMet']);
const writeIntervalMs = 1100;
const retryBudgetMs = 9500;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function storageReason(response) {
  // Error bodies can contain bucket names or identities. Log only known codes.
  const body = await response.clone().text().catch(() => '');
  try {
    const reasons = JSON.parse(body)?.error?.errors?.map(error => error.reason) || [];
    return reasons.find(reason => quotaReasons.has(reason)) || reasons.find(reason => knownReasons.has(reason));
  } catch {
    const code = /<Code>([a-zA-Z]+)<\/Code>/.exec(body)?.[1];
    return knownReasons.has(code) ? code : undefined;
  }
}

function retryAfterMs(response) {
  const value = response?.headers.get('Retry-After');
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, time - Date.now()) : 0;
}

function requireGeneration(value) {
  if (typeof value !== 'string' || !generationPattern.test(value)) {
    throw new RoomStoreUnavailable('Cloud Storage returned an invalid object generation.');
  }
  return value; // Google generations are 64-bit values; preserve all digits.
}

export function createGcsRoomStore({
  bucket = process.env.KINGDOM_BUCKET,
  projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT,
  fetchImpl = fetch,
} = {}) {
  let token;
  let refreshing;
  let resolvedBucket;

  async function metadata(path) {
    const response = await fetchImpl(metadataRoot + path, {
      headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new RoomStoreUnavailable('App Engine metadata request failed (' + response.status + ').');
    }
    return response;
  }

  async function bucketName() {
    if (resolvedBucket) return resolvedBucket;
    if (!bucket && !projectId) projectId = (await (await metadata('/project/project-id')).text()).trim();
    const name = bucket || projectId + '.appspot.com';
    if (!bucketPattern.test(name)) throw new RoomStoreUnavailable('Invalid room bucket configuration.');
    resolvedBucket = name;
    return name;
  }

  async function accessToken() {
    if (token && token.expires > Date.now() + 60000) return token.value;
    if (!refreshing) {
      refreshing = (async () => {
        const response = await metadata('/instance/service-accounts/default/token');
        const result = await response.json();
        if (typeof result.access_token !== 'string' || !result.access_token || !(Number(result.expires_in) > 0)) {
          throw new RoomStoreUnavailable('App Engine returned invalid service credentials.');
        }
        token = { value: result.access_token, expires: Date.now() + Number(result.expires_in) * 1000 };
        return token.value;
      })().finally(() => { refreshing = undefined; });
    }
    return refreshing;
  }

  async function request(url, init = {}) {
    // Generation preconditions make retries safe even when the first write
    // succeeded and its acknowledgement was lost.
    const deadline = Date.now() + retryBudgetMs;
    for (let attempt = 0; attempt < 4; attempt++) {
      const bearer = await accessToken();
      let response;
      try {
        response = await fetchImpl(url, {
          ...init, redirect: 'error', signal: AbortSignal.timeout(Math.max(1, Math.min(4500, deadline - Date.now()))),
          headers: { ...init.headers, Authorization: 'Bearer ' + bearer },
        });
      } catch {
        if (attempt === 3) throw new RoomStoreUnavailable('Cloud Storage network request failed after four attempts.');
      }
      if (response?.status === 401 && attempt === 0) {
        if (token?.value === bearer) token = undefined;
        await response.body?.cancel();
        continue;
      }
      if (response) {
        const throttled403 = response.status === 403 && quotaReasons.has(await storageReason(response));
        if ((!transient.has(response.status) && !throttled403) || attempt === 3) return response;
      }
      const backoff = writeIntervalMs * 2 ** attempt + Math.random() * 250;
      const delay = Math.max(backoff, retryAfterMs(response));
      if (Date.now() + delay + 200 >= deadline) {
        if (response) return response;
        throw new RoomStoreUnavailable('Cloud Storage network request exceeded the retry deadline.');
      }
      await response?.body?.cancel();
      await sleep(delay);
    }
  }

  function objectName(id) {
    if (!roomIdPattern.test(id)) throw new RoomStoreUnavailable('Invalid room identifier.');
    return 'half-the-kingdom/rooms/' + id + '.json';
  }

  async function failure(response, action) {
    const reason = await storageReason(response);
    await response.body?.cancel();
    throw new RoomStoreUnavailable('Cloud Storage ' + action + ' failed (' + response.status + (reason ? ', ' + reason : '') + ').');
  }

  async function find(id) {
    // An XML API GET supplies data and its x-goog-generation in the same
    // response, so a concurrent write cannot mix two object versions.
    const url = storageRoot + '/' + await bucketName() + '/' + objectName(id);
    const response = await request(url);
    if (response.status === 404) {
      const message = await response.text();
      if (message.includes('<Code>NoSuchBucket</Code>')) {
        throw new RoomStoreUnavailable('The configured room bucket does not exist.');
      }
      return null;
    }
    if (!response.ok) return failure(response, 'read');
    const generation = requireGeneration(response.headers.get('x-goog-generation'));
    const room = await response.json();
    if (room.id !== id || !Number.isSafeInteger(room.version) || !room.game) {
      throw new RoomStoreUnavailable('Cloud Storage returned an invalid room.');
    }
    return { ...room, generation };
  }

  async function replace(room, expectedGeneration) {
    if (expectedGeneration !== '0') requireGeneration(expectedGeneration);
    // GCS supports approximately one overwrite of an object per second.
    // The timestamp travels with the room across App Engine instances; rooms
    // created before this field was added still work through the retry path.
    if (expectedGeneration !== '0' && Number.isFinite(room.writtenAt)) {
      const wait = Math.min(writeIntervalMs, room.writtenAt + writeIntervalMs - Date.now());
      if (wait > 0) await sleep(wait);
    }
    const next = { ...room, writtenAt: Date.now() };
    const url = new URL(storageRoot + '/upload/storage/v1/b/' + await bucketName() + '/o');
    url.search = new URLSearchParams({
      uploadType: 'media', name: objectName(room.id), ifGenerationMatch: expectedGeneration, fields: 'generation',
    });
    const response = await request(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next),
    });
    if (response.status === 412) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) return failure(response, 'write');
    const resource = await response.json();
    return { ...next, generation: requireGeneration(resource.generation) };
  }

  return roomOperations(find, replace);
}
