import {Trash2} from 'lucide-react';
import React from 'react';
import type {PipelineResult} from '../types';
import {displayName, formatClock, formatDay} from '../utils/format';
import {FINISHED} from './QueueText';
import {DeleteButton, IconButton, ScreenHeader} from './ui';

export const EarlierRow: React.FC<{
  item: PipelineResult;
  current?: boolean;
  onOpen: (item: PipelineResult) => void;
}> = ({item, current, onOpen}) => {
  const details = [
    item.durationSec > 0 ? formatClock(item.durationSec) : null,
    formatDay(item.createdAt),
    item.mode === 'transcribe' ? null : FINISHED[item.mode].toLowerCase(),
  ];
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-current={current ? 'true' : undefined}
      className="row row-press"
    >
      <span className="min-w-0 flex-1">
        <span className={`block truncate ${current ? 'font-semibold' : 'font-medium'}`}>
          {displayName(item.fileName)}
        </span>
        <span className="block text-sm text-sub">{details.filter(Boolean).join(', ')}</span>
      </span>
    </button>
  );
};

interface HistoryScreenProps {
  items: PipelineResult[];
  strip: React.ReactNode;
  onBack: () => void;
  onOpen: (item: PipelineResult) => void;
  onDelete: (id: string) => void;
  onClear: () => Promise<void>;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({items, strip, onBack, onOpen, onDelete, onClear}) => (
  <>
    <ScreenHeader title="Earlier" onBack={onBack} />
    {strip}
    <main className="flex-1 min-h-0 overflow-y-auto px-5 pt-3 pb-8 lg:px-12 lg:pt-11">
      <div className="max-w-[640px]">
        <h1 className="text-3xl lg:text-[34px] font-semibold tracking-[-0.018em]">Your recordings</h1>
        <div className="mt-1.5 mb-2 flex min-h-[44px] flex-wrap items-center justify-between gap-x-5">
          <p className="text-[15px] text-sub text-pretty">
            {items.length === 0
              ? 'Finished transcripts show up here, ready to open offline.'
              : 'The last 20 are kept on this device.'}
          </p>
          {items.length > 0 && <DeleteButton label="Delete all" onDelete={onClear} />}
        </div>
        {items.length > 0 && (
          <ul className="border-t border-mute">
            {items.map((item) => (
              <li key={item.id} className="flex items-center border-b border-line [&_.row]:border-b-0">
                <EarlierRow item={item} onOpen={onOpen} />
                <IconButton
                  icon={Trash2}
                  label={`Delete ${displayName(item.fileName)}`}
                  onClick={() => onDelete(item.id)}
                  className="-mr-3 text-sub"
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  </>
);
