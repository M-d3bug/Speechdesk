import {Equal, X} from 'lucide-react';
import React, {useRef, useState} from 'react';
import type {AppMode, BatchQueueItem, EngineChoice, WhisperSize} from '../types';
import {formatClock, formatLength, plural} from '../utils/format';
import {WHISPER_LANGUAGE_OPTIONS} from '../utils/routing';
import {FINISHED, describeResult, itemName} from './QueueText';
import {ActionRow, ChoiceRow, FilePicker, Footer, IconButton, ScreenHeader, SectionTitle} from './ui';

const EXTRAS: Array<{step: AppMode; label: string; hint: string}> = [
  {step: 'clear', label: 'Clean up the sound', hint: 'For noisy or uneven recordings'},
  {step: 'uhm', label: 'Remove ums and uhs', hint: 'The transcript follows the shorter audio'},
  {step: 'who', label: 'Label who is speaking', hint: 'For meetings and interviews'},
];

export const WHISPER_SIZE_LABELS: Record<WhisperSize, string> = {
  tiny: 'Tiny',
  base: 'Base',
  small: 'Small',
  turbo: 'Large v3 Turbo',
};

export const languageLabel = (code: string) =>
  code === 'auto'
    ? 'Any language'
    : (WHISPER_LANGUAGE_OPTIONS.find((o) => o.code === code)?.label.replace(/ \(.*\)$/, '') ?? code);

interface SetupScreenProps {
  queue: BatchQueueItem[];
  durationOf: (file: File) => number | undefined;
  extras: AppMode[];
  onChangeExtras: (extras: AppMode[]) => void;
  engine: EngineChoice;
  whisperSize: WhisperSize;
  whisperLanguage: string;
  /** Play button and waveform, for a single recording. */
  player: React.ReactNode;
  onBack: () => void;
  onAddFiles: (files: File[]) => void;
  onReplace: (files: File[]) => void;
  onRemove: (id: string) => void;
  onReorder: (from: number, to: number) => void;
  onOpen: (id: string) => void;
  onChangeItemLanguage: (id: string, language: string) => void;
  onResetToOriginal: () => void;
  onChangeModel: () => void;
  onOtherTools: () => void;
  onTranscribe: () => void;
}

export const SetupScreen: React.FC<SetupScreenProps> = (props) => {
  const {queue, durationOf, extras, engine} = props;
  const single = queue.length === 1 ? queue[0] : null;
  const pending = queue.filter((it) => it.status !== 'done').length || queue.length;
  const durations = queue.map((it) => durationOf(it.file));
  const allKnown = durations.every((d) => d !== undefined && d > 0);
  const totalSec = durations.reduce<number>((sum, d) => sum + (d ?? 0), 0);
  const doneSteps = [...new Set(queue.flatMap((it) => it.chainSteps ?? []))].filter((s) => s !== 'transcribe');

  const modelHint =
    engine === 'voz'
      ? 'Fastest, for European languages'
      : engine === 'phonon'
        ? 'A second opinion, best on computers'
        : `${WHISPER_SIZE_LABELS[props.whisperSize]}, ${
            extras.includes('ear')
              ? 'finds the language first'
              : languageLabel(props.whisperLanguage).replace('Any', 'any')
          }`;

  const actions = (
    <>
      <button type="button" onClick={props.onTranscribe} className="btn btn-primary w-full">
        {single
          ? single.status === 'done'
            ? 'Transcribe again'
            : 'Transcribe'
          : `Transcribe ${plural(pending, 'recording')}`}
      </button>
      <button type="button" onClick={props.onOtherTools} className="btn-text">
        {single ? 'Do something else with it' : 'Do something else with them'}
      </button>
    </>
  );

  return (
    <>
      <ScreenHeader title={single ? 'New transcript' : 'New batch'} onBack={props.onBack} />
      <main className="flex-1 min-h-0 overflow-y-auto">
        <div className="flex flex-col gap-7 px-5 pt-2 pb-6 lg:flex-row lg:flex-wrap lg:gap-14 lg:px-12 lg:pt-11">
          <section className="lg:flex-[3_1_380px] min-w-0">
            {single ? (
              <SingleRecording {...props} item={single} durationSec={durations[0]} />
            ) : (
              <>
                <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 pb-3 lg:pb-4">
                  <div>
                    <h1 className="text-[26px] lg:text-[34px] font-semibold leading-tight tracking-[-0.018em]">
                      {plural(queue.length, 'recording')}
                    </h1>
                    <p className="text-[15px] text-sub">
                      {allKnown && `${formatLength(totalSec)} in all. `}
                      <span className="hidden lg:inline">Drop more anywhere on this page.</span>
                    </p>
                  </div>
                  <FilePicker onPick={props.onAddFiles} className="btn-text lg:hidden">
                    Add more
                  </FilePicker>
                  <FilePicker onPick={props.onAddFiles} className="btn btn-secondary hidden lg:inline-flex">
                    Add more
                  </FilePicker>
                </div>
                <BatchRows {...props} durations={durations} />
              </>
            )}
            {single?.status === 'done' && (
              <p className="mt-4 flex flex-wrap items-center gap-x-4">
                Done, {describeResult(single)}.
                <button type="button" onClick={() => props.onOpen(single.id)} className="btn-text">
                  Open the result
                </button>
              </p>
            )}
            {single?.status === 'error' && (
              <p role="alert" className="mt-4 text-[15px] text-error break-words">
                That did not work. {single.error}
              </p>
            )}
            {doneSteps.length > 0 && (
              <p className="mt-3 text-[15px] text-sub">
                {doneSteps.map((s) => FINISHED[s]).join(', ')}.{' '}
                <button type="button" onClick={props.onResetToOriginal} className="btn-text min-h-0">
                  {single ? 'Start from the original' : 'Start from the originals'}
                </button>
              </p>
            )}
          </section>

          <div className="lg:flex-[2_1_280px] min-w-0 flex flex-col gap-7">
            <section>
              <SectionTitle ruled>
                {single ? 'Before transcribing' : `Do this to ${pending === 2 ? 'both' : `all ${pending}`} first`}
              </SectionTitle>
              <div className="rows">
                {EXTRAS.map(({step, label, hint}) => (
                  <ChoiceRow
                    key={step}
                    type="checkbox"
                    label={label}
                    hint={hint}
                    checked={extras.includes(step)}
                    onChange={(on) =>
                      props.onChangeExtras(on ? [...extras, step] : extras.filter((s) => s !== step))
                    }
                  />
                ))}
              </div>
            </section>
            <section>
              <SectionTitle ruled>Model</SectionTitle>
              <div className="rows">
                <ActionRow
                  label={{voz: 'Voz', whisper: 'Whisper', phonon: 'Phonon'}[engine]}
                  hint={modelHint}
                  value="Change"
                  onClick={props.onChangeModel}
                />
              </div>
            </section>
            <div className="hidden lg:flex flex-col items-center gap-1.5">{actions}</div>
          </div>
        </div>
      </main>
      <div className="lg:hidden">
        <Footer raised>{actions}</Footer>
      </div>
    </>
  );
};

const SingleRecording: React.FC<SetupScreenProps & {item: BatchQueueItem; durationSec?: number}> = ({
  item,
  durationSec,
  player,
  onAddFiles,
  onReplace,
}) => (
  <>
    <h1 className="text-2xl lg:text-[34px] font-semibold leading-tight tracking-[-0.018em] break-words">
      {itemName(item)}
    </h1>
    <p className="mt-0.5 min-h-[21px] text-[15px] text-sub">
      {durationSec ? formatLength(durationSec) : durationSec === 0 ? 'Length unknown' : ''}
    </p>
    <div className="my-3 -ml-3">{player}</div>
    <div className="flex gap-6">
      <FilePicker onPick={onAddFiles} className="btn-text">
        Add more
      </FilePicker>
      <FilePicker onPick={onReplace} className="btn-text">
        Replace
      </FilePicker>
    </div>
  </>
);

const BatchRows: React.FC<SetupScreenProps & {durations: Array<number | undefined>}> = ({
  queue,
  durations,
  engine,
  onRemove,
  onReorder,
  onOpen,
  onChangeItemLanguage,
}) => {
  const listRef = useRef<HTMLUListElement | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);

  // Listens on the window rather than capturing the pointer: the grip itself moves in the list while dragging.
  const startDrag = (e: React.PointerEvent, id: string, startIndex: number) => {
    if (!e.isPrimary || e.button !== 0) return;
    let index = startIndex;
    setDraggedId(id);
    const move = (ev: PointerEvent) => {
      const rows = Array.from(listRef.current?.children ?? []);
      const over = rows.findIndex((row) => {
        const box = row.getBoundingClientRect();
        return ev.clientY >= box.top && ev.clientY < box.bottom;
      });
      if (over < 0 || over === index) return;
      onReorder(index, over);
      index = over;
    };
    const stop = () => {
      setDraggedId(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  return (
    <ul ref={listRef} className="border-t border-mute">
      {queue.map((item, idx) => {
        const name = itemName(item);
        const sec = durations[idx];
        return (
          <li
            key={item.id}
            className={`flex items-center min-h-[52px] lg:min-h-[60px] border-b border-line ${
              draggedId === item.id ? 'bg-hover' : ''
            }`}
          >
            <button
              type="button"
              aria-label={`Move ${name}. Drag, or use the up and down arrow keys.`}
              onPointerDown={(e) => startDrag(e, item.id, idx)}
              onKeyDown={(e) => {
                const to = e.key === 'ArrowUp' ? idx - 1 : e.key === 'ArrowDown' ? idx + 1 : -1;
                if (to < 0 || to >= queue.length) return;
                e.preventDefault();
                onReorder(idx, to);
              }}
              className="icon-btn w-9 justify-start text-sub touch-none cursor-grab active:cursor-grabbing"
            >
              <Equal className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
            </button>
            <div className="flex-1 min-w-0 py-2">
              <p className="font-medium truncate" title={name}>
                {name}
              </p>
              {item.status === 'done' && <p className="text-sm text-sub">Done, {describeResult(item)}</p>}
              {item.status === 'error' && <p className="text-sm text-error break-words">Failed. {item.error}</p>}
              {engine === 'whisper' && (
                <select
                  aria-label={`Language of ${name}`}
                  value={item.languageOverride ?? 'default'}
                  onChange={(e) => onChangeItemLanguage(item.id, e.target.value)}
                  className="max-w-full min-h-[32px] bg-transparent text-sm text-sub underline decoration-1 underline-offset-4 cursor-pointer [&>option]:bg-surface [&>option]:text-ink"
                >
                  <option value="default">Same language as the rest</option>
                  {WHISPER_LANGUAGE_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {languageLabel(opt.code)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {item.status === 'done' ? (
              <button type="button" onClick={() => onOpen(item.id)} className="btn-text px-2 text-[15px]">
                Open
              </button>
            ) : (
              <span className="pl-3 text-sm text-sub whitespace-nowrap">{sec ? formatClock(sec) : ''}</span>
            )}
            <IconButton
              icon={X}
              label={`Remove ${name}`}
              onClick={() => onRemove(item.id)}
              className="-mr-3 text-sub"
            />
          </li>
        );
      })}
    </ul>
  );
};
