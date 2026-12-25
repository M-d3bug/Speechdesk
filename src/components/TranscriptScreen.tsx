import {ChevronDown, ChevronUp, Ellipsis, Redo2, Search, Undo2, X} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {PipelineResult, SubtitleWrapOptions, TranscriptFormat, WordSpan} from '../types';
import {
  type TranscriptLine,
  exportTranscript,
  formatClockPrecise,
  groupWordsIntoLines,
} from '../utils/audioMath';
import {displayName, formatClock, formatLength, plural} from '../utils/format';
import {computeFollowScrollTop, findActivePlaybackIndex} from '../utils/playbackSync';
import {getLanguageDisplayName} from '../utils/routing';
import {
  findMatchingLineIndices,
  formatSpeakerLabel,
  replaceAllInWords,
  replaceLineWords,
} from '../utils/transcriptEdit';
import {TEXT_SIZE_MAX, TEXT_SIZE_MIN} from '../utils/settings';
import {ExportSheet, SpeakersSheet, speakersIn} from './sheets';
import {ActionRow, BackButton, IconButton, Sheet, SwitchRow} from './ui';

const MARK = 'bg-mark text-on-mark box-decoration-clone px-1 -mx-1 py-[3px]';
const ENGINE_NAMES = {voz: 'Voz', 'phonon-2.5': 'Phonon', whisper: 'Whisper'} as const;

const EditableLine: React.FC<{index: number; value: string; onCommit: (next: string) => void}> = ({
  index,
  value,
  onCommit,
}) => {
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [draft]);

  return (
    <textarea
      ref={ref}
      rows={1}
      dir="auto"
      aria-label={`Edit line ${index + 1}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
      // Never under 16px: iOS zooms the page into smaller fields
      className="field my-1 block resize-none overflow-hidden leading-[1.5] text-[max(16px,1em)]"
    />
  );
};

const highlightMatches = (text: string, query: string) => {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.split(new RegExp(`(${escaped})`, 'gi')).map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={idx} className="bg-mark text-on-mark">
        {part}
      </mark>
    ) : (
      part
    ),
  );
};

/** Keeps one function identity across renders while always calling the latest version, so memoized rows can skip. */
function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

interface Paragraph {
  /** Index of its first line, and the one after its last. */
  from: number;
  to: number;
}

/** Joins short lines into paragraphs: a new one for each speaker, and at the end of a sentence once it is long enough. */
function groupLinesIntoParagraphs(lines: TranscriptLine[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let length = 0;
  lines.forEach((line, idx) => {
    const prev = lines[idx - 1];
    const sentenceEnded = prev !== undefined && /[.!?…。！？؟]["'”’)]?$/.test(prev.text);
    if (!prev || prev.speaker !== line.speaker || (length > 180 && sentenceEnded) || length > 600) {
      paragraphs.push({from: idx, to: idx + 1});
      length = 0;
    } else {
      paragraphs[paragraphs.length - 1].to = idx + 1;
    }
    length += line.text.length;
  });
  return paragraphs;
}

type RegisterRow = (index: number, el: HTMLElement | null) => void;

const WordRow = React.memo<{
  word: WordSpan;
  index: number;
  isActive: boolean;
  registerRef: RegisterRow;
  onSeek: (sec: number) => void;
}>(({word: w, index, isActive, registerRef, onSeek}) => (
  <button
    ref={(el) => registerRef(index, el)}
    type="button"
    onClick={() => onSeek(w.start)}
    className="row row-press min-h-[44px] items-baseline"
  >
    <span className="w-[138px] shrink-0 text-sm text-sub whitespace-nowrap">
      {formatClockPrecise(w.start)} – {formatClockPrecise(w.end)}
    </span>
    <span dir="auto" className="min-w-0 break-words">
      <span className={isActive ? MARK : ''}>{w.text}</span>
    </span>
  </button>
));

const TimeButton: React.FC<{sec: number; onSeek: (sec: number) => void}> = ({sec, onSeek}) => (
  <button
    type="button"
    onClick={() => onSeek(sec)}
    aria-label={`Play from ${formatClock(sec)}`}
    className="relative min-w-[38px] shrink-0 text-left text-sm text-sub whitespace-nowrap after:absolute after:-inset-2.5 after:content-['']"
  >
    {formatClock(sec)}
  </button>
);

/** One subtitle-length phrase. It flows on inside its paragraph, or gets its own field while editing. */
const Phrase = React.memo<{
  line: TranscriptLine;
  index: number;
  /** Playback time for the active phrase, -1 for every other one so they do not re-render during playback. */
  activeTimeSec: number;
  isCurrentMatch: boolean;
  searchQuery: string;
  isEditing: boolean;
  registerRef: RegisterRow;
  onCommit: (line: TranscriptLine, nextText: string) => void;
}>(({line, index, activeTimeSec, isCurrentMatch, searchQuery, isEditing, registerRef, onCommit}) => {
  if (isEditing) {
    return (
      <div ref={(el) => registerRef(index, el)}>
        <EditableLine index={index} value={line.text} onCommit={(next) => onCommit(line, next)} />
      </div>
    );
  }
  return (
    <>
      <span
        ref={(el) => registerRef(index, el)}
        className={activeTimeSec >= 0 || isCurrentMatch ? MARK : undefined}
      >
        {searchQuery.trim()
          ? highlightMatches(line.text, searchQuery)
          : line.words.map((w, wi) => {
              const spoken = activeTimeSec >= w.start && activeTimeSec < Math.max(w.start + 0.05, w.end);
              return (
                <React.Fragment key={`${w.start}-${wi}`}>
                  <span
                    data-start={w.start}
                    className={spoken ? 'underline decoration-2 underline-offset-4' : undefined}
                  >
                    {w.text}
                  </span>
                  {wi < line.words.length - 1 ? ' ' : null}
                </React.Fragment>
              );
            })}
      </span>{' '}
    </>
  );
});

interface TranscriptScreenProps {
  result: PipelineResult;
  currentTimeSec: number;
  /** The recording is still at hand, so it can be worked on again. */
  canContinue: boolean;
  /** Other work is going on, so starting more has to wait. */
  isRunning: boolean;
  textSize: number;
  onChangeTextSize: (px: number) => void;
  exportFormat: TranscriptFormat;
  subtitleWrap: SubtitleWrapOptions;
  onChangeSubtitleWrap: (wrap: SubtitleWrapOptions) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onUpdateWords: (words: WordSpan[]) => void;
  onUpdateSpeakerNames: (names: Record<number, string>) => void;
  onExport: (format: TranscriptFormat) => void;
  onSaveAudio: () => void;
  onSeek: (sec: number) => void;
  /** Undefined when there is only one version of the audio. */
  playOriginal?: boolean;
  onChangePlayOriginal: (on: boolean) => void;
  /** Undefined when the recording has no picture. */
  showVideo?: boolean;
  onChangeShowVideo: (on: boolean) => void;
  onOtherTools: () => void;
  onTranscribeAgain: () => void;
  onBack: () => void;
  strip: React.ReactNode;
  video: React.ReactNode;
  player: React.ReactNode;
}

export const TranscriptScreen: React.FC<TranscriptScreenProps> = (props) => {
  const {result, currentTimeSec, canUndo, canRedo, onUndo, onRedo, onUpdateWords, onSeek} = props;
  const [view, setView] = useState<'phrases' | 'words'>('phrases');
  const [sheet, setSheet] = useState<'more' | 'export' | 'speakers' | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [replaceNotice, setReplaceNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const [matchCursor, setMatchCursor] = useState(0);
  const [autoFollow, setAutoFollow] = useState(true);
  const scrollRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef<Map<number, HTMLElement | null>>(new Map());
  const lastFollowedRef = useRef('');

  const lines = useMemo(() => groupWordsIntoLines(result.words), [result.words]);
  const paragraphs = useMemo(() => groupLinesIntoParagraphs(lines), [lines]);
  const speakers = useMemo(() => speakersIn(result), [result]);
  const matches = useMemo(
    () => findMatchingLineIndices(lines, searchQuery, result.speakerNames),
    [lines, searchQuery, result.speakerNames],
  );
  const currentMatchLine = matches.length > 0 ? matches[matchCursor % matches.length] : -1;
  const activeLineIdx = useMemo(
    () => findActivePlaybackIndex(lines, currentTimeSec, 0.1),
    [lines, currentTimeSec],
  );
  const activeWordIdx = useMemo(
    () => findActivePlaybackIndex(result.words, currentTimeSec, 0.05),
    [result.words, currentTimeSec],
  );

  const scrollToRow = (idx: number, anchorRatio: number, force: boolean) => {
    const container = scrollRef.current;
    const el = rowRefs.current.get(idx);
    if (!container || !el) return;
    const box = el.getBoundingClientRect();
    const top = box.top - container.getBoundingClientRect().top + container.scrollTop;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if (force) {
      container.scrollTo({top: Math.max(0, Math.round(top - container.clientHeight * anchorRatio)), behavior});
      return;
    }
    const nextTop = computeFollowScrollTop(
      top,
      box.height,
      container.clientHeight,
      container.scrollTop,
      container.scrollHeight,
      anchorRatio,
    );
    if (nextTop !== null) container.scrollTo({top: nextTop, behavior});
  };

  const activeIdx = view === 'words' ? activeWordIdx : activeLineIdx;

  useEffect(() => {
    if (!autoFollow || isEditing || searchQuery.trim() || activeIdx < 0) return;
    const key = `${view}:${activeIdx}`;
    if (lastFollowedRef.current === key) return;
    lastFollowedRef.current = key;
    scrollToRow(activeIdx, 0.32, false);
  }, [view, activeIdx, autoFollow, isEditing, searchQuery]);

  useEffect(() => setMatchCursor(0), [searchQuery]);

  const changeAutoFollow = (on: boolean) => {
    setAutoFollow(on);
    lastFollowedRef.current = '';
    if (on && activeIdx >= 0) scrollToRow(activeIdx, 0.32, true);
  };

  const pauseFollow = () => {
    if (autoFollow) setAutoFollow(false);
  };

  const jumpToMatch = (delta: number) => {
    if (matches.length === 0) return;
    const next = (matchCursor + delta + matches.length) % matches.length;
    setMatchCursor(next);
    setAutoFollow(false);
    onSeek(lines[matches[next]].start);
    scrollToRow(matches[next], 0.35, true);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setShowReplace(false);
    setSearchQuery('');
  };

  const handleCopy = async () => {
    const text = exportTranscript(result, 'txt', props.subtitleWrap);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        ta.remove();
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleReplaceAll = () => {
    if (!searchQuery) return;
    const {words, count} = replaceAllInWords(result.words, searchQuery, replaceQuery, {matchCase});
    if (count > 0) onUpdateWords(words);
    setReplaceNotice(count > 0 ? `Replaced ${count}` : 'Nothing to replace');
    window.setTimeout(() => setReplaceNotice(''), 2500);
  };

  const seekToRow = useStableCallback((sec: number) => {
    setAutoFollow(true);
    lastFollowedRef.current = '';
    onSeek(sec);
  });
  const registerRow = useCallback<RegisterRow>((idx, el) => {
    rowRefs.current.set(idx, el);
  }, []);
  const commitLine = useStableCallback((line: TranscriptLine, nextText: string) => {
    if (nextText !== line.text) onUpdateWords(replaceLineWords(result.words, line, nextText));
  });

  const undoRedo = (
    <>
      <IconButton icon={Undo2} label="Undo" disabled={!canUndo} onClick={onUndo} />
      <IconButton icon={Redo2} label="Redo" disabled={!canRedo} onClick={onRedo} />
    </>
  );
  const hasWords = result.words.length > 0;
  const facts = [
    result.engineUsed && `Made with ${ENGINE_NAMES[result.engineUsed]}`,
    result.language && `in ${getLanguageDisplayName(result.language)}`,
    result.processingMs && `took ${formatLength(Math.max(1, result.processingMs / 1000))}`,
    plural(result.words.length, 'word'),
  ];

  const copyButton = (className: string) => (
    <button type="button" disabled={!hasWords} onClick={handleCopy} className={`btn btn-primary min-h-[46px] ${className}`}>
      <span role="status">{copied ? 'Copied' : 'Copy text'}</span>
    </button>
  );
  const exportButton = (className: string) => (
    <button type="button" disabled={!hasWords} onClick={() => setSheet('export')} className={`btn btn-secondary ${className}`}>
      Export
    </button>
  );

  return (
    <>
      <header className="shrink-0 flex items-center gap-1 px-2 pt-[env(safe-area-inset-top)] min-h-[52px] lg:gap-3 lg:border-b lg:border-line lg:py-3.5 lg:pl-12 lg:pr-6">
        <BackButton onClick={props.onBack} />
        <h1 className="min-w-0 flex-1 truncate font-semibold lg:text-[22px] lg:tracking-[-0.018em]">
          {displayName(result.fileName)}
        </h1>
        <IconButton
          icon={Search}
          label="Search"
          disabled={!hasWords}
          aria-expanded={searchOpen}
          onClick={() => (searchOpen ? closeSearch() : (setView('phrases'), setSearchOpen(true)))}
        />
        {exportButton('hidden lg:inline-flex')}
        {copyButton('hidden lg:inline-flex')}
        <IconButton icon={Ellipsis} label="More" onClick={() => setSheet('more')} />
      </header>

      {props.strip}

      {searchOpen && (
        <div className="shrink-0 border-b border-line bg-surface px-5 py-2 lg:px-12">
          <div className="flex max-w-[640px] items-center gap-1">
            <input
              type="search"
              autoFocus
              enterKeyHint="search"
              aria-label="Search this transcript"
              placeholder="Search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  jumpToMatch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                  closeSearch();
                }
              }}
              className="field min-w-0 flex-1 [&::-webkit-search-cancel-button]:hidden"
            />
            <span role="status" className="min-w-[52px] text-center text-sm text-sub whitespace-nowrap">
              {searchQuery.trim() &&
                (matches.length > 0 ? `${(matchCursor % matches.length) + 1} of ${matches.length}` : 'None')}
            </span>
            <IconButton icon={ChevronUp} label="Previous match" disabled={!matches.length} onClick={() => jumpToMatch(-1)} className="w-9" />
            <IconButton icon={ChevronDown} label="Next match" disabled={!matches.length} onClick={() => jumpToMatch(1)} className="w-9" />
            <IconButton icon={X} label="Close search" onClick={closeSearch} className="w-9" />
          </div>
          {showReplace && (
            <div className="mt-2 flex max-w-[640px] flex-wrap items-center gap-x-3 gap-y-1">
              <input
                type="text"
                aria-label="Replace with"
                placeholder="Replace with"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleReplaceAll();
                  }
                }}
                className="field min-w-[150px] flex-1"
              />
              <button type="button" disabled={!searchQuery} onClick={handleReplaceAll} className="btn btn-secondary">
                Replace all
              </button>
              <div className="flex w-full items-center">
                <label className="flex min-h-[44px] flex-1 cursor-pointer items-center gap-2.5 text-[15px]">
                  <input
                    type="checkbox"
                    checked={matchCase}
                    onChange={(e) => setMatchCase(e.target.checked)}
                    className="check"
                  />
                  Match capital letters
                </label>
                <span role="status" className="text-sm text-sub">
                  {replaceNotice}
                </span>
                {undoRedo}
              </div>
            </div>
          )}
        </div>
      )}

      {isEditing && (
        <div className="shrink-0 border-b border-line bg-surface px-5 lg:px-12">
          <div className="flex max-w-[640px] items-center">
            <span className="flex-1 text-[15px] text-sub">Editing the text</span>
            {undoRedo}
            <button type="button" onClick={() => setIsEditing(false)} className="btn-text ml-2">
              Done
            </button>
          </div>
        </div>
      )}

      {props.video}

      <main
        ref={scrollRef}
        onWheel={pauseFollow}
        onTouchMove={pauseFollow}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 lg:px-12 lg:py-7"
      >
        <div className="max-w-[640px]" style={{fontSize: props.textSize}}>
          {!hasWords ? (
            <p className="text-lg text-sub">No speech was found in this recording.</p>
          ) : view === 'words' ? (
            result.words.map((w, idx) => (
              <WordRow
                key={`${w.start}-${idx}`}
                word={w}
                index={idx}
                isActive={idx === activeWordIdx}
                registerRef={registerRow}
                onSeek={seekToRow}
              />
            ))
          ) : (
            paragraphs.map(({from, to}) => {
              const first = lines[from];
              const startsTurn =
                first.speaker !== undefined && (from === 0 || lines[from - 1].speaker !== first.speaker);
              return (
                <div
                  key={from}
                  // Long transcripts: paragraphs off screen are not laid out until they come near
                  className="-mx-2 px-2 pb-4 [contain-intrinsic-size:auto_140px] [content-visibility:auto]"
                >
                  {startsTurn && (
                    <div className="mb-0.5 flex items-baseline gap-2.5">
                      <strong className="text-sm font-semibold">
                        {highlightMatches(formatSpeakerLabel(first.speaker!, result.speakerNames), searchQuery)}
                      </strong>
                      <TimeButton sec={first.start} onSeek={seekToRow} />
                    </div>
                  )}
                  <div className="flex items-baseline gap-3">
                    {speakers.length === 0 && <TimeButton sec={first.start} onSeek={seekToRow} />}
                    <div
                      dir="auto"
                      onClick={(e) => {
                        const start = (e.target as HTMLElement).dataset.start;
                        // A click that ends a text selection is for copying, not for playing
                        if (start !== undefined && window.getSelection()?.isCollapsed !== false) {
                          seekToRow(Number(start));
                        }
                      }}
                      className="min-w-0 flex-1 break-words leading-[1.58]"
                    >
                      {lines.slice(from, to).map((line, i) => (
                        <Phrase
                          key={`${line.start}-${i}`}
                          line={line}
                          index={from + i}
                          activeTimeSec={from + i === activeLineIdx ? currentTimeSec : -1}
                          isCurrentMatch={from + i === currentMatchLine}
                          searchQuery={searchQuery}
                          isEditing={isEditing}
                          registerRef={registerRow}
                          onCommit={commitLine}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </main>

      <div className="shrink-0 flex gap-3 border-t border-line bg-surface px-5 py-3 lg:hidden">
        {copyButton('flex-1')}
        {exportButton('flex-1')}
      </div>
      {props.player}

      {sheet === 'more' && (
        <Sheet title="More" onClose={() => setSheet(null)}>
          <div className="rows">
            {hasWords && (
              <>
                <label className="row">
                  <span className="flex-1 font-medium">Text size</span>
                  <span aria-hidden="true" className="text-sm text-sub">
                    A
                  </span>
                  <input
                    type="range"
                    min={TEXT_SIZE_MIN}
                    max={TEXT_SIZE_MAX}
                    value={props.textSize}
                    aria-valuetext={`${props.textSize} pixels`}
                    onChange={(e) => props.onChangeTextSize(Number(e.target.value))}
                    className="h-11 w-[46%] cursor-pointer accent-action"
                  />
                  <span aria-hidden="true" className="text-2xl leading-none text-sub">
                    A
                  </span>
                </label>
                <ActionRow
                  label="Edit text"
                  onClick={() => {
                    setView('phrases');
                    closeSearch();
                    setIsEditing(true);
                    setSheet(null);
                  }}
                />
                <ActionRow
                  label="Find and replace"
                  onClick={() => {
                    setView('phrases');
                    setIsEditing(false);
                    setSearchOpen(true);
                    setShowReplace(true);
                    setSheet(null);
                  }}
                />
                {speakers.length > 0 && (
                  <ActionRow label="Rename speakers" onClick={() => setSheet('speakers')} />
                )}
                <SwitchRow
                  label="Show every word’s timing"
                  checked={view === 'words'}
                  onChange={(on) => {
                    setIsEditing(false);
                    closeSearch();
                    setView(on ? 'words' : 'phrases');
                  }}
                />
                <SwitchRow label="Follow along while playing" checked={autoFollow} onChange={changeAutoFollow} />
              </>
            )}
            {props.showVideo !== undefined && (
              <SwitchRow label="Show the video" checked={props.showVideo} onChange={props.onChangeShowVideo} />
            )}
            {props.playOriginal !== undefined && (
              <SwitchRow
                label="Play the original sound"
                hint="Instead of the cleaned version"
                checked={props.playOriginal}
                onChange={props.onChangePlayOriginal}
              />
            )}
            {props.canContinue && (
              <>
                <ActionRow
                  label="Transcribe again"
                  hint="With another model or other settings"
                  disabled={props.isRunning}
                  onClick={props.onTranscribeAgain}
                />
                <ActionRow
                  label="Do something else with it"
                  hint="Clean the sound, remove ums, see who speaks"
                  disabled={props.isRunning}
                  onClick={() => {
                    setSheet(null);
                    props.onOtherTools();
                  }}
                />
              </>
            )}
          </div>
          <p className="pt-3 text-sm text-sub">{facts.filter(Boolean).join(', ')}.</p>
        </Sheet>
      )}
      {sheet === 'export' && (
        <ExportSheet
          initialFormat={props.exportFormat}
          subtitleWrap={props.subtitleWrap}
          onChangeSubtitleWrap={props.onChangeSubtitleWrap}
          onExport={(fmt) => {
            props.onExport(fmt);
            setSheet(null);
          }}
          onSaveAudio={result.outputWavBlob ? props.onSaveAudio : undefined}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'speakers' && (
        <SpeakersSheet result={result} onChange={props.onUpdateSpeakerNames} onClose={() => setSheet(null)} />
      )}
    </>
  );
};
