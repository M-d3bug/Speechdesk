import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatAntRetryStatus,
  getAntRetryDelayMs,
  isRetryableAntError,
  loadAntWithRetry,
} from './antLoad';

test('isRetryableAntError retries stalls and transient network errors but not permanent ones', () => {
  assert.equal(
    isRetryableAntError({
      code: 'network',
      message: 'fetching https://huggingface.co/desert-ant-labs/who/resolve/v0.3.5/ant/voice.antk stalled at 0 of 5355872 bytes for 30s',
    }),
    true,
  );
  assert.equal(isRetryableAntError({code: 'integrity', message: 'ended at 10 of 20 bytes'}), true);
  assert.equal(isRetryableAntError(new Error('Failed to fetch')), true);
  assert.equal(isRetryableAntError({code: 'network', message: 'fetching url: HTTP 404'}), false);
  assert.equal(isRetryableAntError({code: 'network', message: 'fetching url: HTTP 403'}), false);
  assert.equal(isRetryableAntError({code: 'memory', message: 'out of memory'}), false);
  assert.equal(isRetryableAntError({code: 'unsupported', message: 'no simd'}), false);
  assert.equal(isRetryableAntError(new DOMException('Cancelled', 'AbortError')), false);
});

test('getAntRetryDelayMs backs off exponentially and formatAntRetryStatus is user-friendly', () => {
  assert.equal(getAntRetryDelayMs(1, 1500), 1500);
  assert.equal(getAntRetryDelayMs(2, 1500), 3000);
  assert.equal(
    formatAntRetryStatus('Who', 2, 3),
    'Connection stalled — retrying Who (2/3)...',
  );
});

test('loadAntWithRetry succeeds after transient stalls and preserves abort behavior', async () => {
  let calls = 0;
  const retries: string[] = [];
  const result = await loadAntWithRetry(
    'Who',
    async () => {
      calls++;
      if (calls < 3) {
        throw Object.assign(new Error('stalled at 0 of 5355872 bytes for 90s'), {code: 'network'});
      }
      return 'ready';
    },
    {
      onRetry: (msg) => retries.push(msg),
      sleep: async () => {},
    },
  );
  assert.equal(result, 'ready');
  assert.equal(calls, 3);
  assert.deepEqual(retries, [
    'Connection stalled — retrying Who (2/3)...',
    'Connection stalled — retrying Who (3/3)...',
  ]);

  let nonRetryCalls = 0;
  await assert.rejects(
    loadAntWithRetry(
      'Who',
      async () => {
        nonRetryCalls++;
        throw Object.assign(new Error('out of memory'), {code: 'memory'});
      },
      {sleep: async () => {}},
    ),
  );
  assert.equal(nonRetryCalls, 1);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    loadAntWithRetry('Who', async () => 'never', {signal: ac.signal}),
    {name: 'AbortError'},
  );
});
