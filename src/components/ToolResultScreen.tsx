import {Redo2, Undo2} from 'lucide-react';
import React, {useState} from 'react';
import type {PipelineResult} from '../types';
import {displayName, formatClock, formatLength, plural} from '../utils/format';
import {getLanguageDisplayName} from '../utils/routing';
import {formatSpeakerLabel} from '../utils/transcriptEdit';
import {SpeakersSheet, speakersIn} from './sheets';
import {Footer, IconButton, ScreenHeader} from './ui';

interface ToolResultScreenProps {
  result: PipelineResult;
  /** The recording is still at hand, so it can be changed, heard and worked on again. */
  canContinue: boolean;
  /** Other work is going on, so starting more has to wait. */
  isRunning: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Undefined when there is only one version of the audio. */
  playOriginal?: boolean;
  onChangePlayOriginal: (on: boolean) => void;
  onToggleFiller: (index: number) => void;
  onSetAllFillers: (action: 'cut' | 'restore') => void;
  onHearOriginal: (sec: number) => void;
  onUpdateSpeakerNames: (names: Record<number, string>) => void;
  onSaveAudio: () => void;
  onTranscribe: () => void;
  onOtherTools: () => void;
  onSeek: (sec: number) => void;
  onBack: () => void;
  strip: React.ReactNode;
  player: React.ReactNode;
}

const Title: React.FC<{children: React.ReactNode; sub?: React.ReactNode}> = ({children, sub}) => (
  <div className="pb-5">
    <h1 className="text-[30px] lg:text-[34px] font-semibold leading-tight tracking-[-0.018em]">{children}</h1>
    {sub && <p className="mt-2 text-[15px] text-sub text-pretty">{sub}</p>}
  </div>
);

export const ToolResultScreen: React.FC<ToolResultScreenProps> = (props) => {
  const {result} = props;
  const [renaming, setRenaming] = useState(false);
  const hasAudio = Boolean(result.outputWavBlob);
  const language = result.mode === 'ear' && result.language ? getLanguageDisplayName(result.language) : null;

  const transcribeLabel =
    result.mode === 'clear' || result.mode === 'uhm'
      ? 'Transcribe this version'
      : result.mode === 'who'
        ? 'Transcribe with these speakers'
        : language
          ? `Transcribe in ${language}`
          : 'Transcribe';

  return (
    <>
      <ScreenHeader title={displayName(result.fileName)} onBack={props.onBack} />
      {props.strip}
      <main className="flex-1 min-h-0 overflow-y-auto px-5 pt-3 pb-6 lg:px-12 lg:pt-11">
        <div className="max-w-[640px]">
          <p className="hidden lg:block pb-2 font-semibold">{displayName(result.fileName)}</p>
          {result.mode === 'uhm' && <Fillers {...props} />}
          {result.mode === 'clear' && (
            <Title
              sub={
                typeof result.measuredLUFS === 'number'
                  ? `Loudness evened out. The original was at ${result.measuredLUFS.toFixed(1).replace('-', '−')} LUFS.`
                  : 'Background noise is reduced and the loudness evened out.'
              }
            >
              The sound is cleaned up
            </Title>
          )}
          {result.mode === 'who' && <Turns {...props} onRename={() => setRenaming(true)} />}
          {result.mode === 'ear' && <Language result={result} />}
          {props.playOriginal !== undefined && (
            <fieldset className="flex flex-wrap gap-x-7 pt-2">
              <legend className="sr-only">Which version to play</legend>
              {[false, true].map((original) => (
                <label key={String(original)} className="flex min-h-[44px] cursor-pointer items-center gap-2.5">
                  <input
                    type="radio"
                    name="version"
                    checked={props.playOriginal === original}
                    onChange={() => props.onChangePlayOriginal(original)}
                    className="radio"
                  />
                  {original ? 'Play the original' : 'Play the new version'}
                </label>
              ))}
            </fieldset>
          )}
        </div>
      </main>
      <Footer raised>
        <div className="flex w-full flex-col items-center gap-2 lg:flex-row lg:gap-3 lg:px-7">
          {hasAudio && (
            <button type="button" onClick={props.onSaveAudio} className="btn btn-primary w-full lg:w-auto">
              Save audio
            </button>
          )}
          {props.canContinue && (
            <>
              <button
                type="button"
                disabled={props.isRunning}
                onClick={props.onTranscribe}
                className={`btn w-full lg:w-auto ${hasAudio ? 'btn-secondary' : 'btn-primary'}`}
              >
                {transcribeLabel}
              </button>
              <button
                type="button"
                disabled={props.isRunning}
                onClick={props.onOtherTools}
                className="btn-text lg:ml-3"
              >
                Do something else with it
              </button>
            </>
          )}
          {!hasAudio && !props.canContinue && (
            <p className="py-2 text-center text-[15px] text-sub">Add the recording again to carry on with it.</p>
          )}
        </div>
      </Footer>
      {props.player}
      {renaming && (
        <SpeakersSheet result={result} onChange={props.onUpdateSpeakerNames} onClose={() => setRenaming(false)} />
      )}
    </>
  );
};

const Fillers: React.FC<ToolResultScreenProps> = ({
  result,
  canContinue,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onToggleFiller,
  onSetAllFillers,
  onHearOriginal,
}) => {
  const kept = new Set(result.excludedFillerIndices ?? []);
  const cuts = result.fillers.filter((_, idx) => !kept.has(idx));
  const savedSec = cuts.reduce((sum, f) => sum + (f.end - f.start), 0);

  if (result.fillers.length === 0) {
    return <Title sub="Nothing was cut.">No ums or uhs found</Title>;
  }
  return (
    <>
      <Title
        sub={
          canContinue
            ? 'Tap a time to hear it. Untick a cut to keep the sound.'
            : 'Add the recording again to hear or change the cuts.'
        }
      >
        {plural(cuts.length, 'cut')}, {savedSec < 10 ? `${savedSec.toFixed(1)} s` : formatLength(savedSec)} shorter
      </Title>
      {canContinue && (
        <div className="flex items-center gap-5 border-b border-mute">
          <button
            type="button"
            disabled={kept.size === 0}
            onClick={() => onSetAllFillers('cut')}
            className="btn-text text-[15px]"
          >
            Cut all
          </button>
          <button
            type="button"
            disabled={cuts.length === 0}
            onClick={() => onSetAllFillers('restore')}
            className="btn-text text-[15px]"
          >
            Keep all
          </button>
          <span className="ml-auto flex">
            <IconButton icon={Undo2} label="Undo" disabled={!canUndo} onClick={onUndo} />
            <IconButton icon={Redo2} label="Redo" disabled={!canRedo} onClick={onRedo} />
          </span>
        </div>
      )}
      <ul className="rows">
        {result.fillers.map((f, idx) => {
          const isCut = !kept.has(idx);
          const time = formatClock(f.start);
          return (
            <li key={`${f.start}-${idx}`} className="row">
              <label className={`flex min-h-[36px] flex-1 items-center gap-3 ${canContinue ? 'cursor-pointer' : ''}`}>
                <input
                  type="checkbox"
                  aria-label={`Cut the ${f.type ?? 'um'} at ${time}`}
                  checked={isCut}
                  disabled={!canContinue}
                  onChange={() => onToggleFiller(idx)}
                  className="check"
                />
                <span className={`text-lg ${isCut ? 'bg-mark px-1 text-on-mark line-through' : ''}`}>
                  {f.type ?? 'um'}
                </span>
                <span className="text-sm text-sub">{Math.round(f.confidence * 100)}% sure</span>
              </label>
              {canContinue ? (
                <button
                  type="button"
                  aria-label={`Hear ${time}`}
                  onClick={() => onHearOriginal(f.start)}
                  className="btn-text text-[15px]"
                >
                  {time}
                </button>
              ) : (
                <span className="text-sm text-sub">{time}</span>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
};

const Turns: React.FC<ToolResultScreenProps & {onRename: () => void}> = ({result, canContinue, onSeek, onRename}) => {
  const speakers = speakersIn(result);
  if (speakers.length === 0) return <Title>No separate speakers found</Title>;
  return (
    <>
      <Title sub={`${plural(result.turns.length, 'turn')}.${canContinue ? ' Tap one to hear it.' : ''}`}>
        {plural(speakers.length, 'person speaks', 'people speak')}
      </Title>
      <div className="border-b border-mute">
        <button type="button" onClick={onRename} className="btn-text text-[15px]">
          Rename speakers
        </button>
      </div>
      <div className="rows">
        {result.turns.map((t, idx) => (
          <button
            key={`${t.start}-${idx}`}
            type="button"
            disabled={!canContinue}
            onClick={() => onSeek(t.start)}
            className="row row-press">
            <span className="min-w-0 flex-1 truncate font-medium">
              {formatSpeakerLabel(t.speaker, result.speakerNames)}
            </span>
            <span className="text-sm text-sub whitespace-nowrap">
              {formatClock(t.start)} – {formatClock(t.end)}
            </span>
          </button>
        ))}
      </div>
    </>
  );
};

const Language: React.FC<{result: PipelineResult}> = ({result}) => {
  const candidates = (result.candidates ?? []).filter((c) => c.probability >= 0.005);
  return (
    <>
      <Title
        sub={
          !result.language
            ? 'Try a longer or clearer part of the recording.'
            : result.languageReliable
              ? 'This looks certain.'
              : 'This is a guess. Short or noisy recordings are harder.'
        }
      >
        {result.language ? getLanguageDisplayName(result.language) : 'No language found'}
      </Title>
      {candidates.length > 0 && (
        <ul className="border-t border-mute">
          {candidates.map((c) => {
            const pct = Math.round(c.probability * 100);
            return (
              <li key={c.language} className="row">
                <span className="w-32 shrink-0 truncate">{getLanguageDisplayName(c.language)}</span>
                <span aria-hidden="true" className="h-1.5 flex-1 bg-line">
                  <span className="block h-full bg-action" style={{width: `${Math.max(1, pct)}%`}} />
                </span>
                <span className="w-11 text-right text-sm text-sub">{pct}%</span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
};
