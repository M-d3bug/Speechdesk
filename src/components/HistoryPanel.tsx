import {Trash2} from 'lucide-react';
import React from 'react';
import type {PipelineResult} from '../types';
import {formatClockShort} from '../utils/audioMath';

interface HistoryPanelProps {
  items: PipelineResult[];
  activeId?: string;
  onOpen: (item: PipelineResult) => void;
  onDelete: (id: string) => void;
  onBackToStudio: () => void;
}

export const HistoryPanel: React.FC<HistoryPanelProps> = ({
  items,
  activeId,
  onOpen,
  onDelete,
  onBackToStudio,
}) => {
  return (
    <section aria-labelledby="history-heading" className="swiss-reveal space-y-6">
      <div className="flex items-baseline justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div>
          <h1 id="history-heading" className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--ink)]">
            History
          </h1>
          <p className="text-xs text-[var(--ink-muted)] mt-1 font-mono-nums">
            {items.length} of 20 items cached locally
          </p>
        </div>

        <button
          type="button"
          onClick={onBackToStudio}
          className="swiss-btn text-xs font-medium text-[var(--ink)] hover:text-[var(--accent)] underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Back to workbench
        </button>
      </div>

      {items.length === 0 ? (
        <div className="py-12 text-sm text-[var(--ink-muted)]">
          No saved items yet. Transcriptions and standalone utility outputs are stored here
          automatically for offline access.
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.map((item) => {
            const isSelected = item.id === activeId;
            return (
              <li
                key={item.id}
                className={`py-3.5 flex items-center justify-between gap-4 transition-colors ${
                  isSelected ? 'bg-[var(--active-row)] -mx-3 px-3 rounded-sm' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpen(item)}
                  aria-label={`Open ${item.fileName} (${item.engineUsed ?? item.mode})`}
                  className="text-left min-w-0 flex-1 group cursor-pointer"
                >
                  <div className="text-sm font-medium text-[var(--ink)] group-hover:text-[var(--accent)] transition-colors truncate">
                    {item.fileName}
                  </div>
                  <div className="text-xs text-[var(--ink-muted)] font-mono-nums flex flex-wrap items-center gap-2 mt-0.5">
                    <span>{item.engineUsed ?? item.mode}</span>
                    {item.language && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-[var(--accent)]">
                          {item.language.toUpperCase()}
                        </span>
                      </>
                    )}
                    {item.durationSec > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatClockShort(item.durationSec)}</span>
                      </>
                    )}
                    {item.words.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{item.words.length} words</span>
                      </>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onDelete(item.id)}
                  aria-label={`Delete ${item.fileName}`}
                  className="swiss-btn p-2 text-[var(--ink-muted)] hover:text-[var(--danger)] rounded shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
