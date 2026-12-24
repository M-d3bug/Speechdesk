import assert from 'node:assert/strict';
import test from 'node:test';
import {computeFollowScrollTop, findActivePlaybackIndex} from './playbackSync';

const LINES = [
  {start: 0.0, end: 2.0},
  {start: 2.5, end: 5.0},
  {start: 5.0, end: 8.2},
  {start: 10.0, end: 12.0},
];

test('findActivePlaybackIndex locates active item and respects gaps', () => {
  assert.equal(findActivePlaybackIndex(LINES, -1), -1);
  assert.equal(findActivePlaybackIndex(LINES, 0.0), 0);
  assert.equal(findActivePlaybackIndex(LINES, 1.5), 0);
  assert.equal(findActivePlaybackIndex(LINES, 2.2), -1);
  assert.equal(findActivePlaybackIndex(LINES, 2.5), 1);
  assert.equal(findActivePlaybackIndex(LINES, 5.0), 2);
  assert.equal(findActivePlaybackIndex(LINES, 9.5), -1);
  assert.equal(findActivePlaybackIndex(LINES, 11.9), 3);
  assert.equal(findActivePlaybackIndex(LINES, 15.0), -1);
});

test('findActivePlaybackIndex applies minSpanSec for very short spans', () => {
  const shortWords = [
    {start: 1.0, end: 1.01},
    {start: 1.5, end: 1.52},
  ];
  assert.equal(findActivePlaybackIndex(shortWords, 1.04, 0.05), 0);
  assert.equal(findActivePlaybackIndex(shortWords, 1.08, 0.05), -1);
});

test('computeFollowScrollTop avoids jitter when row is comfortably visible', () => {
  assert.equal(computeFollowScrollTop(160, 48, 500, 0, 1600), null);
});

test('computeFollowScrollTop scrolls and clamps to container bounds', () => {
  const target = computeFollowScrollTop(800, 50, 500, 0, 1600, 0.3);
  assert.equal(target, 650);

  const clampedTop = computeFollowScrollTop(10, 40, 500, 200, 1600, 0.3);
  assert.equal(clampedTop, 0);

  const clampedBottom = computeFollowScrollTop(1520, 40, 500, 800, 1600, 0.3);
  assert.equal(clampedBottom, 1100);

  assert.equal(computeFollowScrollTop(100, 40, 500, 0, 450), null);
});
