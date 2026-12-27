import React, {useState} from 'react';
import type {
  AppMode,
  EngineChoice,
  PipelineResult,
  SubtitleWrapOptions,
  TimestampGranularity,
  TranscriptFormat,
  WhisperSize,
} from '../types';
import {getModelNote} from '../utils/modelGuide';
import {WHISPER_LANGUAGE_OPTIONS} from '../utils/routing';
import {getUniqueSpeakers} from '../utils/transcriptEdit';
import {languageLabel} from './SetupScreen';
import {SubtitleWrapFields} from './SubtitleWrapFields';
import {ActionRow, ChoiceRow, SelectRow, Sheet} from './ui';

const ENGINES: Array<{id: EngineChoice; label: string}> = [
  {id: 'voz', label: 'Voz'},
  {id: 'whisper', label: 'Whisper'},
  {id: 'phonon', label: 'Phonon'},
];

export const TIMING_OPTIONS = [
  ['segment', 'By phrase'],
  ['word', 'By word'],
] as const satisfies ReadonlyArray<readonly [TimestampGranularity, string]>;

export const LANGUAGE_OPTIONS = WHISPER_LANGUAGE_OPTIONS.map((o) => [o.code, languageLabel(o.code)] as const);

export const WHISPER_SIZE_OPTIONS = [
  ['tiny', 'Tiny, 40 MB'],
  ['base', 'Base, 75 MB'],
  ['small', 'Small, 240 MB'],
  ['turbo', 'Large v3 Turbo, 540 MB'],
] as const satisfies ReadonlyArray<readonly [WhisperSize, string]>;

export const ModelSheet: React.FC<{
  engine: EngineChoice;
  onChangeEngine: (engine: EngineChoice) => void;
  whisperSize: WhisperSize;
  onChangeWhisperSize: (size: WhisperSize) => void;
  whisperLanguage: string;
  onChangeWhisperLanguage: (code: string) => void;
  timing: TimestampGranularity;
  onChangeTiming: (timing: TimestampGranularity) => void;
  findLanguageFirst: boolean;
  onChangeFindLanguageFirst: (on: boolean) => void;
  onClose: () => void;
}> = (p) => (
  <Sheet title="Choose a model" onClose={p.onClose}>
    <div role="radiogroup" aria-label="Model">
      {ENGINES.map(({id, label}) => {
        return (
          <React.Fragment key={id}>
            <ChoiceRow
              type="radio"
              name="engine"
              label={label}
              hint={getModelNote(id, p.whisperSize)}
              checked={p.engine === id}
              onChange={() => p.onChangeEngine(id)}
            />
            {id === 'whisper' && p.engine === 'whisper' && (
              <div className="pl-[34px]">
                <SelectRow
                  label="Size"
                  value={p.whisperSize}
                  options={WHISPER_SIZE_OPTIONS}
                  onChange={p.onChangeWhisperSize}
                />
                <SelectRow
                  label="Language"
                  value={p.whisperLanguage}
                  options={LANGUAGE_OPTIONS}
                  onChange={p.onChangeWhisperLanguage}
                />
                {p.whisperLanguage === 'auto' && (
                  <ChoiceRow
                    type="checkbox"
                    label="Find the language first"
                    hint="Slower"
                    checked={p.findLanguageFirst}
                    onChange={p.onChangeFindLanguageFirst}
                  />
                )}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
    <SelectRow label="Timing" value={p.timing} options={TIMING_OPTIONS} onChange={p.onChangeTiming} />
    <button type="button" onClick={p.onClose} className="btn btn-primary mt-4 w-full">
      Use {ENGINES.find((e) => e.id === p.engine)!.label}
    </button>
  </Sheet>
);

const TOOLS: Array<{mode: AppMode; label: string}> = [
  {mode: 'transcribe', label: 'Transcribe'},
  {mode: 'clear', label: 'Clean up the sound'},
  {mode: 'uhm', label: 'Remove ums and uhs'},
  {mode: 'who', label: 'See who speaks when'},
  {mode: 'ear', label: 'Find the language'},
];

export const ToolsSheet: React.FC<{
  title: string;
  /** The tool whose result is on screen, or 'transcribe' before anything has run. */
  except: AppMode;
  /** The recording itself is still at hand, not just its text. */
  hasRecording: boolean;
  /** Present when there is text to translate. */
  onTranslate?: () => void;
  onSummarize?: () => void;
  onPick: (mode: AppMode) => void;
  onClose: () => void;
}> = ({title, except, hasRecording, onTranslate, onSummarize, onPick, onClose}) => (
  <Sheet title={title} onClose={onClose}>
    <div className="rows">
      {onSummarize && <ActionRow label="Summarize" onClick={onSummarize} />}
      {onTranslate && <ActionRow label="Translate" onClick={onTranslate} />}
      {hasRecording &&
        TOOLS.filter((t) => t.mode !== except).map(({mode, label}) => (
          <ActionRow key={mode} label={label} onClick={() => onPick(mode)} />
        ))}
    </div>
  </Sheet>
);

const FORMATS: Array<{id: TranscriptFormat; label: string; hint: string}> = [
  {id: 'srt', label: 'Subtitles', hint: 'SRT'},
  {id: 'vtt', label: 'Web subtitles', hint: 'VTT'},
  {id: 'txt', label: 'Plain text', hint: 'TXT'},
  {id: 'json', label: 'Data', hint: 'JSON'},
  {id: 'md', label: 'Notes', hint: 'MD'},
  {id: 'csv', label: 'Spreadsheet', hint: 'CSV'},
  {id: 'ass', label: 'Styled subtitles', hint: 'ASS'},
  {id: 'lrc', label: 'Synced lyrics', hint: 'LRC'},
];
const COMMON_COUNT = 4;

export const FORMAT_OPTIONS = FORMATS.map((f) => [f.id, `${f.label} (${f.id.toUpperCase()})`] as const);

export const ExportSheet: React.FC<{
  initialFormat: TranscriptFormat;
  subtitleWrap: SubtitleWrapOptions;
  onChangeSubtitleWrap: (wrap: SubtitleWrapOptions) => void;
  onExport: (format: TranscriptFormat) => void;
  /** Present when clean-up steps made a new version of the audio. */
  onSaveAudio?: () => void;
  onClose: () => void;
}> = ({initialFormat, subtitleWrap, onChangeSubtitleWrap, onExport, onSaveAudio, onClose}) => {
  const [format, setFormat] = useState(initialFormat);
  const [showAll, setShowAll] = useState(FORMATS.findIndex((f) => f.id === initialFormat) >= COMMON_COUNT);
  const chosen = FORMATS.find((f) => f.id === format)!;

  return (
    <Sheet title="Export" onClose={onClose}>
      <div role="radiogroup" aria-label="Format">
        {FORMATS.slice(0, showAll ? undefined : COMMON_COUNT).map((f) => (
          <ChoiceRow
            key={f.id}
            type="radio"
            name="format"
            label={f.label}
            hint={f.hint}
            checked={format === f.id}
            onChange={() => setFormat(f.id)}
          />
        ))}
      </div>
      {!showAll && (
        <button type="button" onClick={() => setShowAll(true)} className="btn-text">
          More formats
        </button>
      )}
      {(format === 'srt' || format === 'vtt' || format === 'ass') && (
        <div className="pt-4">
          <SubtitleWrapFields value={subtitleWrap} onChange={onChangeSubtitleWrap} />
        </div>
      )}
      <div className="flex flex-col items-center gap-1 pt-4">
        <button type="button" onClick={() => onExport(format)} className="btn btn-primary w-full">
          Export {chosen.label.toLowerCase()}
        </button>
        {onSaveAudio && (
          <button type="button" onClick={onSaveAudio} className="btn-text">
            Save the cleaned audio
          </button>
        )}
      </div>
    </Sheet>
  );
};

/** Speakers in a result, whether it is a transcript or a list of turns. */
export function speakersIn(result: PipelineResult): number[] {
  return result.mode === 'who'
    ? [...new Set(result.turns.map((t) => t.speaker))].sort((a, b) => a - b)
    : getUniqueSpeakers(result.words);
}

export const SpeakersSheet: React.FC<{
  result: PipelineResult;
  onChange: (names: Record<number, string>) => void;
  onClose: () => void;
}> = ({result, onChange, onClose}) => (
  <Sheet title="Rename speakers" onClose={onClose}>
    <div className="flex flex-col gap-3 pb-4">
      {speakersIn(result).map((speaker) => (
        <label key={speaker} className="flex items-center gap-3">
          <span className="w-24 shrink-0 text-[15px]">Speaker {speaker}</span>
          <input
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            placeholder="Name"
            value={result.speakerNames?.[speaker] ?? ''}
            onChange={(e) => onChange({...(result.speakerNames ?? {}), [speaker]: e.target.value})}
            className="field"
          />
        </label>
      ))}
    </div>
    <button type="button" onClick={onClose} className="btn btn-primary w-full">
      Done
    </button>
  </Sheet>
);
