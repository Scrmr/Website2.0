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

  async function checkAvailability() {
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
        if (['offline', 'quota', 'limited'].includes(code)) enabled = false;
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
    ready: checkAvailability(),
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
