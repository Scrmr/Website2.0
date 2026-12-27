import { setTimeout as delay } from 'node:timers/promises';

const TOKEN_URL = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
const OBJECT = 'poetry/budget-v1.json';
const MIN_WRITE_GAP = 1100;
const MAX_BYTES = 16_384;
const MAX_LEDGER_BYTES = 65_536; // 1,200 timestamp/hash pairs plus the envelope.
const generationOK = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
const isState = value => !!value && typeof value === 'object' && !Array.isArray(value);

// Never propagate response bodies, authorization headers or raw network errors.
class PoetryStoreError extends Error {
  constructor(operation, status = 0) {
    super('Poetry ledger ' + operation + (status ? ' HTTP ' + status : ''));
    this.name = 'PoetryStoreError';
    this.status = status;
    this.operation = operation;
  }
}

async function json(response, operation, limit = MAX_BYTES) {
  try {
    const text = await response.text();
    if (Buffer.byteLength(text) <= limit) return JSON.parse(text);
  } catch { /* Fail closed on truncated or ambiguous responses. */ }
  throw new PoetryStoreError(operation + ' invalid response');
}

export function createPoetryStore({ projectId, fetchImpl = fetch, now = Date.now, sleep = delay }) {
  if (typeof projectId !== 'string' || !/^[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(projectId)) {
    throw new PoetryStoreError('invalid project');
  }
  const bucket = projectId + '.appspot.com';
  const readURL = 'https://storage.googleapis.com/' + bucket + '/' + OBJECT;
  const writeURL = 'https://storage.googleapis.com/upload/storage/v1/b/' + bucket +
    '/o?uploadType=media&name=' + encodeURIComponent(OBJECT) + '&fields=generation&ifGenerationMatch=';
  let token, refreshAt = 0, refreshing;

  async function request(operation, url, options, signal) {
    const response = await fetchImpl(url, { ...options, signal, redirect: 'error', cache: 'no-store' });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401) refreshAt = 0;
      throw new PoetryStoreError(operation, Number.isInteger(response.status) ? response.status : 0);
    }
    return response;
  }

  async function refresh(signal) {
    const at = now();
    const response = await request('metadata', TOKEN_URL, {
      method: 'GET', headers: { 'Metadata-Flavor': 'Google' },
    }, signal);
    const data = await json(response, 'metadata');
    if (typeof data?.access_token !== 'string' || !data.access_token || /\s/.test(data.access_token) ||
        !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0) {
      throw new PoetryStoreError('invalid metadata');
    }
    token = data.access_token;
    refreshAt = at + (data.expires_in - 60) * 1000;
    return token;
  }

  async function authorization(signal) {
    if (now() < refreshAt) return 'Bearer ' + token;
    refreshing ??= refresh(signal).finally(() => { refreshing = undefined; });
    return 'Bearer ' + await refreshing;
  }

  async function read(signal) {
    const response = await request('read', readURL, {
      method: 'GET', headers: { Authorization: await authorization(signal), 'Cache-Control': 'no-cache' },
    }, signal);
    // Generation is an opaque decimal string and can exceed Number.MAX_SAFE_INTEGER.
    const generation = response.headers.get('x-goog-generation');
    const envelope = await json(response, 'read', MAX_LEDGER_BYTES);
    if (!generationOK(generation) || !Number.isSafeInteger(envelope?.writtenAt) ||
        envelope.writtenAt < 0 || envelope.writtenAt > now() + MIN_WRITE_GAP ||
        (envelope.state === null ? typeof envelope.initialized !== 'boolean'
          : !isState(envelope.state) || Object.hasOwn(envelope, 'initialized'))) {
      throw new PoetryStoreError('invalid snapshot');
    }
    return { ...envelope, generation };
  }

  async function write(previous, envelope, signal) {
    if (previous) {
      const wait = previous.writtenAt + MIN_WRITE_GAP - now();
      if (wait > 0) await sleep(wait, undefined, { signal });
    }
    const headers = { Authorization: await authorization(signal), 'Content-Type': 'application/json' };
    const body = JSON.stringify({ ...envelope, writtenAt: now() });
    if (Buffer.byteLength(body) > MAX_LEDGER_BYTES) throw new PoetryStoreError('oversize snapshot');
    const generation = previous?.generation ?? '0';
    const response = await request('write', writeURL + generation, { method: 'POST', headers, body }, signal);
    const saved = await json(response, 'write');
    if (!generationOK(saved?.generation) || saved.generation === generation) {
      throw new PoetryStoreError('unconfirmed write');
    }
  }

  async function run(action, timeout) {
    const signal = AbortSignal.timeout(timeout);
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          signal.throwIfAborted();
          return await action(signal);
        } catch (error) {
          if (!(error instanceof PoetryStoreError) || attempt >= 4) throw error;
          // A conflict requires fresh data and a fresh decision. Never replay
          // an ambiguous write, even after a timeout or server-side failure.
          if (error.operation === 'write' && error.status === 412) continue;
          if (error.status !== 429) throw error;
          await sleep(MIN_WRITE_GAP, undefined, { signal });
        }
      }
    } catch (error) {
      if (error instanceof PoetryStoreError) throw error;
      throw new PoetryStoreError(signal.aborted ? 'timeout' : 'operation failed');
    }
  }

  return {
    async prepare({ initialize = false } = {}) {
      // Only the keyless bootstrap may create a ledger. The second conditional
      // write proves overwrite access before paid instances can use it.
      let mayCreate = initialize === true;
      return run(async signal => {
        let current;
        try {
          current = await read(signal);
        } catch (error) {
          if (!mayCreate || error.operation !== 'read' || error.status !== 404) throw error;
          try {
            await write(null, { state: null, initialized: false }, signal);
          } catch (failure) {
            if (failure.status === 412) mayCreate = false;
            throw failure;
          }
          mayCreate = false;
          current = await read(signal);
        }
        mayCreate = false;
        if (current.initialized === false && initialize === true) {
          await write(current, { state: null, initialized: true }, signal);
          current = await read(signal);
        }
        if (current.initialized === false) throw new PoetryStoreError('initialization incomplete');
        return true;
      }, 8000);
    },
    async update(change) {
      return run(async signal => {
        const current = await read(signal);
        if (current.initialized === false) throw new PoetryStoreError('initialization incomplete');
        const { state, result } = change(current.state);
        if (state === null && !result?.allowed) return result;
        if (!isState(state)) throw new PoetryStoreError('invalid update');
        await write(current, { state }, signal);
        return result;
      }, 5000);
    },
  };
}
