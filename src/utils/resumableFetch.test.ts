import assert from 'node:assert/strict';
import test from 'node:test';
import {DOWNLOAD_STOPPED, resumableFetch} from './resumableFetch';

const FILE = Uint8Array.from({length: 100}, (_, i) => i);
const FAST = {stallMs: 30, retryMs: 1};

/** Sends the file from the requested place. Each connection goes silent, or breaks, after `cut` bytes. */
function server(cuts: Array<number | 'offline'>, {ranges = true, breaks = false} = {}) {
  const asked: Array<string | null> = [];
  const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range');
    asked.push(range);
    const cut = cuts[asked.length - 1] ?? Infinity;
    if (cut === 'offline') throw new TypeError('Failed to fetch');
    const from = ranges && range ? Number(range.match(/\d+/)![0]) : 0;
    let at = from;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (at - from >= cut) {
          if (breaks) c.error(new Error('reset'));
          return breaks ? undefined : new Promise<void>(() => {});
        }
        if (at >= FILE.length) return c.close();
        const end = Math.min(at + 10, from + cut, FILE.length);
        c.enqueue(FILE.slice(at, end));
        at = end;
      },
    });
    return new Response(body, {status: from > 0 ? 206 : 200});
  }) as typeof fetch;
  return {fetchFn, asked};
}

const download = async (fetchFn: typeof fetch) =>
  new Uint8Array(await (await resumableFetch('https://x/model', {}, {fetchFn, ...FAST})).arrayBuffer());

test('resumableFetch goes on from the same byte after the connection goes silent', async () => {
  const {fetchFn, asked} = server([35, 20]);
  assert.deepEqual(await download(fetchFn), FILE);
  assert.deepEqual(asked, [null, 'bytes=35-', 'bytes=55-']);
});

test('resumableFetch survives broken connections and being offline for a moment', async () => {
  const {fetchFn} = server(['offline', 35, 'offline', 'offline', 5], {breaks: true});
  assert.deepEqual(await download(fetchFn), FILE);
});

test('resumableFetch skips what it already has when the server starts over', async () => {
  const {fetchFn} = server([35], {ranges: false});
  assert.deepEqual(await download(fetchFn), FILE);
});

test('resumableFetch gives up with a clear message when nothing comes any more', async () => {
  const {fetchFn} = server([35, ...Array(9).fill('offline')]);
  await assert.rejects(download(fetchFn), {message: DOWNLOAD_STOPPED});
});

test('resumableFetch hands back HTTP errors and stops when cancelled', async () => {
  const missing = (async () => new Response('', {status: 404})) as typeof fetch;
  assert.equal((await resumableFetch('https://x/model', {}, {fetchFn: missing, ...FAST})).status, 404);
  const controller = new AbortController();
  const {fetchFn} = server([35]);
  const res = await resumableFetch('https://x/model', {signal: controller.signal}, {fetchFn, ...FAST});
  const reading = res.arrayBuffer();
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(reading, {name: 'AbortError'});
});
