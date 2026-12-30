import {del, get, update} from 'idb-keyval';
import type {CachedModelEntry, PipelineResult} from '../types';
import {groupCachedItems, type RawCacheItem} from '../utils/cacheInfo';
import {keepRecordings, recordingOf} from '../utils/recordings';
import {resumableFetch} from '../utils/resumableFetch';

const HISTORY_KEY = 'lms_history_v1';
const MODEL_CACHE_NAME = 'lms-models-v1';
const MAX_HISTORY = 20;

export async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // Ignore on browsers without StorageManager.persist()
  }
}

export async function getStorageUsageMB(): Promise<number> {
  try {
    const est = await navigator.storage?.estimate?.();
    return est?.usage ? Math.round(est.usage / (1024 * 1024)) : 0;
  } catch {
    return 0;
  }
}

type OnProgress = (loaded: number, total: number) => void;

export async function fetchWithModelCache(
  url: string,
  onProgress?: OnProgress,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const buf = await (await savedModel(url, onProgress, signal)).arrayBuffer();
  onProgress?.(buf.byteLength, buf.byteLength);
  return buf;
}

/** Leaves the model in storage, to be read from there piece by piece. */
export async function downloadModel(url: string, onProgress: OnProgress, signal: AbortSignal): Promise<Blob> {
  return (await savedModel(url, onProgress, signal)).blob();
}

async function savedModel(url: string, onProgress?: OnProgress, signal?: AbortSignal): Promise<Response> {
  const cache = await caches.open(MODEL_CACHE_NAME);
  const cached = await cache.match(url);
  if (cached) return cached;

  const res = await resumableFetch(url, {signal});
  if (!res.ok || !res.body) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);

  // Goes straight to storage while it downloads. Holding a large model in memory several times can crash a phone.
  const total = Number(res.headers.get('content-length') || 0);
  let loaded = 0;
  let lastReport = 0;
  const counted = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        controller.enqueue(chunk);
        loaded += chunk.byteLength;
        const now = Date.now();
        if (now - lastReport >= 120) {
          lastReport = now;
          onProgress?.(loaded, total);
        }
      },
    }),
  );
  await cache.put(url, new Response(counted, {headers: res.headers}));
  const saved = await cache.match(url);
  if (!saved) throw new Error('This browser could not save the model. Free some storage and try again.');
  return saved;
}

export async function removeFromModelCache(url: string): Promise<void> {
  await (await caches.open(MODEL_CACHE_NAME)).delete(url);
}

export async function loadHistory(): Promise<PipelineResult[]> {
  return (await get<PipelineResult[]>(HISTORY_KEY)) ?? [];
}

export async function saveResultToHistory(result: PipelineResult): Promise<void> {
  const {outputWavBlob: _omit, ...storable} = result;
  await update<PipelineResult[]>(HISTORY_KEY, (list = []) =>
    keepRecordings([storable, ...list.filter((item) => item.id !== storable.id)], MAX_HISTORY),
  );
}

export async function clearHistory(): Promise<void> {
  await del(HISTORY_KEY);
}

export async function removeRecording(recordingId: string): Promise<void> {
  await update<PipelineResult[]>(HISTORY_KEY, (list = []) =>
    list.filter((item) => recordingOf(item) !== recordingId),
  );
}

export async function clearAllCaches(): Promise<void> {
  await del(HISTORY_KEY);
  if ('caches' in globalThis) {
    const names = await caches.keys();
    await Promise.all(names.map((n) => caches.delete(n)));
  }
  try {
    const root = await navigator.storage?.getDirectory?.();
    if (root && 'entries' in root) {
      for await (const [name] of (root as unknown as AsyncIterable<[string, unknown]>)) {
        await root.removeEntry(name, {recursive: true});
      }
    }
  } catch {
    // Ignore OPFS cleanup failures on restricted contexts
  }
}

export async function listCachedModels(): Promise<CachedModelEntry[]> {
  if (!('caches' in globalThis)) return [];
  const raw: RawCacheItem[] = [];

  try {
    const names = await caches.keys();
    for (const cacheName of names) {
      const cache = await caches.open(cacheName);
      const requests = await cache.keys();
      for (const req of requests) {
        let bytes = 0;
        try {
          const res = await cache.match(req);
          if (res) {
            const cl = Number(res.headers.get('content-length') || 0);
            if (Number.isFinite(cl) && cl > 0) {
              bytes = cl;
            } else {
              const blob = await res.blob();
              bytes = blob.size;
            }
          }
        } catch {
          bytes = 0;
        }
        raw.push({cacheName, url: req.url, bytes});
      }
    }
  } catch {
    return [];
  }

  return groupCachedItems(raw);
}

export async function deleteCachedModelEntry(entry: CachedModelEntry): Promise<void> {
  if (!('caches' in globalThis)) return;
  const byCache = new Map<string, string[]>();
  for (const item of entry.items) {
    const list = byCache.get(item.cacheName) ?? [];
    list.push(item.url);
    byCache.set(item.cacheName, list);
  }
  await Promise.all(
    Array.from(byCache.entries()).map(async ([cacheName, urls]) => {
      const cache = await caches.open(cacheName);
      await Promise.all(urls.map((u) => cache.delete(u)));
    }),
  );
}

