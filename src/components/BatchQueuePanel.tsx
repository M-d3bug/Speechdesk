import {ArrowRight, Download, GripVertical, Plus, RotateCcw, X} from 'lucide-react';
import React, {useState} from 'react';
import type {AppMode, BatchQueueItem, EngineChoice} from '../types';
import {formatClockShort} from '../utils/audioMath';
import type {BatchSummary} from '../utils/batchQueue';
import {WHISPER_LANGUAGE_OPTIONS} from '../utils/routing';
import {ModelIcon} from './ModelMarks';

const CHAIN_LABELS: Record<AppMode, string> = {
  transcribe: 'Transcribe',
  clear: 'Clear',
  uhm: 'Uhm',
  who: 'Who',
  ear: 'Ear',
};

interface BatchQueuePanelProps {
  queue: BatchQueueItem[];
  summary: BatchSummary;
  mode: AppMode;
  engine?: EngineChoice;
  activeItemId: string | null;
  isRunning: boolean;
  hasCombinedTranscript: boolean;
  hasChainSteps?: boolean;
  onChainToMode?: (nextMode: AppMode) => void;
  onResetOriginals?: () => void;
  onReorderItem?: (fromIndex: number, toIndex: number) => void;
  onChangeItemLanguage?: (id: string, language: string) => void;
  onAddFiles: (files: File[]) => void;
  onSelectItem: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onRetryFailed: () => void;
  onClearQueue: () => void;
  onDownloadCombinedTxt: () => void;
  onDownloadZip: () => void;
}

function formatDoneMeta(item: BatchQueueItem): string {
  const res = item.result;
  if (!res) return 'Done';

  if (res.mode === 'transcribe') {
    const parts = ['Done'];
    if (res.language) parts.push(res.language.toUpperCase());
    if (res.durationSec > 0) parts.push(formatClockShort(res.durationSec));
    parts.push(`${res.words.length} words`);
    return parts.join(' · ');
  }
  if (res.mode === 'clear') {
    return typeof res.measuredLUFS === 'number'
      ? `Done · ${res.measuredLUFS.toFixed(1)} LUFS`
      : 'Done · 48 kHz WAV';
  }
  if (res.mode === 'uhm') {
    return `Done · ${res.fillers.length} filler(s)`;
  }
  if (res.mode === 'who') {
    return `Done · ${res.turns.length} turn(s)`;
  }
  if (res.mode === 'ear') {
    return `Done · ${res.language ?? 'Unknown'}`;
  }
  return 'Done';
}

export const BatchQueuePanel: React.FC<BatchQueuePanelProps> = ({
  queue,
  summary,
  mode,
  engine = 'whisper',
  activeItemId,
  isRunning,
  hasCombinedTranscript,
  hasChainSteps = false,
  onChainToMode,
  onResetOriginals,
  onReorderItem,
  onChangeItemLanguage,
  onAddFiles,
  onSelectItem,
  onRemoveItem,
  onRetryFailed,
  onClearQueue,
  onDownloadCombinedTxt,
  onDownloadZip,
}) => {
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const canChainBatch = !isRunning && summary.doneForMode > 0 && Boolean(onChainToMode);
  const showLanguageOverride =
    mode === 'transcribe' && engine === 'whisper' && Boolean(onChangeItemLanguage);
  const nextModes: AppMode[] = (['clear', 'uhm', 'who', 'ear', 'transcribe'] as AppMode[]).filter(
    (m) => m !== mode,
  );

  const isExternalFileDrag = (e: React.DragEvent) =>
    e.dataTransfer.types.includes('Files');

  return (
    <div
      onDragOver={(e) => {
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
        if (!isRunning) setIsDraggingFiles(true);
      }}
      onDragLeave={() => setIsDraggingFiles(false)}
      onDrop={(e) => {
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
        setIsDraggingFiles(false);
        if (isRunning) return;
        const dropped = Array.from(e.dataTransfer.files || []);
        if (dropped.length > 0) onAddFiles(dropped);
      }}
      className={`border rounded-lg transition-colors ${
        isDraggingFiles
          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
          : 'border-[var(--border)] bg-[var(--surface)]'
      }`}
    >
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-sm font-semibold text-[var(--ink)]">
            Queue · {summary.total}
          </span>
          <span className="text-xs text-[var(--ink-muted)] font-mono-nums">
            {summary.doneForMode}/{summary.total} done
            {summary.error > 0 && (
              <span className="text-[var(--danger)]"> · {summary.error} failed</span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <label
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[var(--border-strong)] whitespace-nowrap transition-colors ${
              isRunning
                ? 'opacity-40 cursor-not-allowed bg-[var(--surface-muted)] text-[var(--ink-muted)]'
                : 'cursor-pointer text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add files
            <input
              type="file"
              multiple
              accept="audio/*,video/*"
              disabled={isRunning}
              className="sr-only"
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                if (picked.length > 0) onAddFiles(picked);
                e.currentTarget.value = '';
              }}
            />
          </label>

          {!isRunning && hasChainSteps && onResetOriginals && (
            <button
              type="button"
              onClick={onResetOriginals}
              className="px-2 py-1 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] underline underline-offset-4 whitespace-nowrap"
            >
              Reset
            </button>
          )}

          {!isRunning && summary.error > 0 && (
            <button
              type="button"
              onClick={onRetryFailed}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry
            </button>
          )}

          {!isRunning && hasCombinedTranscript && (
            <button
              type="button"
              onClick={onDownloadCombinedTxt}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              .TXT
            </button>
          )}

          {!isRunning && summary.done > 0 && (
            <button
              type="button"
              onClick={onDownloadZip}
              className="swiss-btn inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--accent-ink)] bg-[var(--accent-btn)] hover:bg-[var(--accent-btn-hover)] rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
              .ZIP
            </button>
          )}

          {!isRunning && (
            <button
              type="button"
              onClick={onClearQueue}
              className="px-2 py-1 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors whitespace-nowrap"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <ul className="max-h-60 overflow-y-auto divide-y divide-[var(--border)]">
        {queue.map((item, idx) => {
          const isSelected = activeItemId === item.id;
          const canInspect = Boolean(item.result);
          const staleMode =
            item.status === 'done' && item.result && item.result.mode !== mode;
          const sizeMB = (item.file.size / (1024 * 1024)).toFixed(2);
          const stepsLabel =
            item.chainSteps && item.chainSteps.length > 0
              ? item.chainSteps.map((s) => CHAIN_LABELS[s]).join(' → ')
              : null;
          const isDropBefore = dropIndex === idx && dragIndex !== null && dragIndex > idx;
          const isDropAfter = dropIndex === idx && dragIndex !== null && dragIndex < idx;

          let statusContent: React.ReactNode;
          if (item.status === 'running') {
            const pct =
              item.progressPct !== null && item.progressPct !== undefined
                ? ` (${item.progressPct}%)`
                : '';
            statusContent = (
              <span className="text-[var(--accent)] font-medium">
                {item.statusText || 'Running...'}
                {pct}
              </span>
            );
          } else if (item.status === 'error') {
            statusContent = (
              <span className="text-[var(--danger)]">
                Error · {item.error || 'Failed'}
              </span>
            );
          } else if (item.status === 'done') {
            statusContent = (
              <span className={staleMode ? 'text-[var(--ink-muted)]' : 'text-[var(--ink-secondary)]'}>
                {formatDoneMeta(item)}
                {staleMode ? ` (${item.result?.mode})` : ''}
              </span>
            );
          } else if (item.status === 'cancelled') {
            statusContent = <span className="text-[var(--ink-muted)]">Cancelled</span>;
          } else {
            statusContent = <span className="text-[var(--ink-muted)]">Queued</span>;
          }

          const rowInner = (
            <div className="min-w-0">
              <div className="text-sm font-medium text-[var(--ink)] truncate">
                {item.file.name}
              </div>
              <div className="text-[11px] font-mono-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 text-[var(--ink-muted)]">
                <span>{sizeMB} MB</span>
                {stepsLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>via {stepsLabel}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                {statusContent}
              </div>
            </div>
          );

          return (
            <li
              key={item.id}
              draggable={!isRunning && Boolean(onReorderItem)}
              onDragStart={(e) => {
                if (isRunning || !onReorderItem) return;
                setDragIndex(idx);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(idx));
              }}
              onDragOver={(e) => {
                if (dragIndex === null || isRunning || !onReorderItem) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropIndex !== idx) setDropIndex(idx);
              }}
              onDrop={(e) => {
                if (dragIndex === null || isRunning || !onReorderItem) return;
                e.preventDefault();
                onReorderItem(dragIndex, idx);
                setDragIndex(null);
                setDropIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setDropIndex(null);
              }}
              className={`flex items-center gap-1 transition-colors ${
                isSelected
                  ? 'bg-[var(--active-row)]'
                  : 'hover:bg-[var(--surface-hover)]'
              } ${dragIndex === idx ? 'opacity-45' : ''} ${
                isDropBefore ? 'border-t-2 border-t-[var(--accent)]' : ''
              } ${isDropAfter ? 'border-b-2 border-b-[var(--accent)]' : ''}`}
            >
              {onReorderItem && !isRunning && (
                <button
                  type="button"
                  aria-label={`Reorder ${item.file.name} (use Alt+Up or Alt+Down)`}
                  title="Drag to reorder (or Alt+↑/↓)"
                  onKeyDown={(e) => {
                    if (e.altKey && e.key === 'ArrowUp' && idx > 0) {
                      e.preventDefault();
                      onReorderItem(idx, idx - 1);
                    } else if (e.altKey && e.key === 'ArrowDown' && idx < queue.length - 1) {
                      e.preventDefault();
                      onReorderItem(idx, idx + 1);
                    }
                  }}
                  className="pl-2 pr-0.5 py-2 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-grab active:cursor-grabbing shrink-0"
                >
                  <GripVertical className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}

              {canInspect ? (
                <button
                  type="button"
                  onClick={() => onSelectItem(item.id)}
                  aria-current={isSelected ? 'true' : undefined}
                  aria-label={`Inspect result for ${item.file.name}`}
                  className="min-w-0 flex-1 text-left px-2 py-2.5 flex items-center justify-between gap-2"
                >
                  {rowInner}
                  <span className="text-xs font-medium text-[var(--accent)] shrink-0">
                    {isSelected ? 'Viewing' : 'View'}
                  </span>
                </button>
              ) : (
                <div className="min-w-0 flex-1 px-2 py-2.5">{rowInner}</div>
              )}

              {showLanguageOverride && (
                <select
                  aria-label={`Language override for ${item.file.name}`}
                  value={item.languageOverride ?? 'default'}
                  disabled={isRunning}
                  onChange={(e) => onChangeItemLanguage!(item.id, e.target.value)}
                  className="bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded px-1.5 py-1 text-xs text-[var(--ink)] shrink-0 w-[78px] disabled:opacity-40"
                >
                  <option value="default">Default</option>
                  {WHISPER_LANGUAGE_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.code === 'auto' ? 'Auto' : opt.code.toUpperCase()}
                    </option>
                  ))}
                </select>
              )}

              {item.status !== 'running' && (
                <button
                  type="button"
                  onClick={() => onRemoveItem(item.id)}
                  aria-label={`Remove ${item.file.name}`}
                  className="mr-1.5 p-1.5 text-[var(--ink-muted)] hover:text-[var(--danger)] rounded-md shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {canChainBatch && (
        <div className="px-3.5 py-2.5 border-t border-[var(--border)] bg-[var(--surface-muted)] flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1 mr-1">
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            {mode === 'clear' || mode === 'uhm'
              ? 'Send audio to'
              : mode === 'who'
                ? 'Carry speakers to'
                : 'Continue in'}
          </span>
          {nextModes.map((nextMode) => (
            <button
              key={nextMode}
              type="button"
              onClick={() => onChainToMode!(nextMode)}
              className="model-mark-btn inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[var(--ink)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors whitespace-nowrap"
            >
              <ModelIcon mode={nextMode} className="w-4 h-3" />
              {CHAIN_LABELS[nextMode]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
