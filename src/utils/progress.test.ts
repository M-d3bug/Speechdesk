import assert from 'node:assert/strict';
import test from 'node:test';
import {createProgressMeter} from './progress';

test('a saved model leaves nearly the whole bar to the recording', () => {
  const meter = createProgressMeter(0);
  meter.report({text: '', phase: 'load', fraction: 0.5}, 0);
  assert.ok(meter.report({text: '', phase: 'load', fraction: 1}, 400) <= 5);
  meter.report({text: '', phase: 'run'}, 500);
  assert.ok(meter.percentAt(500) <= 5);
});

test('a real download uses its share', () => {
  const meter = createProgressMeter(0);
  meter.report({text: '', phase: 'load', fraction: 0}, 0);
  assert.equal(meter.report({text: '', phase: 'load', fraction: 0.5}, 20000), 20);
  assert.equal(meter.report({text: '', phase: 'load', fraction: 1}, 40000), 40);
});

test('the bar follows the expected time between reports and keeps moving when it runs over', () => {
  const meter = createProgressMeter(0);
  meter.expectRunMs(10000);
  meter.report({text: '', phase: 'run'}, 0);
  assert.equal(meter.percentAt(5000), 50);
  const late = meter.percentAt(11000);
  assert.ok(late > 85 && late < 99);
  assert.ok(meter.percentAt(13000) > late);
  assert.ok(meter.percentAt(900000) <= 99);
});

test('later reports replace the first guess, and the bar never goes back', () => {
  const meter = createProgressMeter(0);
  meter.expectRunMs(1000);
  meter.report({text: '', phase: 'run'}, 0);
  const before = meter.percentAt(2000);
  assert.equal(meter.report({text: '', phase: 'run', fraction: 0.1}, 2000), before);

  const steady = createProgressMeter(0);
  steady.expectRunMs(100000);
  steady.report({text: '', phase: 'run'}, 0);
  steady.report({text: '', phase: 'run', fraction: 0.5}, 10000);
  assert.ok(Math.abs(steady.percentAt(14000) - 69) <= 1);
});
