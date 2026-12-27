import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createPoetryHandlers } from '../poetry-api.js';

const poem = 'Silver rivers carry dreams,\nGolden mornings gather light.';
const phrases = ['A quiet river wakes', 'The morning finds its voice', 'Beyond the stars we wander'];

function harness(overrides = {}, complete = request => ({
  choices: [{ message: { content: request.response_format ? JSON.stringify({ phrases }) : poem } }],
})) {
  const calls = [];
  let clock = 0;
  const api = createPoetryHandlers({
    env: { OPENAI_API_KEY: 'test-only', POETRY_ENABLED: '1', ...overrides },
    now: () => clock,
    createClient(options) {
      assert.equal(options.maxRetries, 0);
      assert.equal(options.timeout, 12_000);
      const create = (request, config) => {
        calls.push(request);
        return complete(request, config);
      };
      return { chat: { completions: { create } } };
    },
  });
  const send = async (name = 'poem', body = { input: 'Morning' }) => {
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      headers: {},
      set(key, value) { this.headers[key] = value; },
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; },
    });
    await api[name]({ body }, res);
    assert.equal(res.listenerCount('close'), 0);
    return res;
  };
  return { send, calls, advance: ms => { clock += ms; } };
}

test('live generation can be disabled and fails closed on missing keys or invalid limits', async () => {
  for (const settings of [
    { OPENAI_API_KEY: '' }, { POETRY_ENABLED: undefined }, { POETRY_ENABLED: '0' }, { POETRY_CALLS_PER_MINUTE: '0' },
    { POETRY_CALLS_PER_DAY: 'invalid' },
  ]) {
    const h = harness(settings);
    assert.equal((await h.send()).statusCode, 503);
    assert.equal((await h.send('phrases', {})).body.code, 'offline');
    assert.equal(h.calls.length, 0);
  }
});

test('both games share rolling minute and daily limits, and invalid inputs cost nothing', async () => {
  const h = harness({ POETRY_CALLS_PER_MINUTE: '2', POETRY_CALLS_PER_DAY: '3', OPENAI_MODEL: 'override' });
  assert.equal((await h.send('poem', { input: '' })).statusCode, 400);
  assert.equal((await h.send()).body.poem, poem);
  assert.equal(h.calls[0].model, 'override');
  h.advance(15_000);
  assert.deepEqual((await h.send('phrases', {})).body.phrases, phrases);
  const limited = await h.send();
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers['Retry-After'], '45');
  assert.equal(h.calls.length, 2);
  h.advance(45_000);
  assert.equal((await h.send()).statusCode, 200);
  h.advance(60_000);
  assert.equal((await h.send('phrases', {})).headers['Retry-After'], '86280');
  assert.equal(h.calls.length, 3);
  h.advance(86_280_000);
  assert.equal((await h.send('phrases', {})).statusCode, 200);
});

test('timeouts and failures count against the budget and never expose the error text', async () => {
  for (const [failure, status, code] of [
    [{ name: 'APIConnectionTimeoutError' }, 504, 'timeout'],
    [{ status: 429, code: 'insufficient_quota' }, 503, 'quota'],
    [{ status: 429, code: 'rate_limit_exceeded' }, 503, 'unavailable'],
    [{ status: 500 }, 503, 'unavailable'],
  ]) {
    const h = harness({ POETRY_CALLS_PER_MINUTE: '1' }, () => {
      throw Object.assign(new Error('private text'), failure);
    });
    const response = await h.send();
    assert.equal(response.statusCode, status);
    assert.equal(response.body.code, code);
    assert.doesNotMatch(response.body.error, /private text/);
    assert.equal((await h.send()).statusCode, 429);
    assert.equal(h.calls.length, 1);
  }
});

test('invalid, incomplete and refused poems cannot create unwinnable puzzles', async () => {
  for (const choice of [
    { message: { content: 'a\nb' } }, { message: { content: null } },
    { message: { content: poem }, finish_reason: 'length' },
    { message: { content: poem, refusal: 'refused' } },
  ]) {
    const h = harness({}, () => ({ choices: [choice] }));
    const response = await h.send();
    assert.equal(response.statusCode, 502);
    assert.equal(response.body.code, 'invalid_output');
  }
});
