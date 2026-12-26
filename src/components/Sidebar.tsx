import {House, SlidersHorizontal} from 'lucide-react';
import React from 'react';
import type {BatchQueueItem, PipelineResult} from '../types';
import {recordingOf} from '../utils/recordings';
import {AppBrandIcon} from './AppBrandIcon';
import {EarlierRow} from './HistoryScreen';
import {itemName} from './QueueText';
import {FilePicker} from './ui';
import {Waveform, usePeaks} from './Waveform';

interface SidebarProps {
  queue: BatchQueueItem[];
  history: PipelineResult[];
  openRecordingId?: string;
  isRunning: boolean;
  onHome: () => void;
  onPick: (files: File[]) => void;
  onShowWork: () => void;
  onOpenItem: (id: string) => void;
  onOpenEarlier: (item: PipelineResult) => void;
  onSeeAll: () => void;
  onSettings: () => void;
}

/** Computers only. Phones get the same things from the home screen and the strip under the header. */
export const Sidebar: React.FC<SidebarProps> = ({
  queue,
  history,
  openRecordingId,
  isRunning,
  onHome,
  onPick,
  onShowWork,
  onOpenItem,
  onOpenEarlier,
  onSeeAll,
  onSettings,
}) => {
  const running = queue.find((it) => it.status === 'running');
  const peaks = usePeaks(running ? (running.originalFile ?? running.file) : null);
  const done = queue.filter((it) => it.status === 'done').length;

  return (
    <aside className="hidden lg:flex w-64 shrink-0 flex-col gap-6 overflow-y-auto border-r border-line px-5 pt-5 pb-3">
      <button type="button" onClick={onHome} className="flex items-center gap-2.5 text-lg font-semibold">
        <AppBrandIcon />
        Speechdesk
      </button>

      {!isRunning && (
        <FilePicker onPick={onPick} className="btn btn-secondary w-full shrink-0">
          Choose recordings
        </FilePicker>
      )}

      {queue.length > 0 && (
        <section>
          <div className="flex items-center justify-between border-b border-mute">
            <h2 className="text-[15px] font-semibold">{queue.length > 1 ? 'Batch' : 'Now'}</h2>
            <button type="button" onClick={onShowWork} className="btn-text text-sm">
              {queue.length > 1 ? `${done} of ${queue.length} done` : 'Show'}
            </button>
          </div>
          <ul>
            {queue.map((item) => {
              const isOpen = item.result !== undefined && recordingOf(item.result) === openRecordingId;
              const status = isOpen
                ? 'Open now'
                : item.status === 'done'
                  ? 'Done'
                  : item.status === 'error'
                    ? 'Failed'
                    : item.status === 'cancelled'
                      ? 'Stopped'
                      : item === running
                        ? `${item.progressPct ?? 0}%`
                        : isRunning
                          ? 'Waiting'
                          : 'Not started';
              return (
                <li key={item.id} className="border-b border-line">
                  <button
                    type="button"
                    aria-current={isOpen ? 'true' : undefined}
                    onClick={() => (item.result ? onOpenItem(item.id) : onShowWork())}
                    className="row-press flex min-h-[44px] w-full items-center justify-between gap-2 text-left text-[15px]"
                  >
                    <span className={`min-w-0 truncate ${isOpen ? 'font-semibold' : ''}`}>{itemName(item)}</span>
                    <span
                      className={`shrink-0 text-sm ${
                        isOpen || item === running
                          ? 'text-action'
                          : item.status === 'error'
                            ? 'text-error'
                            : 'text-sub'
                      }`}
                    >
                      {status}
                    </span>
                  </button>
                  {item === running && (
                    <div className="pb-2.5">
                      <Waveform peaks={peaks} progress={(item.progressPct ?? 0) / 100} height={24} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {history.length > 0 && (
        <section>
          <div className="flex items-center justify-between border-b border-mute">
            <h2 className="text-[15px] font-semibold">Earlier</h2>
            <button type="button" onClick={onSeeAll} className="btn-text text-sm">
              See all
            </button>
          </div>
          {history.slice(0, queue.length > 0 ? 3 : 5).map((item) => (
            <EarlierRow key={item.id} item={item} current={recordingOf(item) === openRecordingId} onOpen={onOpenEarlier} />
          ))}
        </section>
      )}

      <nav className="mt-auto flex flex-col">
        <button type="button" onClick={onHome} className="row-press flex min-h-[44px] items-center gap-2 text-[15px]">
          <House className="w-[19px] h-[19px]" strokeWidth={1.8} aria-hidden="true" />
          Home
        </button>
        <button type="button" onClick={onSettings} className="row-press flex min-h-[44px] items-center gap-2 text-[15px]">
          <SlidersHorizontal className="w-[19px] h-[19px]" strokeWidth={1.8} aria-hidden="true" />
          Settings
        </button>
      </nav>
    </aside>
  );
};
