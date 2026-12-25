const STALL_MS = 15000;
const RETRY_MS = 1000;
const MAX_FAILURES = 5;

export const DOWNLOAD_STOPPED = 'The download stopped. Check your connection and try again.';

interface Options {
  fetchFn?: typeof fetch;
  stallMs?: number;
  retryMs?: number;
}

/**
 * Like fetch, for model files. A phone's connection can go silent in the middle of a large download without
 * any error, so after a while without data this reconnects and goes on from where it was.
 */
export async function resumableFetch(
  url: string | URL,
  init: RequestInit = {},
  {fetchFn = fetch, stallMs = STALL_MS, retryMs = RETRY_MS}: Options = {},
): Promise<Response> {
  let loaded = 0;
  let failures = 0;
  let connection = new AbortController();
  const abort = () => connection.abort();
  init.signal?.addEventListener('abort', abort);

  const beforeStall = async <T>(work: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stall = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('stalled'));
        connection.abort();
      }, stallMs);
    });
    try {
      return await Promise.race([work, stall]);
    } finally {
      clearTimeout(timer);
    }
  };

  /** Repeats until it works, and gives up after several failures without any data in between. */
  const persist = async <T>(work: () => Promise<T>): Promise<T> => {
    for (;;) {
      try {
        return await work();
      } catch {
        if (init.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        failures += 1;
        if (failures >= MAX_FAILURES) throw new Error(DOWNLOAD_STOPPED);
        await new Promise((r) => setTimeout(r, retryMs * failures));
      }
    }
  };

  const connect = () => {
    connection = new AbortController();
    const headers = new Headers(init.headers);
    if (loaded > 0) headers.set('Range', `bytes=${loaded}-`);
    return beforeStall(fetchFn(url, {...init, headers, signal: connection.signal}));
  };

  const first = await persist(connect);
  if (!first.ok || !first.body || new Headers(init.headers).has('Range')) return first;

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = first.body.getReader();
  let skip = 0;
  const readNext = async (): Promise<Uint8Array | null> => {
    try {
      if (!reader) {
        const res = await connect();
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        // A server that cannot resume sends the file from the start again
        skip = res.status === 206 ? 0 : loaded;
        reader = res.body.getReader();
      }
      for (;;) {
        const {done, value} = await beforeStall(reader.read());
        if (done) return null;
        const fresh = value.subarray(Math.min(skip, value.byteLength));
        skip -= value.byteLength - fresh.byteLength;
        if (fresh.byteLength > 0) return fresh;
      }
    } catch (err) {
      reader = null;
      connection.abort();
      throw err;
    }
  };

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await persist(readNext);
      if (!chunk) {
        init.signal?.removeEventListener('abort', abort);
        controller.close();
        return;
      }
      failures = 0;
      loaded += chunk.byteLength;
      controller.enqueue(chunk);
    },
    cancel: abort,
  });
  return new Response(body, {status: first.status, statusText: first.statusText, headers: first.headers});
}
