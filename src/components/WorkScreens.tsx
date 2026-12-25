import {Download} from 'lucide-react';
import React from 'react';
import type {BatchQueueItem} from '../types';
import {plural} from '../utils/format';
import {FINISHED, WORKING_ON, describeOutcome, describeResult, itemName, runningText} from './QueueText';
import {FilePicker, Footer, ScreenHeader} from './ui';
import {Waveform, usePeaks} from './Waveform';

const PAGE = 'flex-1 min-h-0 overflow-y-auto px-5 pt-3 pb-6 lg:px-12 lg:pt-11';

const BatchRow: React.FC<{
  item: BatchQueueItem;
  detail: string;
  failed?: boolean;
  action?: {label: string; onClick: () => void};
}> = ({item, detail, failed, action}) => (
  <li className="row">
    <span className="flex-1 min-w-0">
      <span className="block truncate font-medium">{itemName(item)}</span>
      <span className={`block text-sm break-words ${failed ? 'text-error' : 'text-sub'}`}>{detail}</span>
    </span>
    {action && (
      <button
        type="button"
        onClick={action.onClick}
        aria-label={`${action.label}: ${itemName(item)}`}
        className="btn-text text-[15px] whitespace-nowrap"
      >
        {action.label}
      </button>
    )}
  </li>
);

interface WorkingScreenProps {
  queue: BatchQueueItem[];
  /** What the person can safely do meanwhile, on this kind of device. */
  meanwhile: string;
  onBack: () => void;
  onOpen: (id: string) => void;
  onCancel: () => void;
}

export const WorkingScreen: React.FC<WorkingScreenProps> = ({queue, meanwhile, onBack, onOpen, onCancel}) => {
  const running = queue.find((it) => it.status === 'running');
  // Between two steps nothing is marked as running for a moment; stay on the first one that waits.
  const current = running ?? queue.find((it) => it.status === 'queued') ?? queue[0];
  const peaks = usePeaks(current.originalFile ?? current.file);
  const progress = (current.progressPct ?? 0) / 100;
  const done = queue.filter((it) => it.status === 'done').length;

  if (queue.length === 1) {
    return (
      <>
        <ScreenHeader title={itemName(current)} onBack={onBack} />
        <main className="flex-1 min-h-0 overflow-y-auto flex flex-col">
          <div className="my-auto flex flex-col gap-6 py-6">
            <h1 className="hidden lg:block px-16 text-[22px] font-semibold">{itemName(current)}</h1>
            <p
              role="progressbar"
              aria-label={`Progress for ${itemName(current)}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={current.progressPct ?? 0}
              className="px-5 lg:px-16 text-[84px] lg:text-[110px] font-semibold leading-none tracking-[-0.045em]"
            >
              {current.progressPct ?? 0}%
            </p>
            <Waveform peaks={peaks} progress={progress} height={112} />
            <div className="flex flex-col gap-2 px-5 lg:px-16 text-[17px]">
              {current.chainSteps?.map((step) => (
                <span key={step} className="text-sub">
                  {FINISHED[step]}
                </span>
              ))}
              <strong className="font-semibold">{WORKING_ON[current.runningStep ?? 'transcribe']} now</strong>
              <span className="min-h-[21px] text-[15px] text-sub break-words">{current.statusText}</span>
            </div>
          </div>
        </main>
        <Footer>
          <p className="pb-1.5 text-center text-[15px] text-sub text-pretty">{meanwhile}</p>
          <button type="button" onClick={onCancel} className="btn btn-secondary w-full max-w-[420px]">
            Cancel
          </button>
        </Footer>
      </>
    );
  }

  return (
    <>
      <ScreenHeader title="Batch" onBack={onBack} />
      <main className={PAGE}>
        <div className="max-w-[640px]">
          <h1 className="text-[38px] font-semibold leading-tight tracking-[-0.018em]">
            {done} of {queue.length} done
          </h1>
          <p className="mt-1.5 mb-5 text-[15px] text-sub">
            {done > 0 ? 'Finished ones are ready to open.' : 'Each one can be opened as soon as it is done.'}
          </p>
          <ul className="border-t border-mute">
            {queue.map((item) => {
              if (item === running) {
                return (
                  <li key={item.id} className="border-b border-line py-3.5">
                    <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="min-w-0 truncate font-semibold">{itemName(item)}</span>
                      <span className="text-sm text-action">{runningText(item)}</span>
                    </div>
                    <Waveform peaks={peaks} progress={progress} height={46} />
                    <p className="mt-2 min-h-[20px] text-sm text-sub break-words">{item.statusText}</p>
                  </li>
                );
              }
              if (item.status === 'done') {
                return (
                  <BatchRow
                    key={item.id}
                    item={item}
                    detail={`Done, ${describeResult(item)}`}
                    action={{label: 'Open', onClick: () => onOpen(item.id)}}
                  />
                );
              }
              if (item.status === 'error') {
                return <BatchRow key={item.id} item={item} failed detail={`Failed. ${item.error}`} />;
              }
              const ready = item.chainSteps?.at(-1);
              return (
                <BatchRow key={item.id} item={item} detail={ready ? `${FINISHED[ready]}, waiting` : 'Waiting'} />
              );
            })}
          </ul>
        </div>
      </main>
      <Footer>
        <p className="pb-1.5 text-center text-[15px] text-sub text-pretty">{meanwhile}</p>
        <button type="button" onClick={onCancel} className="btn btn-secondary w-full max-w-[420px]">
          Cancel the rest
        </button>
      </Footer>
    </>
  );
};

interface BatchDoneScreenProps {
  queue: BatchQueueItem[];
  hasTranscripts: boolean;
  onBack: () => void;
  onOpen: (id: string) => void;
  onRetry: (ids: string[]) => void;
  onAddFiles: (files: File[]) => void;
  onOtherTools: () => void;
  onStartOver: () => void;
  onSaveZip: () => void;
  onSaveText: () => void;
  onClear: () => void;
}

export const BatchDoneScreen: React.FC<BatchDoneScreenProps> = ({
  queue,
  hasTranscripts,
  onBack,
  onOpen,
  onRetry,
  onAddFiles,
  onOtherTools,
  onStartOver,
  onSaveZip,
  onSaveText,
  onClear,
}) => {
  const left = queue.filter((it) => it.status !== 'done').map((it) => it.id);
  const done = queue.length - left.length;

  return (
    <>
      <ScreenHeader title="Batch" onBack={onBack} />
      <main className={PAGE}>
        <div className="max-w-[640px]">
          <h1 className="text-[34px] font-semibold leading-tight tracking-[-0.018em]">
            {left.length === 0 ? `All ${queue.length} ready` : describeOutcome(queue)}
          </h1>
          {left.length > 0 && done > 0 && (
            <p className="mt-1.5 text-[15px] text-sub">
              {done === 1 ? 'The finished one is not affected.' : `The other ${done} are not affected.`}
            </p>
          )}
          <ul className="mt-5 border-t border-mute">
            {queue.map((item) => (
              <BatchRow
                key={item.id}
                item={item}
                failed={item.status === 'error'}
                detail={
                  item.status === 'done'
                    ? describeResult(item)
                    : item.status === 'error'
                      ? `Failed. ${item.error}`
                      : 'Stopped before it was done'
                }
                action={
                  item.status === 'done'
                    ? {label: 'Open', onClick: () => onOpen(item.id)}
                    : {label: 'Try again', onClick: () => onRetry([item.id])}
                }
              />
            ))}
          </ul>
          <div className="mt-3 flex flex-col items-start">
            {left.length > 1 && (
              <button type="button" onClick={() => onRetry(left)} className="btn-text">
                Try all {left.length} again
              </button>
            )}
            <FilePicker onPick={onAddFiles} className="btn-text">
              Add more recordings
            </FilePicker>
            <button type="button" onClick={onOtherTools} className="btn-text">
              Do something else with them
            </button>
            <button type="button" onClick={onStartOver} className="btn-text">
              Start over with other settings
            </button>
          </div>
        </div>
      </main>
      <Footer raised>
        <div className="flex w-full flex-col items-center gap-2 lg:flex-row lg:px-7">
          {done > 0 && (
            <button type="button" onClick={onSaveZip} className="btn btn-primary w-full lg:w-auto">
              <Download className="w-[19px] h-[19px]" strokeWidth={1.8} aria-hidden="true" />
              Save {done === queue.length ? 'all' : plural(done, 'result')} as ZIP
            </button>
          )}
          {hasTranscripts && (
            <button type="button" onClick={onSaveText} className="btn btn-secondary w-full lg:w-auto">
              Save as one text file
            </button>
          )}
          <button type="button" onClick={onClear} className="btn-text lg:ml-auto">
            Clear this batch
          </button>
        </div>
      </Footer>
    </>
  );
};
