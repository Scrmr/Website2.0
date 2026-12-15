import { setTimeout as delay } from 'node:timers/promises';

const metadataRoot = 'http://metadata.google.internal/computeMetadata/v1/';
const storageRoot = 'https://storage.googleapis.com';

function objectName(key) {
  if (typeof key !== 'string' || key.length > 1000 ||
      key.split('/').some(part => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) {
    throw new Error('Invalid storage key');
  }
  return 'private-medis-v1/' + key;
}

// The caller encrypts the contents. Never include response bodies, tokens,
// bucket names or keys in errors that may reach application logs.
export function cloudStore({
  bucket = process.env.MEDIS_BUCKET,
  projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT,
  fetchImpl = fetch,
} = {}) {
  let token, refreshing;

  async function metadata(path, format) {
    try {
      const res = await fetchImpl(metadataRoot + path, {
        headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(3500),
      });
      if (res.ok) return await res[format]();
      await res.body?.cancel();
    } catch { /* Discard diagnostics from the metadata endpoint. */ }
    throw new Error('App Engine metadata unavailable');
  }

  async function bucketName() {
    if (!bucket) {
      projectId ||= (await metadata('project/project-id', 'text')).trim();
      bucket = projectId + '.appspot.com';
    }
    if (!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket)) throw new Error('Invalid storage bucket');
    return bucket;
  }

  async function accessToken() {
    if (token && token.expires > Date.now() + 60000) return token;
    refreshing ??= metadata('instance/service-accounts/default/token', 'json').then(data => {
      if (typeof data?.access_token !== 'string' || !data.access_token || !(data.expires_in > 0)) {
        throw new Error('Invalid service credentials');
      }
      token = { value: data.access_token, expires: Date.now() + 1000 * data.expires_in };
      return token;
    }).finally(() => { refreshing = undefined; });
    return refreshing;
  }

  async function request(url, init = {}) {
    // Retry only with the original write precondition. A stale edit must
    // never silently replace the work of another editor.
    const deadline = AbortSignal.timeout(12000);
    for (let attempt = 0; attempt < 3 && !deadline.aborted; attempt++) {
      const bearer = await accessToken();
      let res;
      try {
        res = await fetchImpl(url, {
          ...init, headers: { ...init.headers, Authorization: 'Bearer ' + bearer.value },
          redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(5000)]),
        });
      } catch { /* Network interruption or timeout. */ }
      if (res?.ok) return res;
      const status = res?.status;
      const body = res ? await res.text().catch(() => '') : '';
      if (status === 404 && !init.method && !body.includes('NoSuchBucket')) return null;
      if (status === 412 && init.method === 'POST') return null;
      if (status === 401 && attempt === 0) {
        if (token === bearer) token = undefined;
        continue;
      }
      const transient = !res || [408, 429, 500, 502, 503, 504].includes(status)
        || (status === 403 && /rateLimitExceeded/i.test(body));
      if (!transient || attempt === 2) throw new Error('Storage request failed (' + (status || 'network') + ')');
      // Cloud Storage can throttle back-to-back overwrites of one object.
      await delay(1100 * 2 ** attempt + Math.random() * 200, undefined, { signal: deadline });
    }
    throw new Error('Storage request timed out');
  }

  return {
    async get(key) {
      const name = objectName(key);
      const res = await request(storageRoot + '/' + await bucketName() + '/' + name);
      if (!res) return null;
      // XML downloads include the exact generation for these bytes. Keep
      // the 64-bit value as a string to avoid JavaScript precision loss.
      const generation = res.headers.get('x-goog-generation');
      if (!/^[1-9]\d*$/.test(generation)) throw new Error('Missing object generation');
      const value = Buffer.from(await res.arrayBuffer());
      return { value, generation };
    },
    async put(key, value, generation = '0') {
      const name = objectName(key);
      if (!Buffer.isBuffer(value) || typeof generation !== 'string' || !/^(?:0|[1-9]\d*)$/.test(generation)) {
        throw new Error('Invalid storage write');
      }
      const url = new URL(storageRoot + '/upload/storage/v1/b/' + await bucketName() + '/o');
      url.search = new URLSearchParams({ uploadType: 'media', name, ifGenerationMatch: generation, fields: 'generation' });
      const res = await request(url, {
        method: 'POST', body: value, headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (!res) return false;
      await res.body?.cancel();
      return true;
    },
  };
}
