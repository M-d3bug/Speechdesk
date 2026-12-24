export const ANT_STALL_SECONDS = 90;
export const ANT_FETCH_SECONDS = 600;
export const ANT_MAX_LOAD_ATTEMPTS = 3;
export const ANT_RETRY_BASE_MS = 1500;

const NON_RETRYABLE_CODES = new Set([
  'memory',
  'unsupported',
  'options',
  'format',
  'newer',
  'state',
  'disposed',
  'unknown-model',
]);

export function isRetryableAntError(err: unknown): boolean {
  if (!err) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return false;
  }
  const obj = err as {name?: unknown; code?: unknown; message?: unknown};
  if (obj.name === 'AbortError') return false;

  const message = typeof obj.message === 'string' ? obj.message : String(err);
  if (/\bHTTP\s+(401|403|404)\b/i.test(message)) {
    return false;
  }

  if (typeof obj.code === 'string') {
    if (obj.code === 'network' || obj.code === 'integrity') return true;
    if (NON_RETRYABLE_CODES.has(obj.code)) return false;
  }

  return /stalled|failed to fetch|network|timeout|timed out|http\s+(408|429|5\d\d)|connection|reset|econn|enotfound/i.test(
    message,
  );
}

export function getAntRetryDelayMs(attempt: number, baseMs = ANT_RETRY_BASE_MS): number {
  return Math.round(baseMs * Math.pow(2, Math.max(0, attempt - 1)));
}

export function formatAntRetryStatus(label: string, nextAttempt: number, maxAttempts: number): string {
  return `Connection stalled — retrying ${label} (${nextAttempt}/${maxAttempts})...`;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

export async function loadAntWithRetry<T>(
  label: string,
  loader: () => Promise<T>,
  opts: {
    signal?: AbortSignal;
    maxAttempts?: number;
    baseDelayMs?: number;
    onRetry?: (statusText: string, nextAttempt: number, err: unknown) => void;
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  } = {},
): Promise<T> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? ANT_MAX_LOAD_ATTEMPTS);
  const baseDelayMs = opts.baseDelayMs ?? ANT_RETRY_BASE_MS;
  const sleep = opts.sleep ?? abortableSleep;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (opts.signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    try {
      return await loader();
    } catch (err) {
      lastErr = err;
      if (opts.signal?.aborted) {
        throw new DOMException('Cancelled', 'AbortError');
      }
      const canRetry = attempt < maxAttempts && isRetryableAntError(err);
      if (!canRetry) {
        throw err;
      }
      const nextAttempt = attempt + 1;
      opts.onRetry?.(formatAntRetryStatus(label, nextAttempt, maxAttempts), nextAttempt, err);
      await sleep(getAntRetryDelayMs(attempt, baseDelayMs), opts.signal);
    }
  }
  throw lastErr;
}
