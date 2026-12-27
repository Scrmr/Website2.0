import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createPoetryHandlers } from '../poetry-api.js';
import { createPoetryBudget } from '../poetry-budget.js';

const poem = 'Silver rivers carry dreams,\nGolden mornings gather light.';
const phrases = ['A quiet river wakes', 'The morning finds its voice', 'Beyond the stars we wander'];

function harness(overrides = {}, complete = request => ({
  choices: [{ message: { content: request.response_format ? JSON.stringify({ phrases }) : poem } }],
}), options = {}) {
  const calls = [];
  const reservations = [];
  let clock = 0;
  let state = null;
  let active;
  const budget = createPoetryBudget({
    now: () => clock,
    store: { async update(change) {
      const next = change(state);
      if (next.state !== null) state = next.state;
      return next.result;
    } },
  });
  const api = createPoetryHandlers({
    env: { OPENAI_API_KEY: 'test-only', POETRY_ENABLED: '1', ...overrides },
    budget: options.noBudget ? undefined : {
      reserve(id, bytes) {
        reservations.push({ id, bytes });
        if (options.disconnect) active.emit('close');
        return options.reserve?.(id, bytes) ?? budget.reserve(id, bytes);
      },
    },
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
  const send = async (name = 'poem', body = { input: 'Morning' }, forwarded = '') => {
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      headers: {},
      set(key, value) { this.headers[key] = value; },
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; },
    });
    active = res;
    await api[name]({ body, headers: { 'x-forwarded-for': forwarded } }, res);
    assert.equal(res.listenerCount('close'), 0);
    return res;
  };
  return { send, calls, reservations, advance: ms => { clock += ms; } };
}

test('live generation fails closed on missing keys, missing budget or no activation', async () => {
  for (const settings of [
    { OPENAI_API_KEY: '' }, { POETRY_ENABLED: undefined }, { POETRY_ENABLED: '0' },
    { POETRY_ENABLED: 'yes' },
  ]) {
    const h = harness(settings);
    assert.equal((await h.send()).statusCode, 503);
    assert.equal((await h.send('phrases', {})).body.code, 'offline');
    assert.equal(h.calls.length, 0);
    assert.equal(h.reservations.length, 0);
  }
  assert.equal((await harness({}, undefined, { noBudget: true }).send()).body.code, 'offline');
});

test('both games share one rolling budget, with no reservation on invalid or excessive input', async () => {
  const h = harness({ OPENAI_MODEL: 'override' });
  assert.equal((await h.send('poem', { input: '' })).statusCode, 400);
  assert.equal((await h.send('phrases', { poemSoFar: Array(7).fill('空'.repeat(200)) })).statusCode, 400);
  assert.equal(h.reservations.length, 0);
  assert.equal((await h.send()).body.poem, poem);
  assert.equal(h.calls[0].model, 'gpt-6-luna');
  assert.equal(h.calls[0].service_tier, 'default');
  assert.equal(h.calls[0].max_completion_tokens, 256);
  h.advance(15_000);
  assert.deepEqual((await h.send('phrases', {})).body.phrases, phrases);
  for (let i = 0; i < 2; i++) {
    assert.equal(h.reservations[i].bytes, Buffer.byteLength(JSON.stringify(h.calls[i])));
  }
  for (let i = 2; i < 48; i++) assert.equal((await h.send()).statusCode, 200);
  const limited = await h.send();
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers['Retry-After'], '45');
  assert.equal(limited.headers['Access-Control-Expose-Headers'], 'Retry-After');
  assert.equal(h.calls.length, 48);
  h.advance(45_000);
  assert.equal((await h.send()).statusCode, 200);
});

test('Sisyphus asks once per turn and keeps the three gestures in order through the last line', async () => {
  const options = [
    'The stone takes my shoulder as its own.',
    'I count the swifts above the path.',
    'A little shade collects beneath my thumb.',
  ];
  const h = harness({}, () => ({ choices: [{ message: {
    content: JSON.stringify({ phrases: options }),
  } }] }));
  const lines = [
    'A moth sleeps in the fold of my shirt.',
    'I bend into the curve of granite.',
    'One wing brushes my wrist.',
    'I keep my elbows close.',
    'A single pebble finds my sandal.',
    'I lean into the wind.',
    'My sleeve fills like a sail.',
  ];
  const prompts = new Set();
  for (let i = 0; i < 8; i++) {
    const input = { poemSoFar: lines.slice(0, i), lineNumber: i + 1 };
    const response = await h.send('phrases', input);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, { phrases: options });
    assert.equal(h.reservations.length, i + 1);
    assert.equal(h.calls.length, i + 1);
    const call = h.calls[i];
    assert.equal(call.model, 'gpt-6-luna');
    assert.equal(call.max_completion_tokens, 256);
    assert.equal(call.response_format.json_schema.strict, true);
    assert.deepEqual(JSON.parse(call.messages[1].content), input);
    const prompt = call.messages[0].content;
    prompts.add(prompt);
    assert.match(prompt, /^I\b/.test(lines[i - 1] || '') ? /None may begin/ : /At most one may begin/);
    assert.match(prompt, /Avoid nouns from the last line/);
    assert.match(prompt, /Sisyphus.*Push:.*Hold:.*Ease:/);
    assert.match(prompt, i === 0 ? /dawn/ : i === 7 ? /Close the poem.*earlier image/ : /Follow the last line/);
    assert.doesNotMatch(prompt, /A moth sleeps/);
    assert.ok(h.reservations[i].bytes < 2048);
  }
  assert.equal(prompts.size, 8);
});

test('Sisyphus rejects repeats, labels and malformed options without buying replacements', async () => {
  const previous = 'The wind pulls at my sleeve.';
  const first = 'I set my heel against the slope.';
  const second = 'Dust catches on my tongue.';
  for (const bad of [
    'the WIND pulls at my sleeve!', 'Dust   catches on my tongue',
    'Push: I dig my heels in.', 'Hold — I remember the sea.', '[Ease] The air tastes sweet.',
    '1. A mark on the stone.', 'III) I can breathe again.', 'Quiet.', 'A line\nsplit apart',
    'A line\u2028split apart', 'A child '.repeat(8), '— — —',
  ]) {
    const h = harness({}, () => ({ choices: [{ message: {
      content: JSON.stringify({ phrases: [first, second, bad] }),
    } }] }));
    const result = await h.send('phrases', { poemSoFar: [previous], lineNumber: 2 });
    assert.equal(result.statusCode, 502);
    assert.equal(result.body.code, 'invalid_output');
    assert.equal(h.calls.length, 1);
    assert.equal(h.reservations.length, 1);
  }
});

test('trusted App Engine suffix gives a stable anonymous visitor across games', async () => {
  const h = harness({ GAE_ENV: 'standard' });
  await h.send('poem', { input: 'Morning' }, '192.0.2.1, 203.0.113.1, 198.51.100.1');
  await h.send('phrases', {}, '203.0.113.1, 198.51.100.2');
  await h.send('phrases', {}, '203.0.113.2, 198.51.100.1');
  await h.send('phrases', {}, '203.0.113.1');
  await h.send('phrases', {}, '203.0.113.2, bogus');
  const [a, b, c, d, e] = h.reservations.map(r => r.id);
  assert.match(a, /^[a-f0-9]{32}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(d, e);
  assert.notEqual(a, d);
});

test('no upstream call on ambiguous storage or disconnect during the reservation', async () => {
  const h = harness({}, undefined, { reserve: () => ({ allowed: false, unavailable: true }) });
  assert.equal((await h.send()).statusCode, 503);
  assert.equal(h.calls.length, 0);
  const cancelled = harness({}, undefined, { disconnect: true });
  await cancelled.send();
  assert.equal(cancelled.calls.length, 0);
});

test('timeouts and failures count against the budget and never expose the error text', async () => {
  for (const [failure, status, code] of [
    [{ name: 'APIConnectionTimeoutError' }, 504, 'timeout'],
    [{ status: 429, code: 'insufficient_quota' }, 503, 'quota'],
    [{ status: 429, code: 'project_spend_limit_exceeded' }, 503, 'quota'],
    [{ status: 429, code: 'rate_limit_exceeded' }, 503, 'unavailable'],
    [{ status: 500 }, 503, 'unavailable'],
  ]) {
    let available = true;
    const h = harness({}, () => {
      throw Object.assign(new Error('private text'), failure);
    }, { reserve: () => {
      const allowed = available;
      available = false;
      return { allowed, retryAfter: 60 };
    } });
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
