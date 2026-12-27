import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const page = new URL('../probability/', import.meta.url);
const html = await readFile(new URL('index.html', page), 'utf8');
const script = await readFile(new URL('probability.js', page), 'utf8');
const models = ['freq', 'order1', 'order4', 'ensemble'];

function element() {
  return {
    classList: { add() {}, remove() {}, toggle() {} },
    firstElementChild: {},
    querySelector: () => null,
    setAttribute(key, value) { this[key] = value; },
    addEventListener(event, action) { this[event] = action; },
  };
}

function game() {
  const ids = new Map([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => [id, element()]));
  const buttons = [...html.matchAll(/data-model="(\w+)" data-chart="(\w+)"/g)]
    .map(([, model, chart]) => Object.assign(element(), { dataset: { model, chart } }));
  const rows = models.map(() => ({ hidden: true }));
  const get = id => ids.get(id);
  const document = Object.assign(element(), {
    getElementById: get,
    querySelectorAll(selector) {
      if (selector === '.next-guess-row') return rows;
      if (selector === '.chart-btn') return buttons;
      return buttons.filter(b => selector === '.chart-btn[data-model="' + b.dataset.model + '"]');
    },
  });
  const context = vm.createContext({ document, setTimeout() {}, clearTimeout() {} });
  vm.runInContext(script, context);
  document.DOMContentLoaded();
  return {
    get, buttons, rows,
    press: key => document.keypress({ key }),
    state: () => JSON.parse(vm.runInContext(
      'JSON.stringify({pending, correct, attempts, accuracyHistory, guessHistory, userInputHistory})', context)),
  };
}

test('Probability keeps the original scores, cold starts and A/D keyboard and button behaviour', () => {
  const { state, get, press } = game();
  press('x');
  get('buttonA').click();
  assert.equal(get('buttonPressCount').textContent, '1');
  assert.equal(get('pressLabel').textContent, 'press');
  assert.equal(state().guessHistory.length, 0);
  assert.deepEqual(state().pending, { freq: 'a', order1: null, order4: 'a', ensemble: 'a' });
  get('buttonD').click();
  assert.match(get('freqChart').innerHTML, /left:50%;top:100%/);
  assert.match(get('order1Chart').innerHTML, /No predictions scored yet/);

  // Replay the same mixed sequence against all four algorithms.
  for (const key of 'DAdaAADddADDaDDA') press(key);
  assert.equal(get('buttonPressCount').textContent, '18');
  assert.equal(get('pressLabel').textContent, 'presses');
  assert.deepEqual(state().correct, { freq: 5, order1: 4, order4: 4, ensemble: 5 });
  assert.deepEqual(state().attempts, { freq: 17, order1: 15, order4: 17, ensemble: 17 });
  assert.deepEqual(models.map(id => get(id + 'Accuracy').textContent), ['29%', '27%', '24%', '29%']);
  for (const model of models) {
    assert.match(get(model + 'Chart').innerHTML, /<polyline/);
    assert.doesNotMatch(get(model + 'Chart').innerHTML, /NaN|undefined/);
  }
});

test('Probability chart modes stay independent and showing guesses survives reset', () => {
  const { buttons, rows, press, get, state } = game();
  const initial = state();
  assert.equal(buttons.length, 8);
  get('togglePredictions').click();
  assert.ok(rows.every(row => !row.hidden));
  const hitMiss = buttons.find(b => b.dataset.model === 'freq' && b.dataset.chart === 'hitmiss');
  hitMiss.click();
  assert.equal(hitMiss['aria-pressed'], 'true');
  for (const key of 'aad') press(key);
  const chart = get('freqChart');
  assert.match(chart.firstElementChild.innerHTML, /Hit. Predicted A, actual A/);
  assert.match(chart.firstElementChild.innerHTML, /Miss. Predicted A, actual D/);
  assert.match(get('ensembleChart').innerHTML, /<polyline/);
  get('resetButton').click();
  assert.deepEqual(state(), initial);
  assert.ok(rows.every(row => !row.hidden));
  assert.match(chart.innerHTML, /No guesses yet/);
  assert.equal(get('buttonPressCount').textContent, '0');
  assert.equal(get('freqAccuracy').textContent, '—');
  get('togglePredictions').click();
  assert.ok(rows.every(row => row.hidden));
});
