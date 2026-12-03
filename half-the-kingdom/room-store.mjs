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
    for (let attempt = 0; attempt < 3; attempt++) {
      const bearer = await accessToken();
      let response;
      try {
        response = await fetchImpl(url, {
          ...init, redirect: 'error', signal: AbortSignal.timeout(5000),
          headers: { ...init.headers, Authorization: 'Bearer ' + bearer },
        });
      } catch {
        if (attempt === 2) throw new RoomStoreUnavailable('Could not reach Cloud Storage.');
      }
      if (response) {
        if (response.status === 401 && attempt === 0) {
          if (token?.value === bearer) token = undefined;
        } else if (!transient.has(response.status) || attempt === 2) {
          return response;
        }
        await response.body?.cancel();
      }
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1) + Math.random() * 150));
    }
  }

  function objectName(id) {
    if (!roomIdPattern.test(id)) throw new RoomStoreUnavailable('Invalid room identifier.');
    return 'half-the-kingdom/rooms/' + id + '.json';
  }

  async function failure(response, action) {
    await response.body?.cancel();
    throw new RoomStoreUnavailable('Cloud Storage ' + action + ' failed (' + response.status + ').');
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
    const url = new URL(storageRoot + '/upload/storage/v1/b/' + await bucketName() + '/o');
    url.search = new URLSearchParams({
      uploadType: 'media', name: objectName(room.id), ifGenerationMatch: expectedGeneration, fields: 'generation',
    });
    const response = await request(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(room),
    });
    if (response.status === 412) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) return failure(response, 'write');
    const resource = await response.json();
    return { ...room, generation: requireGeneration(resource.generation) };
  }

  return roomOperations(find, replace);
}
