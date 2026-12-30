import type {CachedModelEntry} from '../types';

export interface RawCacheItem {
  cacheName: string;
  url: string;
  bytes: number;
}

export function classifyCachedUrl(url: string): {id: string; label: string} {
  const lower = url.toLowerCase();

  if (lower.includes('firefox-translations') || lower.includes('bergamot')) {
    return {id: 'translation', label: 'Translation languages'};
  }
  if (lower.includes('lfm2.5') || lower.includes('wllama')) {
    return {id: 'summaries', label: 'Summaries'};
  }
  if (lower.includes('/voz') || lower.includes('voz-')) {
    return {id: 'ant-voz', label: 'Voz (Fast European ASR)'};
  }
  if (lower.includes('phonon-2.5')) {
    return {id: 'phonon-2.5', label: 'Phonon-2.5 (European ASR)'};
  }
  if (lower.includes('whisper-large-v3-turbo')) {
    return {id: 'whisper-turbo', label: 'Whisper Large v3 Turbo'};
  }
  if (lower.includes('whisper-small')) {
    return {id: 'whisper-small', label: 'Whisper Small'};
  }
  if (lower.includes('whisper-base')) {
    return {id: 'whisper-base', label: 'Whisper Base'};
  }
  if (lower.includes('whisper-tiny')) {
    return {id: 'whisper-tiny', label: 'Whisper Tiny'};
  }
  if (lower.includes('whisper')) {
    return {id: 'whisper-other', label: 'Whisper Model'};
  }
  if (lower.includes('/clear') || lower.includes('clear-')) {
    return {id: 'ant-clear', label: 'Clear (Denoise & Loudness)'};
  }
  if (lower.includes('/uhm') || lower.includes('uhm-')) {
    return {id: 'ant-uhm', label: 'Uhm (Filler Detection)'};
  }
  if (lower.includes('/who') || lower.includes('who-')) {
    return {id: 'ant-who', label: 'Who (Speaker Diarization)'};
  }
  if (lower.includes('/ear') || lower.includes('ear-')) {
    return {id: 'ant-ear', label: 'Ear (Language Detection)'};
  }
  return {id: 'other', label: 'Other cached assets'};
}

export function groupCachedItems(items: RawCacheItem[]): CachedModelEntry[] {
  const map = new Map<string, CachedModelEntry>();

  for (const item of items) {
    const {id, label} = classifyCachedUrl(item.url);
    const existing = map.get(id);
    if (existing) {
      existing.bytes += Math.max(0, item.bytes);
      existing.items.push({cacheName: item.cacheName, url: item.url});
    } else {
      map.set(id, {
        id,
        label,
        bytes: Math.max(0, item.bytes),
        items: [{cacheName: item.cacheName, url: item.url}],
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => b.bytes - a.bytes);
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (mb < 10) return `${mb.toFixed(1)} MB`;
  return `${Math.round(mb)} MB`;
}
