import {del, get, set} from 'idb-keyval';
import type {CachedModelEntry, PipelineResult} from '../types';
import {groupCachedItems, type RawCacheItem} from '../utils/cacheInfo';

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

export async function fetchWithModelCache(
  url: string,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const cache = await caches.open(MODEL_CACHE_NAME);
  const cached = await cache.match(url);
  if (cached) {
    const buf = await cached.arrayBuffer();
    onProgress?.(buf.byteLength, buf.byteLength);
    return buf;
  }

  const res = await fetch(url, {signal});
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);

  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body || !onProgress) {
    const buf = await res.clone().arrayBuffer();
    await cache.put(url, new Response(buf, {headers: res.headers}));
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastReport = 0;

  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const now = Date.now();
    if (now - lastReport >= 120) {
      lastReport = now;
      onProgress(loaded, total);
    }
  }
  onProgress(loaded, total || loaded);

  const full = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    full.set(c, offset);
    offset += c.byteLength;
  }

  await cache.put(
    url,
    new Response(full.buffer, {
      headers: {'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream'},
    }),
  );
  return full.buffer;
}

export async function loadHistory(): Promise<PipelineResult[]> {
  return (await get<PipelineResult[]>(HISTORY_KEY)) ?? [];
}

export async function saveResultToHistory(result: PipelineResult): Promise<void> {
  const {outputWavBlob: _omit, ...storable} = result;
  const list = (await loadHistory()).filter((item) => item.id !== storable.id);
  list.unshift(storable);
  await set(HISTORY_KEY, list.slice(0, MAX_HISTORY));
}

export async function removeHistoryItem(id: string): Promise<void> {
  const list = (await loadHistory()).filter((item) => item.id !== id);
  await set(HISTORY_KEY, list);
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

