// Loaded by both poetry games. Only an explicit live choice calls this service.
(() => {
  'use strict';
  const server = location.origin === 'https://ignasz.uk'
    ? 'https://poemgenerator-492211.appspot.com'
    : location.origin === 'http://127.0.0.1:5500' ? 'http://localhost:8080' : '';

  function problem(code) {
    const messages = {
      timeout: 'Writing took too long.',
      limited: 'The live writing limit has been reached. Try again later.',
      quota: 'Live writing is temporarily unavailable.',
      invalid_output: 'The new lines were incomplete.',
      invalid_input: 'Please shorten your text and try again.',
    };
    return Object.assign(new Error(messages[code] || 'Live writing is unavailable.'), { code });
  }

  async function post(path, body, signal) {
    if (!server && location.origin !== 'http://localhost:8080') throw problem('offline');
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 18000);
    try {
      const response = await fetch(server + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: controller.signal,
        credentials: 'omit', redirect: 'error',
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw problem(data?.code || 'unavailable');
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
      return result.phrases;
    },
  });
})();
