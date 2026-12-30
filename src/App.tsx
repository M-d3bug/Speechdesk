import {X} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {HistoryScreen} from './components/HistoryScreen';
import {HomeScreen} from './components/HomeScreen';
import {InstallSheet} from './components/InstallSheet';
import {OfflineIndicator} from './components/OfflineIndicator';
import {ListenRows, Player} from './components/Player';
import {describeOutcome, itemName} from './components/QueueText';
import {SettingsScreen, type SettingsSection} from './components/SettingsScreen';
import {SetupScreen} from './components/SetupScreen';
import {ResultTabs} from './components/ResultTabs';
import {ModelSheet, ToolsSheet} from './components/sheets';
import {Sidebar} from './components/Sidebar';
import {ToolResultScreen} from './components/ToolResultScreen';
import {SummaryScreen, SummarySheet} from './components/Summary';
import {TranscriptScreen} from './components/TranscriptScreen';
import {TranslateSheet} from './components/TranslateSheet';
import {GoHome} from './components/ui';
import {VideoCaptionPreview} from './components/VideoCaptionPreview';
import {BatchDoneScreen, WorkingScreen} from './components/WorkScreens';
import {useDurations} from './hooks/useDurations';
import {useMediaRunner, type RunRequest} from './hooks/useMediaRunner';
import {usePWAInstall} from './hooks/usePWAInstall';
import {decodeMediaToMono} from './services/audioDecoder';
import {
  clearAllCaches,
  clearHistory,
  getStorageUsageMB,
  loadHistory,
  removeRecording,
  saveResultToHistory,
} from './services/cache';
import {detectDeviceProfile, isMobileDevice} from './services/device';
import {
  type BrowserNotificationPermission,
  getNotificationPermission,
  requestNotificationPermission,
  showDesktopNotification,
} from './services/notifications';
import {startKeepAlive} from './services/keepAlive';
import {disposeWarmWorkers} from './services/pipeline';
import {forgetSummarySetup, summarize} from './services/summarizer';
import {loadModelSizes, translateWords} from './services/translator';
import type {
  AppMode,
  BatchQueueItem,
  DeviceProfile,
  EngineChoice,
  PipelineResult,
  SubtitleWrapOptions,
  TimestampGranularity,
  TranscriptFormat,
  WhisperSize,
  WordSpan,
} from './types';
import {
  cutFillersFromPCM,
  encodeWavBlob,
  TRANSCRIPT_FORMAT_META,
  exportTranscript,
  generateSampleSpeechWav,
  getActiveFillers,
  groupWordsIntoLines,
} from './utils/audioMath';
import {
  appendFilesToQueue,
  buildBatchZipEntries,
  buildCombinedTranscript,
  chainQueueToNextStep,
  createQueueItem,
  exportName,
  moveQueueItem,
  removeQueueItem,
  resetQueueToOriginals,
  setQueueItemLanguage,
} from './utils/batchQueue';
import {
  type CompletionNotificationInput,
  buildCompletionNotification,
} from './utils/notifications';
import {plural} from './utils/format';
import {defaultEngineFor} from './utils/modelGuide';
import {toCleanTime, toOriginalTime} from './utils/cutTime';
import {setPlaybackTime} from './utils/playbackClock';
import {isMadeFrom, isTranscript, mainResults, recordingOf, resultTabs} from './utils/recordings';
import {buildFileCacheKey, normalizeWhisperLanguage} from './utils/routing';
import {
  type AppSettings,
  limitProfile,
  loadSettings,
  saveSettings,
} from './utils/settings';
import {takeSharedFiles, type ShareOutcome} from './utils/sharedFiles';
import {resolveShortcutAction} from './utils/shortcuts';
import {ON_DEVICE, type SummarySetup, summaryToText} from './utils/summary';
import {
  type HistoryStack,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
} from './utils/transcriptEdit';
import {guessLanguage, languageName, toTranslationLanguage} from './utils/translation';
import {buildTranscribeSteps} from './utils/workflows';
import {buildStoreZipBlob} from './utils/zipExport';

const THEME_KEY = 'lms_theme_v1';
const WRAP_KEY = 'lms_subtitle_wrap_v1';
const NOTIFY_KEY = 'speechdesk_notify_v1';
const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|m4v|avi)$/i;

const DEFAULT_WRAP: SubtitleWrapOptions = {maxCharsPerLine: 42, maxLines: 2};

/** 'work' covers setting up, running and finishing the current recordings. */
type Screen = 'home' | 'work' | 'result' | 'history' | 'settings';

const fileKey = (file: File) => buildFileCacheKey(file.name, file.size, file.lastModified);

function isVideoFile(file: File | null | undefined): boolean {
  if (!file) return false;
  return file.type.startsWith('video/') || VIDEO_EXT_RE.test(file.name);
}

interface TextJob {
  recordingId: string;
  /** What is being made, such as "French". */
  label: string;
  text: string;
  error?: string;
}

/** Read before the address is cleaned up. */
const sharedOutcome = new URLSearchParams(location.search).get('shared') as ShareOutcome | null;

export default function App() {
  const [profile, setProfile] = useState<DeviceProfile>({
    lowMemory: true,
    hasWebGPU: false,
    hasWebGPUFp16: false,
    ramGB: 4,
    threads: 1,
    crossOriginIsolated: false,
    gpuShare: 1,
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'light';
  });
  const [subtitleWrap, setSubtitleWrap] = useState<SubtitleWrapOptions>(() => {
    try {
      const raw = localStorage.getItem(WRAP_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SubtitleWrapOptions>;
        const maxCharsPerLine = Number(parsed.maxCharsPerLine);
        const maxLines = Number(parsed.maxLines);
        if (maxCharsPerLine >= 16 && maxLines >= 1) {
          return {maxCharsPerLine, maxLines};
        }
      }
    } catch {
      // Ignore parse/storage errors
    }
    return DEFAULT_WRAP;
  });

  const [screen, setScreen] = useState<Screen>('home');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>();
  const [sheet, setSheet] = useState<'model' | 'tools' | 'install' | null>(null);
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [storageMB, setStorageMB] = useState(0);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(NOTIFY_KEY);
      if (saved === '0') return false;
      return true;
    } catch {
      return true;
    }
  });
  const [notifyPermission, setNotifyPermission] = useState<BrowserNotificationPermission>(() =>
    getNotificationPermission(),
  );

  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  /** The strip was closed. The recordings stay until new ones are added. */
  const [stripClosed, setStripClosed] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);

  // Options for the next transcripts. They start from the saved settings.
  const [engine, setEngine] = useState<EngineChoice>('voz');
  const [whisperSize, setWhisperSize] = useState<WhisperSize>(settings.whisperSize);
  const [whisperLanguage, setWhisperLanguage] = useState<string>(settings.whisperLanguage);
  const [timestampGranularity, setTimestampGranularity] =
    useState<TimestampGranularity>(settings.timestampGranularity);
  const [extras, setExtras] = useState<AppMode[]>([]);
  const [runRequest, setRunRequest] = useState<RunRequest | null>(null);
  const [lastSteps, setLastSteps] = useState<AppMode[]>(['transcribe']);

  // Result & media preview state
  const [result, setResult] = useState<PipelineResult | null>(null);
  const [history, setHistory] = useState<PipelineResult[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [originalAudioUrl, setOriginalAudioUrl] = useState<string | null>(null);
  const [abTrack, setAbTrack] = useState<'original' | 'processed'>('processed');
  const [showVideo, setShowVideo] = useState(true);
  /** Asking which languages, for this transcript. */
  const [translateAsk, setTranslateAsk] = useState<{
    transcript: PipelineResult;
    from: string;
    to: string;
    sizes: Record<string, number>;
  } | null>(null);
  /** The transcript to summarize, while asking how. */
  const [summarizeAsk, setSummarizeAsk] = useState<PipelineResult | null>(null);
  /** A translation or summary being made, or why it failed. */
  const [textJob, setTextJob] = useState<TextJob | null>(null);
  const isTextJob = textJob !== null && textJob.error === undefined;
  const [audioDurationSec, setAudioDurationSec] = useState(0);

  // Per-result undo/redo stacks (words for transcribe, excluded filler indices for uhm)
  const [wordHistory, setWordHistory] = useState<{
    resultId: string | null;
    stack: HistoryStack<WordSpan[]>;
  }>({resultId: null, stack: createHistory<WordSpan[]>([])});
  const [fillerHistory, setFillerHistory] = useState<{
    resultId: string | null;
    stack: HistoryStack<number[]>;
  }>({resultId: null, stack: createHistory<number[]>([])});

  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const prevAudioUrlRef = useRef<string | null>(null);
  const prevOriginalUrlRef = useRef<string | null>(null);
  const previewSourcesRef = useRef<Array<Blob | null>>([null, null]);
  const pendingAbRestoreRef = useRef<{time: number; play: boolean} | null>(null);
  const uhmPcmCacheRef = useRef<Map<string, Float32Array>>(new Map());
  const screenRef = useRef<Screen>('home');
  // The screens Back leads to, with home at the bottom
  const trailRef = useRef<{screens: Screen[]; index: number}>({screens: ['home'], index: 0});
  const afterLeavingRef = useRef<(() => void) | null>(null);
  const openWhenDoneRef = useRef<string | null>(null);
  const uhmEditRef = useRef(0);
  const resultRef = useRef<PipelineResult | null>(null);
  const textJobAbortRef = useRef<AbortController | null>(null);
  /** Results that have been on screen, so the strip no longer announces them. */
  const seenRef = useRef(new Set<string>());
  // Every result made or opened so far, with the recording it was made from, so it can be shown and worked on again.
  const openedRef = useRef(new Map<string, {result: PipelineResult; source?: BatchQueueItem}>());
  resultRef.current = result;

  // Screens are browser history entries, so the phone's own Back button steps through them instead of closing the app.
  const showScreen = (next: Screen) => {
    screenRef.current = next;
    setScreen(next);
    mediaRef.current?.pause();
  };

  const navigate = (next: Screen, replace = next === screenRef.current, detail?: {resultId?: string; section?: SettingsSection}) => {
    if (next === screenRef.current && !detail) return;
    const trail = trailRef.current;
    if (!replace) trail.index += 1;
    trail.screens[trail.index] = next;
    const state = {screen: next, index: trail.index, ...detail};
    if (replace) window.history.replaceState(state, '');
    else window.history.pushState(state, '');
    setSettingsSection(detail?.section);
    showScreen(next);
  };

  /** Goes back this many screens at once, and then on to somewhere else. */
  const leave = (count: number, then: () => void) => {
    if (count <= 0) {
      then();
      return;
    }
    afterLeavingRef.current = then;
    window.history.go(-count);
  };

  /** Everything opened so far is left behind, so Back never leads to an earlier recording. */
  const leaveToHome = (then: () => void) => leave(trailRef.current.index, then);
  const goHome = () => leaveToHome(() => navigate('home', true));

  /** Back or Forward to a result: show that one, not whatever was opened last. */
  const restoreResult = (resultId: string) => {
    const opened = openedRef.current.get(resultId);
    const res = opened?.result ?? history.find((it) => it.id === resultId);
    if (!res) {
      setResult(null);
      return;
    }
    const source = opened?.source;
    presentResult(res, source);
    // The next tool goes on from here, unless this recording is being worked on right now
    if (source && !isRunning) {
      setQueue((prev) => prev.map((it) => (it.id === source.id ? {...source, status: 'done', result: res} : it)));
    }
  };
  const restoreResultRef = useRef(restoreResult);
  restoreResultRef.current = restoreResult;

  useEffect(() => {
    window.history.replaceState({screen: 'home', index: 0}, '', location.pathname);
    const onPopState = (e: PopStateEvent) => {
      setSheet(null);
      setTranslateAsk(null);
      setSummarizeAsk(null);
      const state = e.state as {
        screen?: Screen;
        index?: number;
        resultId?: string;
        section?: SettingsSection;
      } | null;
      trailRef.current.index = state?.index ?? 0;
      setSettingsSection(state?.section);
      const afterLeaving = afterLeavingRef.current;
      if (afterLeaving) {
        afterLeavingRef.current = null;
        showScreen(state?.screen ?? 'home');
        afterLeaving();
        return;
      }
      if (state?.resultId) restoreResultRef.current(state.resultId);
      showScreen(state?.screen ?? 'home');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleInstall = isInstalled
    ? undefined
    : () => {
        if (isInstallable) void install();
        else setSheet('install');
      };

  const goBack = () => window.history.back();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim());
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage quota/privacy mode failures
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(WRAP_KEY, JSON.stringify(subtitleWrap));
    } catch {
      // Ignore storage failures
    }
  }, [subtitleWrap]);

  useEffect(() => {
    try {
      localStorage.setItem(NOTIFY_KEY, notifyEnabled ? '1' : '0');
    } catch {
      // Ignore storage failures
    }
  }, [notifyEnabled]);

  useEffect(() => {
    const syncPermission = () => {
      setNotifyPermission(getNotificationPermission());
    };
    window.addEventListener('focus', syncPermission);
    document.addEventListener('visibilitychange', syncPermission);
    return () => {
      window.removeEventListener('focus', syncPermission);
      document.removeEventListener('visibilitychange', syncPermission);
    };
  }, []);

  const handleToggleNotifications = async () => {
    const currentPerm = getNotificationPermission();
    setNotifyPermission(currentPerm);
    if (currentPerm === 'unsupported' || currentPerm === 'denied') {
      setNotifyEnabled(false);
      return;
    }
    if (currentPerm === 'default') {
      const nextPerm = await requestNotificationPermission();
      setNotifyPermission(nextPerm);
      const granted = nextPerm === 'granted';
      setNotifyEnabled(granted);
      if (granted) {
        void showDesktopNotification({
          title: 'System notifications enabled',
          body: "You'll be notified when jobs finish.",
        });
      }
      return;
    }
    const next = !notifyEnabled;
    setNotifyEnabled(next);
    if (next) {
      void showDesktopNotification({
        title: 'System notifications enabled',
        body: "You'll be notified when jobs finish.",
      });
    }
  };

  const handleJobComplete = useCallback(
    (info: CompletionNotificationInput) => {
      const perm = getNotificationPermission();
      setNotifyPermission(perm);
      if (!notifyEnabled || perm !== 'granted') return;
      void showDesktopNotification(buildCompletionNotification(info));
    },
    [notifyEnabled],
  );

  const refreshStorageAndHistory = useCallback(async () => {
    const [mb, items] = await Promise.all([getStorageUsageMB(), loadHistory()]);
    setStorageMB(mb);
    setHistory(items);
  }, []);

  useEffect(() => {
    detectDeviceProfile().then((p) => {
      setProfile(p);
      const saved = loadSettings().engine;
      setEngine(saved === 'auto' ? defaultEngineFor(p) : saved);
    });
    refreshStorageAndHistory();
  }, [refreshStorageAndHistory]);

  const runProfile = useMemo(
    () => limitProfile(profile, settings.workSpeed),
    [profile, settings.workSpeed],
  );

  const handleChangeSettings = (patch: Partial<AppSettings>) => {
    const next = {...settings, ...patch};
    setSettings(next);
    saveSettings(next);
    // New defaults also apply to the options on screen
    if (patch.engine) setEngine(patch.engine === 'auto' ? defaultEngineFor(profile) : patch.engine);
    if (patch.whisperSize) setWhisperSize(patch.whisperSize);
    if (patch.whisperLanguage) setWhisperLanguage(patch.whisperLanguage);
    if (patch.timestampGranularity) setTimestampGranularity(patch.timestampGranularity);
  };

  useEffect(() => {
    return () => {
      uhmPcmCacheRef.current.clear();
      disposeWarmWorkers();
      if (prevAudioUrlRef.current) URL.revokeObjectURL(prevAudioUrlRef.current);
      if (prevOriginalUrlRef.current) URL.revokeObjectURL(prevOriginalUrlRef.current);
    };
  }, []);

  const updateAudioPreview = useCallback(
    (source?: Blob | File | null, originalSource?: Blob | File | null) => {
      // Same media as before: keep the player as it is instead of reloading and decoding the file again.
      const nextOriginal = originalSource && originalSource !== source ? originalSource : null;
      const [prevSource, prevOriginal] = previewSourcesRef.current;
      if (source && source === prevSource && nextOriginal === prevOriginal) return;
      previewSourcesRef.current = [source ?? null, nextOriginal];
      if (prevAudioUrlRef.current) {
        URL.revokeObjectURL(prevAudioUrlRef.current);
        prevAudioUrlRef.current = null;
      }
      if (prevOriginalUrlRef.current) {
        URL.revokeObjectURL(prevOriginalUrlRef.current);
        prevOriginalUrlRef.current = null;
      }
      if (!source) {
        setAudioUrl(null);
        setOriginalAudioUrl(null);
        setAbTrack('processed');
        setPlaybackTime(0);
        setAudioDurationSec(0);
        return;
      }
      const url = URL.createObjectURL(source);
      prevAudioUrlRef.current = url;
      setAudioUrl(url);
      if (originalSource && originalSource !== source) {
        const origUrl = URL.createObjectURL(originalSource);
        prevOriginalUrlRef.current = origUrl;
        setOriginalAudioUrl(origUrl);
        setAbTrack('processed');
      } else {
        setOriginalAudioUrl(null);
        setAbTrack('processed');
      }
      setPlaybackTime(0);
      setAudioDurationSec(0);
    },
    [],
  );

  // Sync undo/redo stacks when active result changes
  useEffect(() => {
    if (!result) {
      setWordHistory({resultId: null, stack: createHistory([])});
      setFillerHistory({resultId: null, stack: createHistory([])});
      return;
    }
    if (result.mode === 'transcribe') {
      setWordHistory((prev) =>
        prev.resultId === result.id
          ? prev
          : {resultId: result.id, stack: createHistory(result.words)},
      );
    } else if (result.mode === 'uhm') {
      setFillerHistory((prev) =>
        prev.resultId === result.id
          ? prev
          : {resultId: result.id, stack: createHistory(result.excludedFillerIndices ?? [])},
      );
    } else {
      // Release decoded Float32Array PCM caches when not inspecting Uhm filler cuts.
      uhmPcmCacheRef.current.clear();
    }
  }, [result?.id, result?.mode]);

  /** A result was made anew, so its earlier edits can no longer be undone. */
  const forgetEdits = (id: string) => {
    setWordHistory((prev) => (prev.resultId === id ? {resultId: null, stack: createHistory([])} : prev));
    setFillerHistory((prev) => (prev.resultId === id ? {resultId: null, stack: createHistory([])} : prev));
  };

  const presentResult = (res: PipelineResult, source?: BatchQueueItem) => {
    openedRef.current.set(res.id, {result: res, source});
    seenRef.current.add(res.id);
    setResult(res);
    // Cut times belong to the audio the ums were found in, which earlier steps may already have shortened.
    const original = res.mode === 'uhm' ? source?.file : (source?.originalFile ?? source?.file);
    updateAudioPreview(res.outputWavBlob ?? source?.file, original);
  };

  const openResult = (res: PipelineResult, source?: BatchQueueItem, replace = false) => {
    presentResult(res, source);
    navigate('result', replace, {resultId: res.id});
  };

  /** From the lists beside a result: the new one takes the place of what was open. */
  const openInstead = (res: PipelineResult, source?: BatchQueueItem) => {
    const {screens, index} = trailRef.current;
    let count = 0;
    while (screens[index - count] === 'result') count += 1;
    leave(count, () => openResult(res, source));
  };

  const openItem = (item: BatchQueueItem, replace = false) => {
    if (item.result) openResult(item.result, item, replace);
  };

  const {isRunning: isWorking, handleRun, handleCancel} = useMediaRunner({
    queue,
    setQueue,
    engine,
    whisperSize,
    whisperLanguage,
    timestampGranularity,
    profile: runProfile,
    settings,
    onStepDone: (item, res) => {
      openedRef.current.set(res.id, {result: res, source: item});
      seenRef.current.delete(res.id);
      forgetEdits(res.id);
    },
    onItemDone: (item) => {
      // A batch stays on its list; a single recording opens by itself, unless the person went elsewhere.
      if (screenRef.current !== 'work') return;
      if (queue.length !== 1 && openWhenDoneRef.current !== item.id) return;
      const {screens, index} = trailRef.current;
      if (screens[index - 1] !== 'result') {
        openItem(item, true);
        return;
      }
      // Started from a result: back to that same page, which now has this result as well
      presentResult(item.result!, item);
      showScreen('result');
      leave(1, () => openItem(item, true));
    },
    refreshStorageAndHistory,
    onJobComplete: handleJobComplete,
  });
  const isRunning = isWorking || runRequest !== null;

  useEffect(() => {
    if (!isRunning && !settings.keepModelLoaded) disposeWarmWorkers();
  }, [isRunning, settings.keepModelLoaded]);

  // Runs after the queue and options set together with the request have been applied.
  useEffect(() => {
    // A translation finishes first: both at once can be too much for a phone
    if (!runRequest || isTextJob) return;
    setRunRequest(null);
    void handleRun(runRequest);
  }, [runRequest, isTextJob]);

  const startRun = (request: RunRequest) => {
    if (notifyEnabled && getNotificationPermission() === 'default') {
      void requestNotificationPermission().then((nextPerm) => {
        setNotifyPermission(nextPerm);
        setNotifyEnabled(nextPerm === 'granted');
      });
    }
    openWhenDoneRef.current = null;
    setStripClosed(false);
    setLastSteps(request.steps);
    setRunRequest(request);
    navigate('work');
  };

  const pendingIds = () => {
    const pending = queue.filter((it) => it.status !== 'done');
    return (pending.length > 0 ? pending : queue).map((it) => it.id);
  };

  const handleTranscribe = () => {
    const findLanguage = engine === 'whisper' && whisperLanguage === 'auto';
    startRun({
      ids: pendingIds(),
      steps: buildTranscribeSteps(extras.filter((step) => step !== 'ear' || findLanguage)),
    });
  };

  const switchTrack = (nextTrack: 'original' | 'processed', restore: {time: number; play: boolean}) => {
    if (!mediaRef.current || !originalAudioUrl) return;
    pendingAbRestoreRef.current = restore;
    setAbTrack(nextTrack);
  };

  useEffect(() => {
    const restore = pendingAbRestoreRef.current;
    const el = mediaRef.current;
    if (!restore || !el) return;
    const apply = () => {
      pendingAbRestoreRef.current = null;
      try {
        el.currentTime = Math.min(
          restore.time,
          Number.isFinite(el.duration) ? el.duration : restore.time,
        );
      } catch {
        // Ignore seek errors before metadata finishes
      }
    };
    // At once, not when the sound has loaded: phones only allow it as the direct result of a tap
    if (restore.play) el.play().catch(() => {});
    if (el.readyState >= 1) {
      apply();
    } else {
      el.addEventListener('loadedmetadata', apply, {once: true});
      return () => el.removeEventListener('loadedmetadata', apply);
    }
  }, [abTrack]);

  const showWork = () => {
    if (screenRef.current !== 'work') leaveToHome(() => navigate('work'));
  };

  const handleAddFiles = (incoming: File[]) => {
    if (incoming.length === 0 || isRunning) return;
    // Away from the current work, recordings that are all finished make room for the new ones.
    const startFresh = screen !== 'work' && (stripClosed || queue.every((it) => it.status === 'done'));
    if (startFresh) {
      uhmPcmCacheRef.current.clear();
      openedRef.current.clear();
    }
    setStripClosed(false);
    setQueue((prev) => appendFilesToQueue(startFresh ? [] : prev, incoming));
    showWork();
  };

  // Opened from Android's share menu
  useEffect(() => {
    if (!sharedOutcome) return;
    const giveUp = () => setShareFailed(true);
    if (sharedOutcome !== 'files') giveUp();
    else
      takeSharedFiles().then((files) => {
        // None when the page is only loaded again
        if (files.length > 0) handleAddFiles(files);
      }, giveUp);
  }, []);

  const handleReplaceSingleFile = (nextFiles: File[]) => {
    uhmPcmCacheRef.current.clear();
    setQueue(nextFiles.map((f) => createQueueItem(f)));
  };

  const handleRemoveQueueItem = (id: string) => {
    const removed = queue.find((item) => item.id === id);
    if (removed) uhmPcmCacheRef.current.delete(fileKey(removed.originalFile ?? removed.file));
    setQueue((prev) => removeQueueItem(prev, id));
  };

  const handleClearQueue = () => {
    uhmPcmCacheRef.current.clear();
    setQueue([]);
    goHome();
  };

  const handleLoadSample = () => {
    const wav = generateSampleSpeechWav(2, 16000);
    handleAddFiles([new File([wav], 'sample-speech-2s.wav', {type: 'audio/wav'})]);
  };

  const handleOpenItemById = (id: string) => {
    const item = queue.find((it) => it.id === id);
    if (item?.result) openInstead(item.result, item);
  };

  const findSourceItem = (res: PipelineResult) => {
    const current = queue.find((it) => it.result?.id === res.id);
    if (current) return current;
    // A later tool may have moved the recording on, so use it as it was when this result was opened
    const opened = openedRef.current.get(res.id)?.source;
    if (opened && queue.some((it) => it.id === opened.id)) return opened;
    const added = queue.find((it) => isMadeFrom(res, it.originalFile ?? it.file));
    return added && resetQueueToOriginals([added])[0];
  };

  const recordings = useMemo(() => mainResults(history), [history]);

  /** With its audio and latest edits, if it was made since the app was opened. */
  const latestOf = (res: PipelineResult) => openedRef.current.get(res.id)?.result ?? res;

  const handleOpenHistory = (item: PipelineResult) => {
    const res = latestOf(item);
    openInstead(res, findSourceItem(res));
  };

  const handleDeleteHistory = async (item: PipelineResult) => {
    const recordingId = recordingOf(item);
    await removeRecording(recordingId);
    for (const [id, opened] of openedRef.current) {
      if (recordingOf(opened.result) === recordingId) openedRef.current.delete(id);
    }
    if (result && recordingOf(result) === recordingId) setResult(null);
    await refreshStorageAndHistory();
  };

  /** Everything made from the recording on screen. */
  const siblings = new Map<string, PipelineResult>();
  if (result) {
    const made = [...history, ...[...openedRef.current.values()].map((opened) => opened.result), result];
    for (const r of made) if (recordingOf(r) === recordingOf(result)) siblings.set(r.id, r);
  }
  const transcript =
    result &&
    (isTranscript(result)
      ? result
      : (siblings.get(result.translationOf ?? result.summaryOf ?? '') ?? [...siblings.values()].find(isTranscript)));

  const handleOpenTab = (id: string) => {
    const res = siblings.get(id);
    if (res) openResult(latestOf(res), findSourceItem(res), true);
  };

  const handleAskSummary = () => {
    setSheet(null);
    // With its latest edits
    if (transcript) setSummarizeAsk(latestOf(transcript));
  };

  const languageOf = async ({language, words}: PipelineResult) =>
    toTranslationLanguage(language) ?? (await guessLanguage(words.map((w) => w.text).join(' ')));

  const handleAskTranslate = async () => {
    setSheet(null);
    if (!transcript) return;
    const from = (await languageOf(transcript)) ?? 'en';
    const own = toTranslationLanguage(navigator.language.split('-')[0]);
    const to = [settings.translateTo, own, 'en', 'fr'].find((code) => code && code !== from)!;
    setTranslateAsk({transcript, from, to, sizes: await loadModelSizes()});
  };

  /** Makes something new from the text of a transcript, and opens it when the person is still there. */
  const runTextJob = async (
    source: PipelineResult,
    label: string,
    make: (report: (text: string) => void, signal: AbortSignal) => Promise<PipelineResult>,
  ) => {
    const recordingId = recordingOf(source);
    const item = findSourceItem(source);
    const controller = new AbortController();
    textJobAbortRef.current = controller;
    const stopKeepAlive = startKeepAlive({screen: settings.keepScreenOn, background: settings.runWithScreenOff});
    try {
      const made = await make((text) => setTextJob({recordingId, label, text}), controller.signal);
      await saveResultToHistory(made);
      openedRef.current.set(made.id, {result: made, source: item});
      forgetEdits(made.id);
      await refreshStorageAndHistory();
      setTextJob(null);
      const open = resultRef.current;
      const isTyping = document.activeElement?.matches('input, textarea');
      if (screenRef.current === 'result' && open && recordingOf(open) === recordingId && !isTyping) {
        openResult(made, item, true);
      }
    } catch (err) {
      setTextJob(
        controller.signal.aborted
          ? null
          : {recordingId, label, text: '', error: err instanceof Error ? err.message : String(err)},
      );
    } finally {
      stopKeepAlive();
    }
  };

  const handleTranslate = (from: string, to: string) => {
    const source = translateAsk?.transcript;
    setTranslateAsk(null);
    if (!source) return;
    handleChangeSettings({translateTo: to});
    void runTextJob(source, languageName(to), async (report, signal) => ({
      ...source,
      id: `${source.id}::${to}`,
      recordingId: recordingOf(source),
      translatedTo: to,
      translationOf: source.id,
      language: to === 'zh-Hans' ? 'zh' : to === 'nb' ? 'no' : to,
      words: await translateWords(
        source.words,
        from,
        to,
        ({text, percent}) => report(`${text}, ${percent}%`),
        signal,
      ),
      createdAt: Date.now(),
    }));
  };

  const handleSummarize = (setup: SummarySetup) => {
    const source = summarizeAsk;
    setSummarizeAsk(null);
    if (!source) return;
    void runTextJob(source, 'Summary', async (report, signal) => {
      // The small model on this device has to be told which language that is
      const language = setup.language || (setup.service === ON_DEVICE && (await languageOf(source))) || '';
      return {
        id: `${source.id}::summary`,
        recordingId: recordingOf(source),
        fileName: source.fileName,
        mode: 'transcribe',
        durationSec: source.durationSec,
        words: [],
        turns: [],
        fillers: [],
        outputWavBlob: source.outputWavBlob,
        cuts: source.cuts,
        summaryOf: source.id,
        summary: await summarize(
          exportTranscript(source, 'txt'),
          setup,
          language && languageName(language),
          runProfile.threads,
          report,
          signal,
        ),
        createdAt: Date.now(),
      };
    });
  };

  const handleClearHistory = async () => {
    await clearHistory();
    openedRef.current.clear();
    setResult(null);
    await refreshStorageAndHistory();
  };

  const handleDeleteEverything = async () => {
    uhmPcmCacheRef.current.clear();
    disposeWarmWorkers();
    await clearAllCaches();
    forgetSummarySetup();
    openedRef.current.clear();
    setResult(null);
  };

  const downloadBlob = (filename: string, blob: Blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };

  const downloadText = (filename: string, content: string, mime = 'text/plain;charset=utf-8') => {
    downloadBlob(filename, new Blob([content], {type: mime}));
  };

  const exportResult = (format: TranscriptFormat) => {
    if (!result) return;
    downloadText(
      `${exportName(result)}.${format}`,
      exportTranscript(result, format, subtitleWrap),
      TRANSCRIPT_FORMAT_META.find((m) => m.id === format)?.mime,
    );
  };

  const saveResultAudio = () => {
    if (result?.outputWavBlob) downloadBlob(`${result.fileName}.processed.wav`, result.outputWavBlob);
  };

  const doneResults = useMemo(
    () => queue.flatMap((item) => (item.status === 'done' && item.result ? [item.result] : [])),
    [queue],
  );

  /** Everything made from the recordings in the queue. */
  const batchResults = () =>
    queue.flatMap((item) =>
      [...openedRef.current.values()].filter((opened) => opened.source?.id === item.id).map((opened) => opened.result),
    );

  const handleDownloadBatchZip = async () => {
    const results = batchResults();
    const transcribed = new Set(results.filter(isTranscript).map(recordingOf));
    // The audio between two steps would make the file very large
    const entries = await buildBatchZipEntries(
      results.filter((r) => (r.mode !== 'clear' && r.mode !== 'uhm') || !transcribed.has(recordingOf(r))),
    );
    if (entries.length === 0) return;
    downloadBlob(`speechdesk-batch-${lastSteps.at(-1)}.zip`, buildStoreZipBlob(entries));
  };

  const handleSeek = (sec: number) => {
    setPlaybackTime(sec);
    if (!mediaRef.current) return;
    mediaRef.current.currentTime = sec;
    mediaRef.current.play().catch(() => {});
  };

  /** Cut times belong to the original recording, so hearing one means switching to it. */
  const handleHearOriginal = (sec: number) => {
    const from = Math.max(0, sec - 1);
    if (originalAudioUrl && abTrack === 'processed') switchTrack('original', {time: from, play: true});
    else handleSeek(from);
  };

  const commitResult = (updated: PipelineResult) => {
    // An edit can finish after the person has opened something else
    setResult((prev) => (prev?.id === updated.id ? updated : prev));
    const opened = openedRef.current.get(updated.id);
    if (opened) openedRef.current.set(updated.id, {...opened, result: updated});
    setHistory((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    setQueue((prev) =>
      prev.map((it) => (it.result?.id === updated.id ? {...it, result: updated} : it)),
    );
    saveResultToHistory(updated).catch(() => {});
  };

  const commitWords = (nextWords: WordSpan[]) => {
    if (result) commitResult({...result, words: nextWords});
  };

  const handleUpdateWords = (nextWords: WordSpan[]) => {
    if (!result) return;
    setWordHistory((prev) => {
      const base = prev.resultId === result.id ? prev.stack : createHistory(result.words);
      return {resultId: result.id, stack: pushHistory(base, nextWords)};
    });
    commitWords(nextWords);
  };

  const handleUpdateSpeakerNames = (nextNames: Record<number, string>) => {
    if (result) commitResult({...result, speakerNames: nextNames});
  };

  const applyUhmExclusions = async (nextExcluded: number[], recordHistory = true) => {
    if (!result || result.mode !== 'uhm') return;
    const normalized = Array.from(new Set(nextExcluded)).sort((a, b) => a - b);
    if (recordHistory) {
      setFillerHistory((prev) => {
        const base =
          prev.resultId === result.id
            ? prev.stack
            : createHistory(result.excludedFillerIndices ?? []);
        return {resultId: result.id, stack: pushHistory(base, normalized)};
      });
    }
    // Show the tick at once; the audio follows when it has been cut again.
    commitResult({...result, excludedFillerIndices: normalized});

    const source = findSourceItem(result);
    if (!source) return;
    const latest = ++uhmEditRef.current;
    const cacheKey = fileKey(source.file);
    let pcm = uhmPcmCacheRef.current.get(cacheKey);
    if (!pcm) {
      pcm = (await decodeMediaToMono(source.file, 16000)).samples;
      uhmPcmCacheRef.current.set(cacheKey, pcm);
    }
    if (latest !== uhmEditRef.current) return;
    const cutPcm = cutFillersFromPCM(pcm, 16000, getActiveFillers(result.fillers, normalized));
    const nextWav = encodeWavBlob(cutPcm, 16000);
    if (resultRef.current?.id === result.id) updateAudioPreview(nextWav, source.file);
    commitResult({...result, excludedFillerIndices: normalized, outputWavBlob: nextWav});
  };

  const handleToggleFiller = (index: number) => {
    if (!result || result.mode !== 'uhm') return;
    const current = new Set(result.excludedFillerIndices ?? []);
    if (current.has(index)) current.delete(index);
    else current.add(index);
    applyUhmExclusions(Array.from(current)).catch(() => {});
  };

  const handleSetAllFillers = (action: 'cut' | 'restore') => {
    if (!result || result.mode !== 'uhm') return;
    const next = action === 'cut' ? [] : result.fillers.map((_, idx) => idx);
    applyUhmExclusions(next).catch(() => {});
  };

  const canUndo =
    result?.mode === 'transcribe'
      ? wordHistory.resultId === result.id && wordHistory.stack.past.length > 0
      : result?.mode === 'uhm'
        ? fillerHistory.resultId === result.id && fillerHistory.stack.past.length > 0
        : false;

  const canRedo =
    result?.mode === 'transcribe'
      ? wordHistory.resultId === result.id && wordHistory.stack.future.length > 0
      : result?.mode === 'uhm'
        ? fillerHistory.resultId === result.id && fillerHistory.stack.future.length > 0
        : false;

  const handleUndo = () => {
    if (!result) return;
    if (result.mode === 'transcribe' && wordHistory.resultId === result.id) {
      const next = undoHistory(wordHistory.stack);
      if (next !== wordHistory.stack) {
        setWordHistory({resultId: result.id, stack: next});
        commitWords(next.present);
      }
    } else if (result.mode === 'uhm' && fillerHistory.resultId === result.id) {
      const next = undoHistory(fillerHistory.stack);
      if (next !== fillerHistory.stack) {
        setFillerHistory({resultId: result.id, stack: next});
        applyUhmExclusions(next.present, false).catch(() => {});
      }
    }
  };

  const handleRedo = () => {
    if (!result) return;
    if (result.mode === 'transcribe' && wordHistory.resultId === result.id) {
      const next = redoHistory(wordHistory.stack);
      if (next !== wordHistory.stack) {
        setWordHistory({resultId: result.id, stack: next});
        commitWords(next.present);
      }
    } else if (result.mode === 'uhm' && fillerHistory.resultId === result.id) {
      const next = redoHistory(fillerHistory.stack);
      if (next !== fillerHistory.stack) {
        setFillerHistory({resultId: result.id, stack: next});
        applyUhmExclusions(next.present, false).catch(() => {});
      }
    }
  };

  // Global keyboard shortcuts: Space play/pause, J/L ±5s, Cmd/Ctrl+E export, Cmd/Ctrl+Z/Shift+Z undo/redo
  useEffect(() => {
    if (shown !== 'result' && shown !== 'setup') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const action = resolveShortcutAction({
        key: e.key,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        targetTagName: target?.tagName,
        isContentEditable: target?.isContentEditable,
      });
      if (!action || (shown === 'setup' && ['undo', 'redo', 'export'].includes(action))) return;

      if (action === 'togglePlay') {
        const el = mediaRef.current;
        if (!el) return;
        e.preventDefault();
        if (el.paused) el.play().catch(() => {});
        else el.pause();
      } else if (action === 'seekBack' || action === 'seekForward') {
        const el = mediaRef.current;
        if (!el) return;
        e.preventDefault();
        const delta = action === 'seekBack' ? -5 : 5;
        const max = Number.isFinite(el.duration) ? el.duration : Infinity;
        el.currentTime = Math.max(0, Math.min(max, el.currentTime + delta));
        setPlaybackTime(el.currentTime);
      } else if (action === 'undo') {
        if (!canUndo) return;
        e.preventDefault();
        handleUndo();
      } else if (action === 'redo') {
        if (!canRedo) return;
        e.preventDefault();
        handleRedo();
      } else if (action === 'export') {
        if (!result) return;
        e.preventDefault();
        if (result.summary) return;
        if (result.words.length > 0) exportResult(settings.exportFormat);
        else saveResultAudio();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  /** Goes on with one finished recording: the result on screen becomes the input of the next tool. */
  const handleContinueIn = (nextMode: AppMode) => {
    const source = result && findSourceItem(result);
    if (!result || !source) return;
    setQueue((prev) =>
      prev.map((it) => (it.id === source.id ? chainItem({...source, result, status: 'done'}) : it)),
    );
    const language = result.mode === 'ear' ? normalizeWhisperLanguage(result.language) : undefined;
    if (nextMode === 'transcribe' && language) setEngine('whisper');
    startRun({ids: [source.id], steps: [nextMode]});
    openWhenDoneRef.current = source.id;
  };

  const handlePickTool = (nextMode: AppMode) => {
    setSheet(null);
    if (screen === 'result') {
      handleContinueIn(nextMode);
      return;
    }
    const finished = queue.every((it) => it.status !== 'queued') && queue.some((it) => it.result);
    const ids = finished ? queue.map((it) => it.id) : pendingIds();
    if (finished) {
      setQueue((prev) => prev.map(chainItem));
      if (nextMode === 'transcribe' && queue.some((it) => it.result?.mode === 'ear')) setEngine('whisper');
    }
    startRun({ids, steps: [nextMode]});
  };

  const handleStartOver = (id?: string) => {
    setQueue((prev) => prev.map((it) => (!id || it.id === id ? resetQueueToOriginals([it])[0] : it)));
    navigate('work');
  };

  const single = queue.length === 1 ? queue[0] : null;
  const durationOf = useDurations(queue.map((it) => it.file));
  const sourceItem = result ? findSourceItem(result) : undefined;
  const isBatchDone = queue.length > 1 && queue.every((it) => it.status !== 'queued' && it.status !== 'running');

  const shown =
    screen === 'result' && !result
      ? 'home'
      : screen !== 'work'
        ? screen
        : queue.length === 0
          ? 'home'
          : isRunning
            ? 'working'
            : isBatchDone
              ? 'batchDone'
              : 'setup';

  // A single recording can be listened to while choosing what to do with it.
  const setupItem = shown === 'setup' ? single : null;
  useEffect(() => {
    if (setupItem) updateAudioPreview(setupItem.file, setupItem.originalFile);
  }, [setupItem?.file]);

  const playsOriginal = abTrack === 'original' && originalAudioUrl !== null;
  const activeAudioSrc = playsOriginal ? originalAudioUrl : audioUrl;
  const activeSource = previewSourcesRef.current[playsOriginal ? 1 : 0];
  const hasVideo =
    shown === 'result' &&
    result?.mode === 'transcribe' &&
    !result.summary &&
    activeSource instanceof File &&
    isVideoFile(activeSource);
  const videoShown = hasVideo && showVideo;

  const captionLines = useMemo(
    () => (videoShown && result ? groupWordsIntoLines(result.words) : []),
    [videoShown, result?.words],
  );

  // With cuts, the original runs longer than the version the times of this result belong to
  const cuts =
    result?.mode === 'uhm' ? getActiveFillers(result.fillers, result.excludedFillerIndices) : result?.cuts;
  const toTextTime = (sec: number) => (playsOriginal ? toCleanTime(sec, cuts) : sec);
  const handleSeekInText = (sec: number) => handleSeek(playsOriginal ? toOriginalTime(sec, cuts) : sec);

  const handleSwitchSound = (original: boolean, play = !mediaRef.current?.paused) => {
    const time = mediaRef.current?.currentTime ?? 0;
    switchTrack(original ? 'original' : 'processed', {
      time: original ? toOriginalTime(time, cuts) : toCleanTime(time, cuts),
      play,
    });
  };
  const handleListen = (original: boolean) => {
    const el = mediaRef.current;
    if (original !== playsOriginal) handleSwitchSound(original, true);
    else if (el?.paused) el.play().catch(() => {});
    else el?.pause();
  };

  const mediaEvents = {
    onLoadedMetadata: setAudioDurationSec,
    onTimeUpdate: setPlaybackTime,
    onSeeked: setPlaybackTime,
  };

  const player = (height: number) => (
    <Player
      // A new element takes over when the video is shown or hidden
      key={videoShown ? 'video' : 'audio'}
      source={activeSource}
      mediaRef={mediaRef}
      durationSec={audioDurationSec}
      height={height}
      cuts={
        shown === 'result' && result?.mode === 'uhm' && playsOriginal
          ? getActiveFillers(result.fillers, result.excludedFillerIndices ?? [])
          : undefined
      }
      onSeek={handleSeek}
      playsOriginal={originalAudioUrl ? playsOriginal : undefined}
      onSwitchSound={() => handleSwitchSound(!playsOriginal)}
    />
  );

  const dock = activeAudioSrc && (
    <div className="shrink-0 border-t border-line bg-surface pl-2 pr-4 pt-2 pb-[max(10px,env(safe-area-inset-bottom))] lg:px-6 lg:py-2.5">
      {player(40)}
    </div>
  );

  // Phones: what the current recordings are doing, while another screen is open.
  const running = queue.find((it) => it.status === 'running');
  const doneCount = doneResults.length;
  // A single result that has been opened is under Earlier from then on
  const seen = single?.result !== undefined && seenRef.current.has(single.result.id);
  const strip = shown !== 'working' &&
    shown !== 'setup' &&
    shown !== 'batchDone' &&
    queue.length > 0 &&
    (isRunning || !(seen || stripClosed)) && (
      <div className="lg:hidden shrink-0 flex border-y border-line bg-surface">
        <button
          type="button"
          onClick={() => (single?.result && !isRunning ? openInstead(single.result, single) : showWork())}
          className={`row-press flex min-h-[46px] min-w-0 flex-1 items-center gap-3 pl-5 text-left text-sm ${isRunning ? 'pr-5' : 'pr-2'}`}
        >
          <span className="min-w-0 flex-1 truncate">
            <strong className="font-semibold">
              {isRunning
                ? single
                  ? 'Working.'
                  : `${doneCount} of ${queue.length} done.`
                : isBatchDone
                  ? `${describeOutcome(queue)}.`
                  : single?.result
                    ? 'Ready.'
                    : `${plural(queue.length, 'recording')} added.`}
            </strong>{' '}
            <span className="text-sub">
              {running ? `${itemName(running)} is at ${running.progressPct ?? 0}%` : single ? itemName(single) : ''}
            </span>
          </span>
          <span className="font-semibold text-action underline decoration-1 underline-offset-4">
            {single ? (single.result ? 'Open' : 'Show') : 'Batch'}
          </span>
        </button>
        {!isRunning && (
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setStripClosed(true)}
            className="row-press flex w-12 shrink-0 items-center justify-center text-sub"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
      </div>
    );

  const meanwhile = !isMobileDevice()
    ? 'You can use other tabs while this runs. Keep this one open.'
    : settings.runWithScreenOff
      ? 'You can switch apps. Some phones pause the work when the screen is off.'
      : 'Keep this page open until it is done.';

  const canContinue = sourceItem !== undefined;
  const resultTop = result && (
    <>
      {strip}
      <ResultTabs
        tabs={resultTabs([...siblings.values()])}
        openId={result.id}
        onOpen={handleOpenTab}
        onAdd={canContinue || transcript ? () => setSheet('tools') : undefined}
        addDisabled={isRunning || isTextJob}
      />
      {textJob?.recordingId === recordingOf(result) && (
        <div
          role="status"
          className="shrink-0 flex min-h-[46px] items-center gap-3 border-b border-line bg-surface pl-5 pr-3 text-sm lg:pl-12"
        >
          <span className="min-w-0 flex-1 break-words py-1.5">
            <strong className="font-semibold">{textJob.label}.</strong>{' '}
            <span className={textJob.error ? 'text-error' : 'text-sub'}>
              {textJob.error ?? textJob.text}
            </span>
          </span>
          <button
            type="button"
            onClick={() => (isTextJob ? textJobAbortRef.current?.abort() : setTextJob(null))}
            className="btn-text px-2 text-[15px]"
          >
            {isTextJob ? 'Cancel' : 'Close'}
          </button>
        </div>
      )}
    </>
  );

  const resultProps = result && {
    result,
    canContinue,
    isRunning: isRunning || isTextJob,
    canUndo,
    canRedo,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onUpdateSpeakerNames: handleUpdateSpeakerNames,
    onSaveAudio: saveResultAudio,
    onSeek: handleSeekInText,
    onBack: goBack,
    strip: resultTop,
    player: dock,
  };

  const screens: Record<typeof shown, () => React.ReactNode> = {
    home: () => (
      <HomeScreen
          history={recordings}
          isRunning={isRunning}
          strip={strip}
          onPick={handleAddFiles}
          onSample={handleLoadSample}
          onOpen={handleOpenHistory}
          onSeeAll={() => navigate('history')}
          onSettings={() => navigate('settings')}
          onInstall={handleInstall}
      />
    ),
    history: () => (
      <HistoryScreen
        items={recordings}
        strip={strip}
        onBack={goBack}
        onOpen={handleOpenHistory}
        onDelete={handleDeleteHistory}
        onClear={handleClearHistory}
      />
    ),
    settings: () => (
      <SettingsScreen
        section={settingsSection}
        onOpenSection={(section, replace) => navigate('settings', replace, {section})}
        profile={profile}
        historyCount={recordings.length}
        onClearHistory={handleClearHistory}
        settings={settings}
        onChange={handleChangeSettings}
        subtitleWrap={subtitleWrap}
        onChangeSubtitleWrap={setSubtitleWrap}
        theme={theme}
        onChangeTheme={setTheme}
        notifyOn={notifyEnabled && notifyPermission === 'granted'}
        notifyPermission={notifyPermission}
        onToggleNotify={handleToggleNotifications}
        onInstall={handleInstall}
        isRunning={isRunning}
        storageMB={storageMB}
        onStorageChanged={refreshStorageAndHistory}
        onDeleteEverything={handleDeleteEverything}
        onBack={goBack}
      />
    ),
    setup: () => (
      <SetupScreen
        queue={queue}
        durationOf={durationOf}
        extras={extras}
        onChangeExtras={setExtras}
        engine={engine}
        whisperSize={whisperSize}
        whisperLanguage={whisperLanguage}
        player={player(54)}
        onBack={goBack}
        onAddFiles={handleAddFiles}
        onReplace={handleReplaceSingleFile}
        onRemove={handleRemoveQueueItem}
        onReorder={(from, to) => setQueue((prev) => moveQueueItem(prev, from, to))}
        onOpen={handleOpenItemById}
        onChangeItemLanguage={(id, language) => setQueue((prev) => setQueueItemLanguage(prev, id, language))}
        onResetToOriginal={() => handleStartOver()}
        onChangeModel={() => setSheet('model')}
        onOtherTools={() => setSheet('tools')}
        onTranscribe={handleTranscribe}
      />
    ),
    working: () => (
      <WorkingScreen
        queue={queue}
        meanwhile={meanwhile}
        onBack={goBack}
        onOpen={handleOpenItemById}
        onCancel={() => (runRequest ? setRunRequest(null) : handleCancel())}
      />
    ),
    batchDone: () => (
      <BatchDoneScreen
        queue={queue}
        hasTranscripts={batchResults().some(isTranscript)}
        onBack={goBack}
        onOpen={handleOpenItemById}
        onRetry={(ids) => startRun({ids, steps: lastSteps})}
        onAddFiles={handleAddFiles}
        onOtherTools={() => setSheet('tools')}
        onStartOver={() => handleStartOver()}
        onSaveZip={handleDownloadBatchZip}
        onSaveText={() => downloadText('batch-transcripts.txt', buildCombinedTranscript(mainResults(batchResults())))}
        onClear={handleClearQueue}
      />
    ),
    result: () =>
      resultProps?.result.summary ? (
        <SummaryScreen
          key={resultProps.result.id}
          result={resultProps.result}
          textSize={settings.textSize}
          isRunning={resultProps.isRunning}
          onAgain={handleAskSummary}
          onSave={() => downloadText(`${exportName(resultProps.result)}.txt`, summaryToText(resultProps.result.summary!))}
          onBack={goBack}
          strip={resultTop}
        />
      ) : resultProps?.result.mode === 'transcribe' ? (
        <TranscriptScreen
          {...resultProps}
          key={resultProps.result.id}
          toTextTime={toTextTime}
          playOriginal={originalAudioUrl ? playsOriginal : undefined}
          onChangePlayOriginal={handleSwitchSound}
          textSize={settings.textSize}
          onChangeTextSize={(textSize) => handleChangeSettings({textSize})}
          followPlayback={settings.followPlayback}
          onChangeFollowPlayback={(followPlayback) => handleChangeSettings({followPlayback})}
          onTranslate={handleAskTranslate}
          onSummarize={handleAskSummary}
          exportFormat={settings.exportFormat}
          subtitleWrap={subtitleWrap}
          onChangeSubtitleWrap={setSubtitleWrap}
          onUpdateWords={handleUpdateWords}
          onExport={exportResult}
          showVideo={hasVideo ? showVideo : undefined}
          onChangeShowVideo={setShowVideo}
          onTranscribeAgain={() => handleStartOver(sourceItem?.id)}
          video={
            videoShown &&
            activeAudioSrc && (
              <VideoCaptionPreview
                src={activeAudioSrc}
                mediaRef={mediaRef}
                lines={captionLines}
                speakerNames={resultProps.result.speakerNames}
                toTextTime={toTextTime}
                {...mediaEvents}
              />
            )
          }
        />
      ) : (
        resultProps && (
          <ToolResultScreen
            {...resultProps}
            key={resultProps.result.id}
            onToggleFiller={handleToggleFiller}
            onSetAllFillers={handleSetAllFillers}
            onHearOriginal={handleHearOriginal}
            onTranscribe={() => handleContinueIn('transcribe')}
            listen={
              originalAudioUrl && (
                <ListenRows
                  source={activeSource}
                  mediaRef={mediaRef}
                  playsOriginal={playsOriginal}
                  onListen={handleListen}
                />
              )
            }
          />
        )
      ),
  };

  return (
    <div
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) setIsDragging(true);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setIsDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setIsDragging(false);
        handleAddFiles(Array.from(e.dataTransfer.files));
      }}
      className="flex h-dvh"
    >
      <Sidebar
        queue={queue}
        history={recordings}
        openRecordingId={shown === 'result' && result ? recordingOf(result) : undefined}
        isRunning={isRunning}
        onHome={goHome}
        onPick={handleAddFiles}
        onShowWork={showWork}
        onOpenItem={handleOpenItemById}
        onOpenEarlier={handleOpenHistory}
        onSeeAll={() => leaveToHome(() => navigate('history'))}
        onSettings={() => navigate('settings')}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <OfflineIndicator />
        {shareFailed && (
          <div role="alert" className="shrink-0 flex items-center gap-3 border-b border-line bg-surface py-1 pl-5 pr-3 text-sm">
            <span className="min-w-0 flex-1 text-pretty">
              {sharedOutcome === 'empty'
                ? 'Your browser did not pass the recording on. Add it with Choose recordings.'
                : 'The recording could not be saved. Free some storage and share it again.'}
            </span>
            <button type="button" onClick={() => setShareFailed(false)} className="btn-text px-2 text-[15px]">
              Close
            </button>
          </div>
        )}
        {activeAudioSrc && !videoShown && (
          <audio
            ref={mediaRef as React.RefObject<HTMLAudioElement | null>}
            src={activeAudioSrc}
            preload="metadata"
            onLoadedMetadata={(e) => {
              const {duration} = e.currentTarget;
              if (Number.isFinite(duration) && duration > 0) setAudioDurationSec(duration);
            }}
            onTimeUpdate={(e) => setPlaybackTime(e.currentTarget.currentTime)}
            onSeeked={(e) => setPlaybackTime(e.currentTarget.currentTime)}
            className="hidden"
          />
        )}
        <ErrorBoundary key={shown}>
          <GoHome.Provider value={goHome}>{screens[shown]()}</GoHome.Provider>
        </ErrorBoundary>
      </div>

      {sheet === 'model' && (
        <ModelSheet
          engine={engine}
          onChangeEngine={setEngine}
          whisperSize={whisperSize}
          onChangeWhisperSize={setWhisperSize}
          whisperLanguage={whisperLanguage}
          onChangeWhisperLanguage={setWhisperLanguage}
          timing={timestampGranularity}
          onChangeTiming={setTimestampGranularity}
          findLanguageFirst={extras.includes('ear')}
          onChangeFindLanguageFirst={(on) =>
            setExtras((prev) => (on ? [...prev, 'ear'] : prev.filter((step) => step !== 'ear')))
          }
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'install' && <InstallSheet isIOS={isIOS} onClose={() => setSheet(null)} />}
      {sheet === 'tools' && (
        <ToolsSheet
          title={shown === 'result' ? 'Add to this recording' : 'Do something else'}
          hasRecording={shown !== 'result' || canContinue}
          onTranslate={shown === 'result' && transcript && transcript.words.length > 0 ? handleAskTranslate : undefined}
          onSummarize={shown === 'result' && transcript && transcript.words.length > 0 ? handleAskSummary : undefined}
          except={shown === 'result' && result ? result.mode : shown === 'batchDone' ? (lastSteps.at(-1) ?? 'transcribe') : 'transcribe'}
          onPick={handlePickTool}
          onClose={() => setSheet(null)}
        />
      )}

      {translateAsk && (
        <TranslateSheet
          from={translateAsk.from}
          to={translateAsk.to}
          sizes={translateAsk.sizes}
          existing={[...siblings.values()]
            .filter((r) => r.translationOf === translateAsk.transcript.id)
            .map((r) => r.translatedTo!)}
          onTranslate={handleTranslate}
          onClose={() => setTranslateAsk(null)}
        />
      )}

      {summarizeAsk && (
        <SummarySheet
          replaces={[...siblings.values()].some((r) => r.summaryOf === summarizeAsk.id)}
          onSummarize={handleSummarize}
          onClose={() => setSummarizeAsk(null)}
        />
      )}

      {isDragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-mark/95 p-8 text-center text-4xl font-semibold tracking-[-0.018em] text-on-mark"
        >
          {isRunning ? 'You can add more when this is done' : 'Drop to add'}
        </div>
      )}
    </div>
  );
}

/** Turns a finished item into the input of the next tool, with everything it has learned so far. */
function chainItem(item: BatchQueueItem): BatchQueueItem {
  const language = item.result?.mode === 'ear' ? normalizeWhisperLanguage(item.result.language) : undefined;
  const [next] = chainQueueToNextStep([item], item.result?.mode ?? 'transcribe');
  return language ? {...next, languageOverride: language} : next;
}
