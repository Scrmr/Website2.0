// Both games check availability without sending the player's writing.
(() => {
  'use strict';
  const server = location.origin === 'https://ignasz.uk'
    ? 'https://poemgenerator-492211.appspot.com'
    : ['http://127.0.0.1:5500', 'http://localhost:8080'].includes(location.origin)
      ? 'http://localhost:8080' : '';
  const anonymous = { credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' };
  let enabled = false;
  let ascent = false;
  let checking = null;
  let retryAt = 0;
  const cooldownKey = 'poetry.retry.v1';
  const maxWait = 31 * 86400;
  try {
    const at = Number(sessionStorage.getItem(cooldownKey));
    if (at > Date.now() && at <= Date.now() + maxWait * 1000) retryAt = at;
  } catch { /* Storage may be disabled. The server always enforces the limit. */ }

  function pause(seconds) {
    enabled = ascent = false;
    const delay = Number.isInteger(seconds) && seconds > 0 && seconds <= maxWait ? seconds : 60;
    retryAt = Date.now() + delay * 1000;
    try { sessionStorage.setItem(cooldownKey, String(retryAt)); } catch { /* In memory only. */ }
  }

  // Recheck configuration only. Never replay a generation request.
  function refresh() {
    if (Date.now() < retryAt) return Promise.resolve(false);
    if (checking) return checking;
    retryAt = 0;
    checking = checkAvailability().finally(() => { checking = null; });
    return checking;
  }

  async function checkAvailability() {
    enabled = ascent = false;
    if (!server) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(server + '/', { ...anonymous, method: 'GET', signal: controller.signal });
      if (!response.ok) return false;
      const data = await response.json();
      enabled = data?.livePoetry === true && data.poetryBudget === 'shared-v1';
      ascent = enabled && data.sisyphus === 'ascent-v1';
      return enabled;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  function problem(code) {
    const messages = {
      timeout: 'Writing took too long.',
      limited: 'The live writing limit has been reached. Try again later.',
      quota: 'Live writing is temporarily unavailable.',
      invalid_output: 'The new lines were incomplete.',
      invalid_input: 'Please shorten your text and try again.',
    };
    const retryable = ['timeout', 'invalid_output', 'unavailable'].includes(code);
    return Object.assign(new Error(messages[code] || 'Live writing is unavailable.'), { code, retryable });
  }

  async function post(path, body, signal) {
    if (!enabled) throw problem('offline');
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 18000);
    try {
      const response = await fetch(server + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: controller.signal,
        ...anonymous,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const code = response.status === 429 ? 'limited' : data?.code || 'unavailable';
        if (['offline', 'quota', 'limited'].includes(code) || response.headers?.has('Retry-After')) {
          pause(Number(response.headers?.get('Retry-After')));
        }
        throw problem(code);
      }
      if (!data) throw problem('invalid_output');
      return data;
    } catch (error) {
      if (signal?.aborted) throw error;
      if (controller.signal.aborted) throw problem('timeout');
      throw error.code ? error : problem('unavailable');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  window.Poetry = Object.freeze({
    ready: refresh(),
    refresh,
    get retryAt() { return retryAt; },
    get ascentReady() { return ascent; },
    async poem(theme, signal) {
      const result = await post('/generate-poem', { input: theme }, signal);
      if (typeof result.poem !== 'string' || !Array.isArray(result.encryptedWordIndices)) {
        throw problem('invalid_output');
      }
      return result;
    },
    async phrases(poemSoFar, signal) {
      const result = await post('/api/generatePhrases', {
        poemSoFar, lineNumber: poemSoFar.length + 1,
      }, signal);
      if (!Array.isArray(result.phrases) || result.phrases.length !== 3 ||
          !result.phrases.every(line => typeof line === 'string' && line.trim() && line.length <= 200 && !/[\r\n]/.test(line))) {
        throw problem('invalid_output');
      }
      return result.phrases;
    },
  });
})();
