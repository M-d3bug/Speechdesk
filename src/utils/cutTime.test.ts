import assert from 'node:assert/strict';
import test from 'node:test';
import {addCuts, toCleanTime, toOriginalTime} from './cutTime';

const cuts = [
  {start: 5, end: 6},
  {start: 2, end: 2.5},
];

test('times stay the same without cuts', () => {
  assert.equal(toOriginalTime(7), 7);
  assert.equal(toCleanTime(7, []), 7);
});

test('every cut before a moment moves it, in both directions', () => {
  assert.equal(toOriginalTime(1, cuts), 1);
  assert.equal(toOriginalTime(3, cuts), 3.5);
  assert.equal(toOriginalTime(6, cuts), 7.5);
  for (const sec of [0, 1.9, 3, 4.4, 6, 20]) assert.equal(toCleanTime(toOriginalTime(sec, cuts), cuts), sec);
});

test('inside a cut the shortened sound stands still', () => {
  assert.equal(toCleanTime(5.2, cuts), 4.5);
  assert.equal(toCleanTime(5.9, cuts), 4.5);
});

test('overlapping cuts count once', () => {
  assert.equal(toCleanTime(10, [{start: 1, end: 3}, {start: 2, end: 4}]), 7);
});

test('cuts made in already shortened sound are moved to the original', () => {
  assert.deepEqual(addCuts([{start: 2, end: 3}], [{start: 4, end: 5}]).at(-1), {start: 5, end: 6});
});
