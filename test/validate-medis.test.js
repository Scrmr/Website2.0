import test from 'node:test';
import assert from 'node:assert/strict';
import { validTree, validSave } from '../medis/server/validate.mjs';

const card = id => ({
  id, name: id, branch: 'other', born: '', died: '', place: '',
  level: 'unknown', facts: [['likely', 'sample', 'source']],
});
const edge = (a, b, kind = 'parent') => [a, b, kind, 'family', ''];
const tree = (...links) => ({ people: ['a', 'b', 'c'].map(card), links });

test('accepts multiple parents and non-parent links, rejects invalid relatives', () => {
  assert.ok(validTree(tree(edge('a', 'b'), edge('c', 'b'), edge('a', 'c', 'partner'))));
  for (const links of [
    [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')],
    [edge('a', 'b', 'sibling'), edge('b', 'a', 'sibling')],
    [edge('a', 'a')], [edge('a', 'missing')], [edge('a', 'b', 'unknown')], [null],
  ]) assert.equal(validTree(tree(...links)), false);
});

test('checks revision, label, profile and evidence boundaries', () => {
  const sample = { rev: 0, label: 'edit', data: tree() };
  assert.ok(validSave(sample));
  assert.equal(validSave(null), false);
  assert.equal(validSave({}), false);
  for (const invalid of [{ rev: -1 }, { rev: 0.5 }, { label: '' }, { label: 'a'.repeat(241) }]) {
    assert.equal(validSave({ ...sample, ...invalid }), false);
  }
  for (const patch of [
    { id: 'b' }, { id: '/' }, { name: ' ' }, { icon: null }, { place: 'a'.repeat(501) },
    { facts: [['doc', '']] }, { facts: [['guess', '', 'a'.repeat(4001)]] }, { level: 'invented' },
  ]) {
    const data = tree();
    Object.assign(data.people[0], patch);
    assert.equal(validTree(data), false);
  }
});
