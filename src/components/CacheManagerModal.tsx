import {HardDrive, Trash2, X} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import {deleteCachedModelEntry, listCachedModels} from '../services/cache';
import type {CachedModelEntry} from '../types';
import {formatBytesCompact} from '../utils/cacheInfo';

interface CacheManagerModalProps {
  open: boolean;
  totalStorageMB: number;
  onClose: () => void;
  onCacheChanged: () => Promise<void> | void;
  onClearAll: () => Promise<void> | void;
}

export const CacheManagerModal: React.FC<CacheManagerModalProps> = ({
  open,
  totalStorageMB,
  onClose,
  onCacheChanged,
  onClearAll,
}) => {
  const [entries, setEntries] = useState<CachedModelEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  const refreshEntries = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listCachedModels();
      setEntries(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setConfirmClearAll(false);
      return;
    }
    refreshEntries();
  }, [open, refreshEntries]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const totalListedBytes = entries.reduce((sum, e) => sum + e.bytes, 0);

  const handleDeleteEntry = async (entry: CachedModelEntry) => {
    setDeletingId(entry.id);
    try {
      await deleteCachedModelEntry(entry);
      await refreshEntries();
      await onCacheChanged();
    } finally {
      setDeletingId(null);
    }
  };

  const handleConfirmClearAll = async () => {
    setClearingAll(true);
    try {
      await onClearAll();
      setConfirmClearAll(false);
      await refreshEntries();
    } finally {
      setClearingAll(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cache-manager-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4"
    >
      <div className="swiss-modal w-full max-w-lg bg-[var(--surface)] border border-[var(--border-strong)] rounded-lg shadow-xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[var(--border)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <HardDrive className="w-4 h-4 text-[var(--ink-secondary)] shrink-0" strokeWidth={1.6} aria-hidden="true" />
            <div className="min-w-0">
              <h2 id="cache-manager-title" className="text-sm font-semibold text-[var(--ink)]">
                Cached Models & Storage
              </h2>
              <p className="text-xs text-[var(--ink-muted)] font-mono-nums">
                {entries.length > 0
                  ? totalStorageMB * 1024 * 1024 > totalListedBytes * 1.05
                    ? `${formatBytesCompact(totalListedBytes)} in model cache · ${totalStorageMB} MB total`
                    : `${formatBytesCompact(totalListedBytes)} in model cache`
                  : `${totalStorageMB} MB total browser storage used`}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close cache manager"
            onClick={onClose}
            className="swiss-btn p-1.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-4 max-h-[55vh] overflow-y-auto space-y-2.5">
          {loading ? (
            <p className="py-8 text-center text-xs text-[var(--ink-muted)]">
              Inspecting local model caches...
            </p>
          ) : entries.length === 0 ? (
            <div className="py-8 text-center space-y-1">
              <p className="text-sm font-medium text-[var(--ink)]">No cached models found</p>
              <p className="text-xs text-[var(--ink-muted)]">
                Models downloaded during transcription or audio tools will appear here so you can
                free space individually.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-3 py-3 hover:bg-[var(--surface-muted)] px-1 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[var(--ink)] truncate">{entry.label}</p>
                    <p className="text-[11px] font-mono-nums text-[var(--ink-muted)] mt-0.5">
                      {formatBytesCompact(entry.bytes)} · {entry.items.length}{' '}
                      {entry.items.length === 1 ? 'file' : 'files'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={deletingId === entry.id || clearingAll}
                    aria-label={`Delete ${entry.label}`}
                    onClick={() => handleDeleteEntry(entry)}
                    className="swiss-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] border border-[var(--danger-border)] rounded disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                    {deletingId === entry.id ? 'Removing...' : 'Delete'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-[var(--border)] bg-[var(--surface-muted)]">
          {!confirmClearAll ? (
            <button
              type="button"
              disabled={clearingAll}
              onClick={() => setConfirmClearAll(true)}
              className="swiss-btn text-xs font-medium text-[var(--danger)] hover:underline underline-offset-4 disabled:opacity-40 cursor-pointer"
            >
              Clear all cache & history
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-[var(--ink-secondary)]">Wipe all caches & history?</span>
              <button
                type="button"
                disabled={clearingAll}
                onClick={handleConfirmClearAll}
                className="swiss-btn px-2.5 py-1 text-xs font-medium text-[var(--surface)] bg-[var(--danger)] hover:opacity-90 rounded disabled:opacity-50 cursor-pointer"
              >
                {clearingAll ? 'Clearing...' : 'Confirm'}
              </button>
              <button
                type="button"
                disabled={clearingAll}
                onClick={() => setConfirmClearAll(false)}
                className="swiss-btn px-2.5 py-1 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] border border-[var(--border-strong)] rounded cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="swiss-btn px-3 py-1.5 text-xs font-medium text-[var(--ink)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
