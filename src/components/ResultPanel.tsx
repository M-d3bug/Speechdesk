import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Globe,
  LocateFixed,
  Pencil,
  Redo2,
  Replace,
  RotateCcw,
  Scissors,
  Search,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import type {
  AppMode,
  PipelineResult,
  SubtitleWrapOptions,
  TranscriptFormat,
  WordSpan,
} from '../types';
import {
  type TranscriptLine,
  TRANSCRIPT_FORMAT_META,
  exportTranscript,
  formatClockPrecise,
  formatClockShort,
  groupWordsIntoLines,
} from '../utils/audioMath';
import {computeFollowScrollTop, findActivePlaybackIndex} from '../utils/playbackSync';
import {getLanguageDisplayName, normalizeWhisperLanguage} from '../utils/routing';
import {
  findMatchingLineIndices,
  formatSpeakerLabel,
  getUniqueSpeakers,
  replaceAllInWords,
  replaceLineWords,
} from '../utils/transcriptEdit';
import {ModelIcon} from './ModelMarks';
import {SubtitleWrapFields} from './SubtitleWrapFields';

const MODE_LABELS: Record<AppMode, string> = {
  transcribe: 'Transcribe',
  clear: 'Clean Audio',
  uhm: 'Detect Fillers',
  who: 'Diarize Speakers',
  ear: 'Identify Language',
};

const RESULT_HEADINGS: Record<AppMode, string> = {
  transcribe: 'Transcript',
  clear: 'Enhanced Audio',
  uhm: 'Filler Cuts',
  who: 'Speaker Turns',
  ear: 'Language Detection',
};

const EditableLineInput: React.FC<{
  index: number;
  value: string;
  onCommit: (nextValue: string) => void;
}> = ({index, value, onCommit}) => {
  const [draft, setDraft] = useState(value);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  return (
    <textarea
      ref={textareaRef}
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
      className="w-full px-2.5 py-1.5 text-sm leading-relaxed bg-[var(--surface)] border border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none rounded-md text-[var(--ink)] resize-none overflow-hidden block"
    />
  );
};

const renderHighlightedText = (text: string, query: string) => {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={idx} className="bg-[var(--highlight)] text-[var(--ink)] rounded-sm px-0.5">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
};

/** Keeps one function identity across renders while always calling the latest version, so memoized rows can skip. */
function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

const WordRow = React.memo<{
  word: WordSpan;
  index: number;
  isActive: boolean;
  registerRef: (index: number, el: HTMLButtonElement | null) => void;
  onSeek: (sec: number) => void;
}>(({word: w, index, isActive, registerRef, onSeek}) => (
  <button
    ref={(el) => {
      registerRef(index, el);
    }}
    type="button"
    data-active={isActive ? 'true' : undefined}
    onClick={() => onSeek(w.start)}
    className={`w-full text-left grid grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[156px_1fr] gap-4 px-2.5 py-2 hover:bg-[var(--surface-hover)] transition-colors items-baseline rounded ${
      isActive ? 'bg-[var(--active-row)] ring-1 ring-inset ring-[var(--accent-border)]' : ''
    }`}
  >
    <span className="font-mono-nums text-xs text-[var(--ink-muted)] whitespace-nowrap">
      {formatClockPrecise(w.start)} – {formatClockPrecise(w.end)}
    </span>
    <span
      dir="auto"
      className={`text-sm break-words ${
        isActive ? 'text-[var(--accent)] font-medium' : 'text-[var(--ink)]'
      }`}
    >
      {w.text}
    </span>
  </button>
));

const PhraseRow = React.memo<{
  line: TranscriptLine;
  index: number;
  /** Playback time for the active row, -1 for every other row so they do not re-render during playback. */
  activeTimeSec: number;
  isCurrentMatch: boolean;
  isSearchHit: boolean;
  speakerText: string | null;
  searchQuery: string;
  preciseTiming: boolean;
  isEditing: boolean;
  registerRef: (index: number, el: HTMLDivElement | null) => void;
  onSeek: (sec: number) => void;
  onCommit: (line: TranscriptLine, nextText: string) => void;
}>(
  ({
    line,
    index,
    activeTimeSec,
    isCurrentMatch,
    isSearchHit,
    speakerText,
    searchQuery,
    preciseTiming,
    isEditing,
    registerRef,
    onSeek,
    onCommit,
  }) => {
    const lineActive = activeTimeSec >= 0;
    return (
      <div
        ref={(el) => {
          registerRef(index, el);
        }}
        data-active={lineActive ? 'true' : undefined}
        className={`grid grid-cols-1 sm:grid-cols-[148px_1fr] gap-1.5 sm:gap-4 px-2.5 py-3 items-baseline transition-colors rounded ${
          isCurrentMatch
            ? 'bg-[var(--highlight)]'
            : lineActive
              ? 'bg-[var(--active-row)] ring-1 ring-inset ring-[var(--accent-border)]'
              : isSearchHit
                ? 'bg-[var(--surface-muted)]'
                : 'hover:bg-[var(--surface-hover)]'
        }`}
      >
        <div className="flex flex-wrap sm:flex-col items-baseline gap-x-2">
          <button
            type="button"
            onClick={() => onSeek(line.start)}
            className="text-left font-mono-nums text-xs text-[var(--ink-muted)] hover:text-[var(--accent)] whitespace-nowrap"
          >
            {preciseTiming
              ? `${formatClockPrecise(line.start)} – ${formatClockPrecise(line.end)}`
              : `${formatClockShort(line.start)} – ${formatClockShort(line.end)}`}
          </button>
          {speakerText && (
            <span className="text-xs font-semibold text-[var(--accent)] truncate max-w-[140px]">
              {renderHighlightedText(speakerText, searchQuery)}
            </span>
          )}
        </div>

        {isEditing ? (
          <EditableLineInput
            index={index}
            value={line.text}
            onCommit={(nextText) => onCommit(line, nextText)}
          />
        ) : (
          <p dir="auto" className="min-w-0 break-words text-[14px] text-[var(--ink)] leading-relaxed">
            {searchQuery.trim()
              ? renderHighlightedText(line.text, searchQuery)
              : line.words.map((w, wi) => {
                  const wordActive =
                    activeTimeSec >= w.start && activeTimeSec < Math.max(w.start + 0.05, w.end);
                  return (
                    <React.Fragment key={`${w.start}-${wi}`}>
                      <button
                        type="button"
                        onClick={() => onSeek(w.start)}
                        title={`${formatClockPrecise(w.start)} – ${formatClockPrecise(w.end)}`}
                        className={`inline text-left rounded-sm transition-colors hover:text-[var(--accent)] ${
                          wordActive
                            ? 'text-[var(--accent)] underline decoration-[var(--accent)] decoration-2 underline-offset-4'
                            : ''
                        }`}
                      >
                        {w.text}
                      </button>
                      {wi < line.words.length - 1 ? ' ' : null}
                    </React.Fragment>
                  );
                })}
          </p>
        )}
      </div>
    );
  },
);

interface ResultPanelProps {
  result: PipelineResult;
  currentTimeSec?: number;
  canContinueAudio?: boolean;
  exportFormat: TranscriptFormat;
  subtitleWrap?: SubtitleWrapOptions;
  onChangeSubtitleWrap?: (wrap: SubtitleWrapOptions) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onContinueIn?: (
    nextMode: AppMode,
    opts?: {useLanguage?: string; useSpeakerTurns?: boolean},
  ) => void;
  onUpdateWords?: (words: WordSpan[]) => void;
  onUpdateSpeakerNames?: (speakerNames: Record<number, string>) => void;
  onToggleFiller?: (index: number) => void;
  onSetAllFillers?: (action: 'cut' | 'restore') => void;
  onDownloadText: (filename: string, content: string, mime?: string) => void;
  onDownloadBlob: (filename: string, blob: Blob) => void;
  onSeek: (sec: number) => void;
}

const PRIMARY_FORMATS: TranscriptFormat[] = ['txt', 'srt', 'vtt', 'json'];
const EXTRA_FORMATS: TranscriptFormat[] = ['csv', 'md', 'ass', 'lrc'];
const DEFAULT_WRAP: SubtitleWrapOptions = {maxCharsPerLine: 42, maxLines: 2};

export const ResultPanel: React.FC<ResultPanelProps> = ({
  result,
  currentTimeSec = -1,
  canContinueAudio = false,
  exportFormat,
  subtitleWrap = DEFAULT_WRAP,
  onChangeSubtitleWrap,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onContinueIn,
  onUpdateWords,
  onUpdateSpeakerNames,
  onToggleFiller,
  onSetAllFillers,
  onDownloadText,
  onDownloadBlob,
  onSeek,
}) => {
  const [transcriptView, setTranscriptView] = useState<'phrases' | 'words'>('phrases');
  const [moreOpen, setMoreOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [showSpeakers, setShowSpeakers] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [replaceNotice, setReplaceNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const [matchCursor, setMatchCursor] = useState(0);
  const [autoFollow, setAutoFollow] = useState(true);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement | null>>(new Map());
  const wordRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const lastAutoFollowedRef = useRef<string>('');
  const lastResultIdRef = useRef<string>(result.id);

  useEffect(() => {
    if (lastResultIdRef.current === result.id) return;
    lastResultIdRef.current = result.id;
    setTranscriptView('phrases');
    setMoreOpen(false);
    setIsEditing(false);
    setShowSpeakers(false);
    setShowReplace(false);
    setSearchQuery('');
    setReplaceQuery('');
    setReplaceNotice('');
    setCopied(false);
    setMatchCursor(0);
    setAutoFollow(true);
    lastAutoFollowedRef.current = '';
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [result.id]);

  useEffect(() => {
    if (!moreOpen) return;
    const close = () => setMoreOpen(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    // Only a width change moves the button; phones also fire resize when the on-screen keyboard opens.
    const openedWidth = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== openedWidth) close();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [moreOpen]);

  // Rendered at the end of <body>: inside the transcript card it would be cut off by the card's rounded, clipped edge.
  const openMoreMenu = () => {
    const btn = moreButtonRef.current?.getBoundingClientRect();
    if (!btn) return;
    if (window.innerWidth < 640) {
      setMenuStyle({});
    } else {
      const spaceBelow = window.innerHeight - btn.bottom;
      const openUp = spaceBelow < 320 && btn.top > spaceBelow;
      setMenuStyle({
        right: Math.max(8, document.documentElement.clientWidth - btn.right),
        ...(openUp
          ? {bottom: window.innerHeight - btn.top + 6, maxHeight: btn.top - 14}
          : {top: btn.bottom + 6, maxHeight: spaceBelow - 14}),
      });
    }
    setMoreOpen(true);
  };

  const lines = useMemo(() => groupWordsIntoLines(result.words), [result.words]);
  const speakers = useMemo(() => getUniqueSpeakers(result.words), [result.words]);
  const whoSpeakers = useMemo(() => {
    const seen = new Set<number>();
    for (const t of result.turns) seen.add(t.speaker);
    return Array.from(seen).sort((a, b) => a - b);
  }, [result.turns]);
  const excludedFillerSet = useMemo(
    () => new Set(result.excludedFillerIndices ?? []),
    [result.excludedFillerIndices],
  );
  const detectedLangCode = result.language
    ? (normalizeWhisperLanguage(result.language) ?? result.language).toUpperCase()
    : null;
  const detectedLangName = result.language ? getLanguageDisplayName(result.language) : null;
  const matchingLineIndices = useMemo(
    () => findMatchingLineIndices(lines, searchQuery, result.speakerNames),
    [lines, searchQuery, result.speakerNames],
  );
  const matchingLineSet = useMemo(() => new Set(matchingLineIndices), [matchingLineIndices]);
  const activeMatchLineIdx =
    matchingLineIndices.length > 0
      ? matchingLineIndices[matchCursor % matchingLineIndices.length]
      : -1;
  const hasPreciseTiming = result.timestampGranularity === 'word';
  const activeLineIdx = useMemo(
    () => findActivePlaybackIndex(lines, currentTimeSec, 0.1),
    [lines, currentTimeSec],
  );
  const activeWordIdx = useMemo(
    () => findActivePlaybackIndex(result.words, currentTimeSec, 0.05),
    [result.words, currentTimeSec],
  );

  const scrollRowInsideContainer = (
    el: HTMLElement | null | undefined,
    behavior: ScrollBehavior = 'smooth',
    anchorRatio = 0.32,
    force = false,
  ) => {
    const container = scrollContainerRef.current;
    if (!container || !el) return;
    const itemTop =
      el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const itemHeight = el.getBoundingClientRect().height;
    if (force) {
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      const target = Math.max(
        0,
        Math.min(maxScroll, Math.round(itemTop - container.clientHeight * anchorRatio)),
      );
      container.scrollTo({top: target, behavior});
      return;
    }
    const nextTop = computeFollowScrollTop(
      itemTop,
      itemHeight,
      container.clientHeight,
      container.scrollTop,
      container.scrollHeight,
      anchorRatio,
    );
    if (nextTop !== null) {
      container.scrollTo({top: nextTop, behavior});
    }
  };

  useEffect(() => {
    if (result.mode !== 'transcribe' || !autoFollow || isEditing || searchQuery.trim()) return;
    const activeIdx = transcriptView === 'words' ? activeWordIdx : activeLineIdx;
    if (activeIdx < 0) return;
    const followKey = `${transcriptView}:${activeIdx}`;
    if (lastAutoFollowedRef.current === followKey) return;
    lastAutoFollowedRef.current = followKey;
    const targetEl =
      transcriptView === 'words'
        ? wordRefs.current.get(activeIdx)
        : lineRefs.current.get(activeIdx);
    scrollRowInsideContainer(targetEl, 'smooth', 0.32, false);
  }, [result.mode, transcriptView, activeLineIdx, activeWordIdx, autoFollow, isEditing, searchQuery]);

  useEffect(() => {
    setMatchCursor(0);
  }, [searchQuery]);

  const handleToggleAutoFollow = () => {
    setAutoFollow((prev) => {
      const next = !prev;
      if (next) {
        lastAutoFollowedRef.current = '';
        const activeIdx = transcriptView === 'words' ? activeWordIdx : activeLineIdx;
        if (activeIdx >= 0) {
          const targetEl =
            transcriptView === 'words'
              ? wordRefs.current.get(activeIdx)
              : lineRefs.current.get(activeIdx);
          scrollRowInsideContainer(targetEl, 'smooth', 0.32, true);
        }
      }
      return next;
    });
  };

  const pauseAutoFollowOnManualScroll = () => {
    if (autoFollow) {
      setAutoFollow(false);
    }
  };

  const handleSeekAndFollow = (sec: number) => {
    setAutoFollow(true);
    lastAutoFollowedRef.current = '';
    onSeek(sec);
  };

  const jumpToMatch = (delta: number) => {
    if (!matchingLineIndices.length) return;
    const nextCursor =
      (matchCursor + delta + matchingLineIndices.length) % matchingLineIndices.length;
    setMatchCursor(nextCursor);
    const lineIdx = matchingLineIndices[nextCursor];
    const line = lines[lineIdx];
    if (line) {
      setAutoFollow(false);
      onSeek(line.start);
      scrollRowInsideContainer(lineRefs.current.get(lineIdx), 'smooth', 0.35, true);
    }
  };

  const triggerExport = (fmt: TranscriptFormat) => {
    const meta = TRANSCRIPT_FORMAT_META.find((m) => m.id === fmt);
    onDownloadText(
      `${result.fileName}.${fmt}`,
      exportTranscript(result, fmt, subtitleWrap),
      meta?.mime,
    );
    setMoreOpen(false);
  };

  const handleCopyTranscript = async () => {
    if (!result.words.length) return;
    const text = exportTranscript(result, 'txt', subtitleWrap);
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
    if (!onUpdateWords || !searchQuery) return;
    const {words: nextWords, count} = replaceAllInWords(result.words, searchQuery, replaceQuery, {
      matchCase,
    });
    if (count > 0) {
      onUpdateWords(nextWords);
      setReplaceNotice(`Replaced ${count}`);
    } else {
      setReplaceNotice('No matches');
    }
    window.setTimeout(() => setReplaceNotice(''), 2500);
  };

  const handleSpeakerNameChange = (speaker: number, value: string) => {
    if (!onUpdateSpeakerNames) return;
    onUpdateSpeakerNames({
      ...(result.speakerNames ?? {}),
      [speaker]: value,
    });
  };

  const seekToRow = useStableCallback(handleSeekAndFollow);
  const registerWordRef = useCallback((idx: number, el: HTMLButtonElement | null) => {
    wordRefs.current.set(idx, el);
  }, []);
  const registerLineRef = useCallback((idx: number, el: HTMLDivElement | null) => {
    lineRefs.current.set(idx, el);
  }, []);
  const commitLine = useStableCallback((line: TranscriptLine, nextText: string) => {
    if (nextText !== line.text) onUpdateWords?.(replaceLineWords(result.words, line, nextText));
  });

  return (
    <section aria-labelledby="result-heading" className="space-y-4 swiss-reveal">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 id="result-heading" className="text-base font-semibold tracking-[-0.015em] text-[var(--ink)]">
              {RESULT_HEADINGS[result.mode]}
            </h2>
            {result.language && result.mode !== 'ear' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] text-[11px] font-mono-nums font-medium tracking-wide">
                <Globe className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                {detectedLangCode}
                {detectedLangName && detectedLangName.toUpperCase() !== detectedLangCode
                  ? ` · ${detectedLangName}`
                  : ''}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-muted)] font-mono-nums mt-1">
            <span className="truncate max-w-[260px] text-[var(--ink-secondary)]">
              {result.fileName}
            </span>
            <span aria-hidden="true">·</span>
            <span>{result.engineUsed ?? result.mode}</span>
            {result.backendUsed && (
              <>
                <span aria-hidden="true">·</span>
                <span>{result.backendUsed === 'webgpu' ? 'WebGPU' : 'CPU WASM'}</span>
              </>
            )}
            {result.timestampGranularity && result.mode === 'transcribe' && (
              <>
                <span aria-hidden="true">·</span>
                <span>{hasPreciseTiming ? 'Words' : 'Phrases'}</span>
              </>
            )}
            {result.durationSec > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatClockShort(result.durationSec)}</span>
              </>
            )}
            {typeof result.processingMs === 'number' && result.processingMs > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--ink-secondary)]">
                  {(result.processingMs / 1000).toFixed(1)}s
                  {result.durationSec > 0
                    ? ` (${(result.durationSec / (result.processingMs / 1000)).toFixed(1)}× RT)`
                    : ''}
                </span>
              </>
            )}
          </div>
        </div>

        {result.outputWavBlob && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onDownloadBlob(`${result.fileName}.processed.wav`, result.outputWavBlob!)}
              className="swiss-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[var(--accent-ink)] bg-[var(--accent-btn)] hover:bg-[var(--accent-btn-hover)] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
              Download WAV
            </button>
          </div>
        )}
      </div>

      {result.mode === 'ear' && (() => {
        const topPct =
          result.candidates && result.candidates.length > 0
            ? Math.round(result.candidates[0].probability * 100)
            : result.languageReliable
              ? 90
              : null;
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 border border-[var(--accent-border)] bg-[var(--accent-soft)] rounded-lg px-4 py-4">
              <div className="flex items-center gap-3.5">
                <div className="min-w-[54px] h-12 px-2.5 rounded-md bg-[var(--accent-btn)] text-[var(--accent-ink)] flex items-center justify-center font-mono-nums text-base font-semibold tracking-wider">
                  {detectedLangCode ?? '??'}
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-medium text-[var(--ink-secondary)]">
                    Detected language
                  </div>
                  <div className="text-lg font-semibold text-[var(--ink)] leading-tight">
                    {detectedLangName ?? 'Unknown'}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono-nums text-xl font-semibold text-[var(--ink)]">
                  {topPct !== null ? `${topPct}%` : '—'}
                </div>
                <div
                  className={`text-xs font-medium ${
                    result.languageReliable ? 'text-[var(--accent)]' : 'text-[var(--warn)]'
                  }`}
                >
                  {result.languageReliable ? 'High confidence' : 'Low confidence'}
                </div>
              </div>
            </div>

            {result.candidates && result.candidates.length > 0 && (
              <div className="border-t border-[var(--border)] divide-y divide-[var(--border)]">
                {result.candidates.map((c) => {
                  const pct = Math.round(c.probability * 100);
                  const cCode = (normalizeWhisperLanguage(c.language) ?? c.language).toUpperCase();
                  const cName = getLanguageDisplayName(c.language);
                  return (
                    <div
                      key={c.language}
                      className="grid grid-cols-[1fr_110px_42px] items-center gap-3 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono-nums font-semibold text-[var(--ink)] px-1.5 py-0.5 rounded bg-[var(--surface-hover)] shrink-0">
                          {cCode}
                        </span>
                        <span className="text-[var(--ink)] truncate">{cName}</span>
                      </div>
                      <div className="h-1.5 bg-[var(--surface-hover)] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[var(--accent)]"
                          style={{width: `${Math.max(2, pct)}%`}}
                        />
                      </div>
                      <span className="text-right font-mono-nums text-[var(--ink-secondary)]">
                        {pct}%
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {result.mode === 'clear' && (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--ink-secondary)]">
          48 kHz WAV ready
          {typeof result.measuredLUFS === 'number' && (
            <span className="text-[var(--ink)] font-mono-nums">
              {' '}
              · {result.measuredLUFS.toFixed(1)} LUFS
            </span>
          )}
        </div>
      )}

      {result.mode === 'uhm' && (() => {
        const total = result.fillers.length;
        const keptCount = result.fillers.filter((_, idx) => excludedFillerSet.has(idx)).length;
        const cutCount = total - keptCount;
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[var(--ink-secondary)] font-mono-nums">
                {total === 0
                  ? 'No acoustic fillers detected.'
                  : `${total} filler(s) · ${cutCount} cut · ${keptCount} kept`}
              </p>
              {total > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {onUndo && onRedo && (
                    <div className="inline-flex items-center gap-0.5 mr-1">
                      <button
                        type="button"
                        disabled={!canUndo}
                        onClick={onUndo}
                        aria-label="Undo filler change"
                        title="Undo (Ctrl/⌘+Z)"
                        className="p-1.5 text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors disabled:opacity-35"
                      >
                        <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={!canRedo}
                        onClick={onRedo}
                        aria-label="Redo filler change"
                        title="Redo (Ctrl/⌘+Shift+Z)"
                        className="p-1.5 text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors disabled:opacity-35"
                      >
                        <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {onSetAllFillers && (
                    <>
                      <button
                        type="button"
                        disabled={keptCount === total}
                        onClick={() => onSetAllFillers('restore')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors disabled:opacity-40 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        Restore all
                      </button>
                      <button
                        type="button"
                        disabled={cutCount === total}
                        onClick={() => onSetAllFillers('cut')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors disabled:opacity-40 whitespace-nowrap"
                      >
                        <Scissors className="w-3 h-3" aria-hidden="true" />
                        Cut all
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
              {total > 0 &&
                result.fillers.map((f, idx) => {
                  const isKept = excludedFillerSet.has(idx);
                  return (
                    <div
                      key={`${f.start}-${idx}`}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 text-sm rounded transition-colors ${
                        isKept
                          ? 'bg-[var(--surface-muted)] text-[var(--ink-muted)]'
                          : 'hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSeek(f.start)}
                        className="min-w-0 flex-1 flex items-center justify-between gap-3 text-left"
                      >
                        <span
                          className={`font-mono-nums text-xs whitespace-nowrap ${
                            isKept ? 'line-through text-[var(--ink-muted)]' : 'text-[var(--warn)]'
                          }`}
                        >
                          {formatClockShort(f.start)} – {formatClockShort(f.end)}
                        </span>
                        <span
                          className={`truncate ${
                            isKept ? 'line-through text-[var(--ink-muted)]' : 'text-[var(--ink)]'
                          }`}
                        >
                          {f.type ?? 'filler'}
                        </span>
                        <span className="font-mono-nums text-xs text-[var(--ink-muted)] shrink-0">
                          {Math.round(f.confidence * 100)}%
                        </span>
                      </button>

                      {onToggleFiller && (
                        <button
                          type="button"
                          aria-pressed={!isKept}
                          aria-label={
                            isKept
                              ? `Cut filler at ${formatClockShort(f.start)}`
                              : `Restore filler at ${formatClockShort(f.start)}`
                          }
                          onClick={() => onToggleFiller(idx)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                            isKept
                              ? 'bg-[var(--surface)] text-[var(--ink)] border-[var(--border-strong)] hover:bg-[var(--surface-hover)]'
                              : 'bg-[var(--ink)] text-[var(--surface)] border-[var(--ink)] hover:opacity-90'
                          }`}
                        >
                          {isKept ? (
                            <>
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              Kept
                            </>
                          ) : (
                            <>
                              <Scissors className="w-3 h-3" aria-hidden="true" />
                              Cut
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        );
      })()}

      {result.mode === 'who' && (
        <div className="space-y-3">
          {whoSpeakers.length > 0 && onUpdateSpeakerNames && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[var(--ink-muted)]">
                  Rename speakers for exports.
                </p>
                <button
                  type="button"
                  aria-expanded={showSpeakers}
                  onClick={() => setShowSpeakers((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                    showSpeakers
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                      : 'bg-[var(--surface-muted)] text-[var(--ink)] border-[var(--border-strong)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" aria-hidden="true" />
                  Speakers ({whoSpeakers.length})
                </button>
              </div>
              {showSpeakers && (
                <div className="swiss-reveal bg-[var(--surface-muted)] border border-[var(--border)] rounded-md px-3.5 py-2.5 flex flex-wrap items-center gap-3">
                  {whoSpeakers.map((spk) => (
                    <label
                      key={spk}
                      className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-secondary)]"
                    >
                      <span className="font-mono-nums whitespace-nowrap">Speaker {spk}</span>
                      <input
                        type="text"
                        aria-label={`Rename Speaker ${spk}`}
                        placeholder={`Speaker ${spk}`}
                        value={result.speakerNames?.[spk] ?? ''}
                        onChange={(e) => handleSpeakerNameChange(spk, e.target.value)}
                        className="w-32 px-2 py-1 text-xs bg-[var(--surface)] border border-[var(--border-strong)] rounded text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
            {result.turns.length === 0 ? (
              <p className="py-4 text-sm text-[var(--ink-muted)]">No distinct speaker turns detected.</p>
            ) : (
              result.turns.map((t, idx) => (
                <button
                  key={`${t.speaker}-${t.start}-${idx}`}
                  type="button"
                  onClick={() => onSeek(t.start)}
                  className="w-full text-left flex items-center justify-between px-2.5 py-2.5 hover:bg-[var(--surface-hover)] transition-colors text-sm rounded"
                >
                  <span className="font-mono-nums text-xs text-[var(--accent)]">
                    {formatClockShort(t.start)} – {formatClockShort(t.end)}
                  </span>
                  <span className="font-medium text-[var(--ink)]">
                    {formatSpeakerLabel(t.speaker, result.speakerNames)}
                  </span>
                  <span className="font-mono-nums text-xs text-[var(--ink-muted)]">
                    {(t.end - t.start).toFixed(1)}s
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {result.mode === 'transcribe' && (
        <div
          data-testid="transcript-window"
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] overflow-hidden flex flex-col max-h-[560px] lg:h-[calc(100vh-228px)] lg:min-h-[440px] lg:max-h-[700px]"
        >
          {result.words.length > 0 && (
            <div className="shrink-0 z-10 px-3 py-2.5 bg-[var(--surface)] border-b border-[var(--border)] space-y-2">
              <div className="flex flex-wrap items-center gap-1">
                <div
                  role="group"
                  aria-label="Transcript timestamp view"
                  className="inline-flex rounded-md border border-[var(--border-strong)] bg-[var(--surface-muted)] p-0.5 mr-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={transcriptView === 'phrases'}
                    onClick={() => setTranscriptView('phrases')}
                    className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
                      transcriptView === 'phrases'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Phrases
                  </button>
                  <button
                    type="button"
                    aria-pressed={transcriptView === 'words'}
                    onClick={() => {
                      setIsEditing(false);
                      setTranscriptView('words');
                    }}
                    className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
                      transcriptView === 'words'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Words
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyTranscript}
                  aria-label={copied ? 'Copied transcript' : 'Copy transcript to clipboard'}
                  className="swiss-btn inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-[var(--accent)]" strokeWidth={1.6} aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.6} aria-hidden="true" />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </button>

                {(PRIMARY_FORMATS.includes(exportFormat)
                  ? PRIMARY_FORMATS
                  : [exportFormat, ...PRIMARY_FORMATS]
                ).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => triggerExport(fmt)}
                    className={`swiss-btn inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      fmt === exportFormat
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-strong)] bg-[var(--surface-muted)]'
                    }`}
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.6} aria-hidden="true" />
                    .{fmt.toUpperCase()}
                  </button>
                ))}

                <div>
                  <button
                    ref={moreButtonRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    onClick={() => (moreOpen ? setMoreOpen(false) : openMoreMenu())}
                    className="swiss-btn inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    More
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.6} aria-hidden="true" />
                  </button>

                  {moreOpen && createPortal(
                    <div
                      className="fixed inset-0 z-50 bg-black/45 sm:bg-transparent"
                      onClick={(e) => {
                        if (e.target === e.currentTarget) setMoreOpen(false);
                      }}
                    >
                    <div
                      role="menu"
                      aria-label="Additional export formats and subtitle wrapping"
                      style={menuStyle}
                      className="swiss-reveal fixed inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto rounded-t-xl pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:inset-auto sm:w-64 sm:rounded-md sm:py-1 bg-[var(--surface)] border border-[var(--border-strong)] shadow-lg text-[var(--ink)]"
                    >
                      {EXTRA_FORMATS.filter((fmt) => fmt !== exportFormat).map((fmt) => {
                        const meta = TRANSCRIPT_FORMAT_META.find((m) => m.id === fmt)!;
                        return (
                          <button
                            key={fmt}
                            type="button"
                            role="menuitem"
                            onClick={() => triggerExport(fmt)}
                            className="w-full text-left px-4 py-3 sm:px-3 sm:py-2 hover:bg-[var(--surface-hover)] transition-colors flex items-baseline justify-between gap-2"
                          >
                            <span className="text-xs font-medium text-[var(--ink)]">{meta.label}</span>
                            <span className="text-xs text-[var(--ink-muted)] truncate">
                              {meta.description}
                            </span>
                          </button>
                        );
                      })}

                      {onChangeSubtitleWrap && (
                        <div className="mt-1 pt-2 px-4 sm:px-3 pb-2 border-t border-[var(--border)] space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                            Subtitle Wrapping
                          </div>
                          <SubtitleWrapFields value={subtitleWrap} onChange={onChangeSubtitleWrap} />
                        </div>
                      )}
                    </div>
                    </div>,
                    document.body,
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[180px] max-w-xs">
                  <Search
                    className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Search transcript"
                    placeholder="Search transcript..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && matchingLineIndices.length > 0) {
                        e.preventDefault();
                        jumpToMatch(e.shiftKey ? -1 : 1);
                      }
                    }}
                    className="w-full pl-8 pr-7 py-1.5 text-xs bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded-md text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setSearchQuery('')}
                      className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink)] absolute right-1 top-1/2 -translate-y-1/2"
                    >
                      <X className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {searchQuery.trim() && (
                    <div className="inline-flex items-center gap-1 text-xs font-mono-nums text-[var(--ink-secondary)] mr-1">
                      <span>
                        {matchingLineIndices.length > 0
                          ? `${(matchCursor % matchingLineIndices.length) + 1}/${matchingLineIndices.length}`
                          : '0/0'}
                      </span>
                      <button
                        type="button"
                        aria-label="Previous match"
                        disabled={matchingLineIndices.length === 0}
                        onClick={() => jumpToMatch(-1)}
                        className="p-1 rounded hover:bg-[var(--surface-hover)] disabled:opacity-30"
                      >
                        <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next match"
                        disabled={matchingLineIndices.length === 0}
                        onClick={() => jumpToMatch(1)}
                        className="p-1 rounded hover:bg-[var(--surface-hover)] disabled:opacity-30"
                      >
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {speakers.length > 0 && onUpdateSpeakerNames && (
                    <button
                      type="button"
                      aria-expanded={showSpeakers}
                      onClick={() => setShowSpeakers((v) => !v)}
                      className={`swiss-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showSpeakers
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                          : 'bg-[var(--surface-muted)] text-[var(--ink)] border-[var(--border-strong)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                      Speakers ({speakers.length})
                    </button>
                  )}

                  {onUndo && onRedo && (
                    <div className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={!canUndo}
                        onClick={onUndo}
                        aria-label="Undo transcript edit"
                        title="Undo (Ctrl/⌘+Z)"
                        className="swiss-btn p-1.5 text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors disabled:opacity-35"
                      >
                        <Undo2 className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={!canRedo}
                        onClick={onRedo}
                        aria-label="Redo transcript edit"
                        title="Redo (Ctrl/⌘+Shift+Z)"
                        className="swiss-btn p-1.5 text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors disabled:opacity-35"
                      >
                        <Redo2 className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {onUpdateWords && (
                    <button
                      type="button"
                      aria-pressed={showReplace}
                      onClick={() => setShowReplace((v) => !v)}
                      className={`swiss-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showReplace
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                          : 'bg-[var(--surface-muted)] text-[var(--ink)] border-[var(--border-strong)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <Replace className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                      Replace
                    </button>
                  )}

                  {onUpdateWords && (
                    <button
                      type="button"
                      aria-pressed={isEditing}
                      onClick={() => {
                        setTranscriptView('phrases');
                        setIsEditing((v) => !v);
                      }}
                      className={`swiss-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        isEditing
                          ? 'bg-[var(--accent-btn)] text-[var(--accent-ink)] border-[var(--accent-btn)]'
                          : 'bg-[var(--surface-muted)] text-[var(--ink)] border-[var(--border-strong)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <Pencil className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                      {isEditing ? 'Done editing' : 'Edit text'}
                    </button>
                  )}

                  <button
                    type="button"
                    aria-pressed={autoFollow}
                    aria-label={autoFollow ? 'Auto-follow playback is on' : 'Resume auto-follow playback'}
                    title={autoFollow ? 'Subtitles follow playback (click to pause)' : 'Click to follow active subtitle during playback'}
                    onClick={handleToggleAutoFollow}
                    className={`swiss-btn inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                      autoFollow
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                        : 'bg-[var(--surface-muted)] text-[var(--ink-secondary)] border-[var(--border-strong)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <LocateFixed className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                    Follow
                  </button>
                </div>
              </div>

              {showReplace && onUpdateWords && (
                <div className="swiss-reveal bg-[var(--surface-muted)] border border-[var(--border)] rounded-md px-3 py-2 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="Replace with"
                    placeholder="Replace with..."
                    value={replaceQuery}
                    onChange={(e) => setReplaceQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && searchQuery) {
                        e.preventDefault();
                        handleReplaceAll();
                      }
                    }}
                    className="flex-1 min-w-[140px] max-w-xs px-2.5 py-1 text-xs bg-[var(--surface)] border border-[var(--border-strong)] rounded text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    aria-pressed={matchCase}
                    aria-label="Match case"
                    title="Match case"
                    onClick={() => setMatchCase((v) => !v)}
                    className={`swiss-btn px-2 py-1 text-xs font-mono-nums font-semibold rounded border transition-colors ${
                      matchCase
                        ? 'bg-[var(--accent-btn)] text-[var(--accent-ink)] border-[var(--accent-btn)]'
                        : 'bg-[var(--surface)] text-[var(--ink-secondary)] border-[var(--border-strong)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    Aa
                  </button>
                  <button
                    type="button"
                    disabled={!searchQuery}
                    onClick={handleReplaceAll}
                    className="swiss-btn px-2.5 py-1 text-xs font-medium text-[var(--accent-ink)] bg-[var(--accent-btn)] hover:bg-[var(--accent-btn-hover)] disabled:opacity-40 rounded transition-colors whitespace-nowrap"
                  >
                    Replace all
                  </button>
                  {replaceNotice && (
                    <span role="status" className="text-xs font-mono-nums text-[var(--accent)]">
                      {replaceNotice}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <div
            ref={scrollContainerRef}
            data-testid="transcript-scroll-area"
            onWheel={pauseAutoFollowOnManualScroll}
            onTouchMove={pauseAutoFollowOnManualScroll}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 py-1.5"
          >
            {showSpeakers && speakers.length > 0 && onUpdateSpeakerNames && (
              <div className="swiss-reveal mb-2 mx-1 bg-[var(--surface-muted)] border border-[var(--border)] rounded-md px-3.5 py-2.5 flex flex-wrap items-center gap-3">
                {speakers.map((spk) => (
                  <label
                    key={spk}
                    className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-secondary)]"
                  >
                    <span className="font-mono-nums whitespace-nowrap">Speaker {spk}</span>
                    <input
                      type="text"
                      aria-label={`Rename Speaker ${spk}`}
                      placeholder={`Speaker ${spk}`}
                      value={result.speakerNames?.[spk] ?? ''}
                      onChange={(e) => handleSpeakerNameChange(spk, e.target.value)}
                      className="w-32 px-2 py-1 text-xs bg-[var(--surface)] border border-[var(--border-strong)] rounded text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                ))}
              </div>
            )}

            {result.words.length === 0 ? (
              <p className="py-10 text-center text-sm text-[var(--ink-muted)]">No speech segments detected.</p>
            ) : transcriptView === 'words' ? (
              <div className="divide-y divide-[var(--border)]">
                {result.words.map((w, idx) => (
                  <WordRow
                    key={`${w.start}-${idx}`}
                    word={w}
                    index={idx}
                    isActive={idx === activeWordIdx}
                    registerRef={registerWordRef}
                    onSeek={seekToRow}
                  />
                ))}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {lines.map((line, idx) => (
                  <PhraseRow
                    key={`${line.start}-${idx}`}
                    line={line}
                    index={idx}
                    activeTimeSec={idx === activeLineIdx ? currentTimeSec : -1}
                    isCurrentMatch={activeMatchLineIdx === idx}
                    isSearchHit={matchingLineSet.has(idx)}
                    speakerText={
                      line.speaker !== undefined
                        ? formatSpeakerLabel(line.speaker, result.speakerNames)
                        : null
                    }
                    searchQuery={searchQuery}
                    preciseTiming={hasPreciseTiming}
                    isEditing={isEditing && Boolean(onUpdateWords)}
                    registerRef={registerLineRef}
                    onSeek={seekToRow}
                    onCommit={commitLine}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {onContinueIn && canContinueAudio && (() => {
        const nextModes: AppMode[] = (['clear', 'uhm', 'who', 'ear', 'transcribe'] as AppMode[]).filter(
          (m) => m !== result.mode,
        );
        const detectedCode = result.mode === 'ear' ? normalizeWhisperLanguage(result.language) : undefined;
        let heading = 'Next step';
        if (result.mode === 'clear' && result.outputWavBlob) {
          heading = 'Send cleaned audio to';
        } else if (result.mode === 'uhm' && result.outputWavBlob) {
          heading = 'Send trimmed audio to';
        } else if (result.mode === 'who' && result.turns.length > 0) {
          heading = 'Send speaker turns to';
        } else if (result.mode === 'ear' && detectedCode) {
          heading = `Send ${detectedCode.toUpperCase()} to`;
        }

        return (
          <div className="border-t border-[var(--border)] pt-4 space-y-2.5">
            <p className="text-xs font-medium text-[var(--ink-secondary)] flex items-center gap-1.5">
              <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
              {heading}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {nextModes.map((nextMode) => {
                const isTranscribeWithLang = nextMode === 'transcribe' && Boolean(detectedCode);
                const isTranscribeWithSpeakers =
                  nextMode === 'transcribe' && result.mode === 'who' && result.turns.length > 0;
                return (
                  <button
                    key={nextMode}
                    type="button"
                    onClick={() =>
                      onContinueIn(nextMode, {
                        useLanguage: isTranscribeWithLang ? detectedCode : undefined,
                        useSpeakerTurns: isTranscribeWithSpeakers,
                      })
                    }
                    className="model-mark-btn inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors whitespace-nowrap"
                  >
                    <ModelIcon mode={nextMode} className="w-5 h-3.5 text-[var(--ink)]" />
                    <span>
                      {MODE_LABELS[nextMode]}
                      {isTranscribeWithLang ? ` (${detectedCode!.toUpperCase()})` : ''}
                      {isTranscribeWithSpeakers ? ' (+speakers)' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}
    </section>
  );
};
