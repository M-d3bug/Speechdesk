import {Bell, BellOff, HardDrive, History, Moon, Settings, Sun, X} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppBrandIcon} from './components/AppBrandIcon';
import {CacheManagerModal} from './components/CacheManagerModal';
import {ControlPanel, type ToolMeta} from './components/ControlPanel';
import {ErrorBoundary} from './components/ErrorBoundary';
import {HistoryPanel} from './components/HistoryPanel';
import {ModelHeaderWordmark, ModelIcon} from './components/ModelMarks';
import {OfflineIndicator} from './components/OfflineIndicator';
import {PWAInstallButton} from './components/PWAInstallButton';
import {ResultPanel} from './components/ResultPanel';
import {SettingsModal} from './components/SettingsModal';
import {useMediaRunner} from './hooks/useMediaRunner';
import {decodeMediaToMono} from './services/audioDecoder';
import {
  clearAllCaches,
  getStorageUsageMB,
  loadHistory,
  removeHistoryItem,
  saveResultToHistory,
} from './services/cache';
import {detectDeviceProfile} from './services/device';
import {
  type BrowserNotificationPermission,
  getNotificationPermission,
  requestNotificationPermission,
  showDesktopNotification,
} from './services/notifications';
import {disposeWarmWorkers} from './services/pipeline';
import type {
  AppMode,
  BatchQueueItem,
  DeviceProfile,
  EngineChoice,
  LufsPreset,
  PipelineResult,
  SubtitleWrapOptions,
  TimestampGranularity,
  UhmBias,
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
} from './utils/audioMath';
import {
  appendFilesToQueue,
  buildBatchZipEntries,
  buildCombinedTranscript,
  chainQueueToNextStep,
  createQueueItem,
  deriveChainedFileName,
  moveQueueItem,
  removeQueueItem,
  resetFailedAndCancelledToQueued,
  resetQueueToOriginals,
  setQueueItemLanguage,
  summarizeBatch,
} from './utils/batchQueue';
import {
  type CompletionNotificationInput,
  buildCompletionNotification,
} from './utils/notifications';
import {defaultEngineFor} from './utils/modelGuide';
import {buildFileCacheKey} from './utils/routing';
import {
  type AppSettings,
  limitThreads,
  loadSettings,
  saveSettings,
} from './utils/settings';
import {resolveShortcutAction} from './utils/shortcuts';
import {
  type HistoryStack,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
} from './utils/transcriptEdit';
import {getWorkflowPresetById} from './utils/workflows';
import {buildStoreZipBlob} from './utils/zipExport';

const ENHANCE_TIP_KEY = 'lms_hide_enhance_tip_v1';
const THEME_KEY = 'lms_theme_v1';
const WRAP_KEY = 'lms_subtitle_wrap_v1';
const NOTIFY_KEY = 'speechdesk_notify_v1';
const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|m4v|avi)$/i;

const DEFAULT_WRAP: SubtitleWrapOptions = {maxCharsPerLine: 42, maxLines: 2};

const TRANSCRIBE_TOOL: ToolMeta = {
  id: 'transcribe',
  label: 'Transcribe',
  shortLabel: 'Transcribe',
  description: 'Speech to timestamped text.',
};

const STANDALONE_UTILITIES: ToolMeta[] = [
  {
    id: 'clear',
    label: 'Clean Audio',
    shortLabel: 'Clear',
    description: 'Denoise and normalize at 48 kHz.',
  },
  {
    id: 'uhm',
    label: 'Detect Fillers',
    shortLabel: 'Uhm',
    description: 'Detect and cut hesitation fillers.',
  },
  {
    id: 'who',
    label: 'Diarize Speakers',
    shortLabel: 'Who',
    description: 'Detect speaker turns and timestamps.',
  },
  {
    id: 'ear',
    label: 'Identify Language',
    shortLabel: 'Ear',
    description: 'Identify spoken language from audio.',
  },
];

const ALL_TOOLS = [TRANSCRIBE_TOOL, ...STANDALONE_UTILITIES];

function isVideoFile(file: File | null | undefined): boolean {
  if (!file) return false;
  return file.type.startsWith('video/') || VIDEO_EXT_RE.test(file.name);
}

export default function App() {
  const [profile, setProfile] = useState<DeviceProfile>({
    lowMemory: true,
    hasWebGPU: false,
    hasWebGPUFp16: false,
    ramGB: 4,
    threads: 1,
    crossOriginIsolated: false,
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

  const [view, setView] = useState<'studio' | 'history'>('studio');
  const [storageMB, setStorageMB] = useState(0);
  const [cacheModalOpen, setCacheModalOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const [activeQueueId, setActiveQueueId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [mode, setMode] = useState<AppMode>('transcribe');

  // Transcription options
  const [engine, setEngine] = useState<EngineChoice>('voz');
  const [whisperSize, setWhisperSize] = useState<WhisperSize>(settings.whisperSize);
  const [whisperLanguage, setWhisperLanguage] = useState<string>(settings.whisperLanguage);
  const [timestampGranularity, setTimestampGranularity] =
    useState<TimestampGranularity>(settings.timestampGranularity);

  // Standalone utility options
  const [lufsPreset, setLufsPreset] = useState<LufsPreset>('spotify');
  const [uhmBias, setUhmBias] = useState<UhmBias>('balanced');
  const [minSpeakerShare, setMinSpeakerShare] = useState(0.05);
  const [hideEnhanceTip, setHideEnhanceTip] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ENHANCE_TIP_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);

  // Result & media preview state
  const [result, setResult] = useState<PipelineResult | null>(null);
  const [history, setHistory] = useState<PipelineResult[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [originalAudioUrl, setOriginalAudioUrl] = useState<string | null>(null);
  const [abTrack, setAbTrack] = useState<'original' | 'processed'>('processed');
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const userPinnedRef = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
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

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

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
    () => ({...profile, threads: limitThreads(profile.threads, settings.batterySaver)}),
    [profile, settings.batterySaver],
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

  const headerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const sync = () => {
      document.documentElement.style.setProperty('--header-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
        setCurrentTimeSec(0);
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
      setCurrentTimeSec(0);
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

  const activeTool = ALL_TOOLS.find((t) => t.id === mode) ?? TRANSCRIBE_TOOL;

  const {
    isRunning,
    activeRunLabel,
    statusText,
    setStatusText,
    progressPct,
    setProgressPct,
    errorText,
    setErrorText,
    handleRun,
    handleCancel,
  } = useMediaRunner({
    queue,
    setQueue,
    mode,
    activeToolLabel: activeTool.label,
    engine,
    setEngine,
    whisperSize,
    whisperLanguage,
    setWhisperLanguage,
    timestampGranularity,
    lufsPreset,
    uhmBias,
    minSpeakerShare,
    selectedPresetId,
    profile: runProfile,
    settings,
    userPinnedRef,
    setResult,
    setActiveQueueId,
    updateAudioPreview,
    refreshStorageAndHistory,
    onJobComplete: handleJobComplete,
  });

  useEffect(() => {
    if (!isRunning && !settings.keepModelLoaded) disposeWarmWorkers();
  }, [isRunning, settings.keepModelLoaded]);

  const handleSwitchAbTrack = (nextTrack: 'original' | 'processed') => {
    if (nextTrack === abTrack || !originalAudioUrl || !audioUrl) return;
    const el = mediaRef.current;
    if (el) {
      pendingAbRestoreRef.current = {
        time: Number.isFinite(el.currentTime) ? el.currentTime : 0,
        play: !el.paused,
      };
    }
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
      if (restore.play) {
        el.play().catch(() => {});
      }
    };
    if (el.readyState >= 1) {
      apply();
    } else {
      el.addEventListener('loadedmetadata', apply, {once: true});
      return () => el.removeEventListener('loadedmetadata', apply);
    }
  }, [abTrack]);

  const handleAddFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    setQueue((prev) => {
      const next = appendFilesToQueue(prev, incoming);
      if (prev.length === 0 && next.length === 1) {
        setActiveQueueId(next[0].id);
        setResult(null);
        updateAudioPreview(next[0].file);
      } else if (prev.length === 0 && next.length > 1) {
        setActiveQueueId(null);
        setResult(null);
        updateAudioPreview(null);
      }
      return next;
    });
    setErrorText('');
    setStatusText('');
    setProgressPct(null);
  };

  const handleReplaceSingleFile = (nextFiles: File[]) => {
    if (nextFiles.length === 0) return;
    uhmPcmCacheRef.current.clear();
    const nextQueue = nextFiles.map((f) => createQueueItem(f));
    setQueue(nextQueue);
    setActiveQueueId(nextQueue.length === 1 ? nextQueue[0].id : null);
    setResult(null);
    setErrorText('');
    setStatusText('');
    setProgressPct(null);
    updateAudioPreview(nextQueue.length === 1 ? nextQueue[0].file : null);
  };

  const handleRemoveQueueItem = (id: string) => {
    setQueue((prev) => {
      const removed = prev.find((item) => item.id === id);
      if (removed) {
        const src = removed.originalFile ?? removed.file;
        uhmPcmCacheRef.current.delete(buildFileCacheKey(src.name, src.size, src.lastModified));
      }
      const next = removeQueueItem(prev, id);
      if (next.length === 0) {
        uhmPcmCacheRef.current.clear();
        setActiveQueueId(null);
        setResult(null);
        updateAudioPreview(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
      } else if (activeQueueId === id) {
        const fallback = next.find((item) => Boolean(item.result)) ?? null;
        if (fallback?.result) {
          setActiveQueueId(fallback.id);
          setResult(fallback.result);
          updateAudioPreview(
            fallback.result.outputWavBlob ?? fallback.file,
            fallback.result.outputWavBlob
              ? fallback.originalFile ?? fallback.file
              : fallback.originalFile,
          );
        } else if (next.length === 1) {
          setActiveQueueId(next[0].id);
          setResult(null);
          updateAudioPreview(next[0].file, next[0].originalFile);
        } else {
          setActiveQueueId(null);
          setResult(null);
          updateAudioPreview(null);
        }
      }
      return next;
    });
    setErrorText('');
  };

  const handleClearQueue = () => {
    uhmPcmCacheRef.current.clear();
    setQueue([]);
    setActiveQueueId(null);
    setResult(null);
    setErrorText('');
    setStatusText('');
    setProgressPct(null);
    updateAudioPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleLoadSample = () => {
    const wav = generateSampleSpeechWav(2, 16000);
    const sampleFile = new File([wav], 'sample-speech-2s.wav', {type: 'audio/wav'});
    handleAddFiles([sampleFile]);
  };

  const handleSelectQueueItem = (id: string) => {
    const target = queue.find((item) => item.id === id);
    if (!target?.result) return;
    userPinnedRef.current = true;
    setActiveQueueId(target.id);
    setResult(target.result);
    setMode(target.result.mode);
    setView('studio');
    setErrorText('');
    updateAudioPreview(
      target.result.outputWavBlob ?? target.file,
      target.result.outputWavBlob ? target.originalFile ?? target.file : target.originalFile,
    );
  };

  const handleReorderQueue = (fromIndex: number, toIndex: number) => {
    setQueue((prev) => moveQueueItem(prev, fromIndex, toIndex));
  };

  const handleChangeItemLanguage = (id: string, language: string) => {
    setQueue((prev) => setQueueItemLanguage(prev, id, language));
  };

  const handleRetryFailed = () => {
    setQueue((prev) => resetFailedAndCancelledToQueued(prev));
    setErrorText('');
    setStatusText('');
  };

  const handleOpenHistory = (item: PipelineResult) => {
    setResult(item);
    setActiveQueueId(null);
    setMode(item.mode);
    setView('studio');
    setErrorText('');
    setStatusText('');
    setProgressPct(null);
    const matchingQueueItem = queue.find((q) =>
      item.id.startsWith(buildFileCacheKey(q.file.name, q.file.size, q.file.lastModified)),
    );
    if (matchingQueueItem) {
      updateAudioPreview(
        item.outputWavBlob ?? matchingQueueItem.file,
        matchingQueueItem.originalFile ?? matchingQueueItem.file,
      );
    } else if (item.outputWavBlob) {
      updateAudioPreview(item.outputWavBlob);
    } else {
      updateAudioPreview(null);
    }
  };

  const handleDeleteHistory = async (id: string) => {
    await removeHistoryItem(id);
    if (result?.id === id) setResult(null);
    await refreshStorageAndHistory();
  };

  const handleClearAllCache = async () => {
    uhmPcmCacheRef.current.clear();
    disposeWarmWorkers();
    await clearAllCaches();
    setResult(null);
    setStatusText('Cache cleared');
    setProgressPct(null);
    await refreshStorageAndHistory();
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

  const doneResults = useMemo(
    () =>
      queue
        .filter(
          (item): item is BatchQueueItem & {result: PipelineResult} =>
            item.status === 'done' && Boolean(item.result),
        )
        .map((item) => item.result),
    [queue],
  );

  const combinedTranscript = useMemo(() => buildCombinedTranscript(doneResults), [doneResults]);

  const handleDownloadCombinedTxt = () => {
    if (!combinedTranscript) return;
    downloadText('batch-transcripts.txt', combinedTranscript);
  };

  const handleDownloadBatchZip = async () => {
    if (doneResults.length === 0) return;
    const entries = await buildBatchZipEntries(doneResults);
    if (entries.length === 0) return;
    const zipBlob = buildStoreZipBlob(entries);
    downloadBlob(`local-media-batch-${mode}.zip`, zipBlob);
  };

  const handleSeek = (sec: number) => {
    setCurrentTimeSec(sec);
    if (!mediaRef.current) return;
    mediaRef.current.currentTime = sec;
    mediaRef.current.play().catch(() => {});
  };

  const commitWords = (nextWords: WordSpan[]) => {
    if (!result) return;
    const updated: PipelineResult = {...result, words: nextWords};
    setResult(updated);
    setQueue((prev) =>
      prev.map((it) => (it.result?.id === updated.id ? {...it, result: updated} : it)),
    );
    saveResultToHistory(updated).catch(() => {});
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
    if (!result) return;
    const updated: PipelineResult = {...result, speakerNames: nextNames};
    setResult(updated);
    setQueue((prev) =>
      prev.map((it) => (it.result?.id === updated.id ? {...it, result: updated} : it)),
    );
    saveResultToHistory(updated).catch(() => {});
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

    const matchingItem =
      queue.find((q) => q.result?.id === result.id) ??
      queue.find((q) =>
        result.id.startsWith(
          buildFileCacheKey(q.file.name, q.file.size, q.file.lastModified),
        ),
      ) ??
      (activeQueueId ? queue.find((q) => q.id === activeQueueId) ?? null : null);

    let nextWav = result.outputWavBlob;
    const sourceFile = matchingItem?.originalFile ?? matchingItem?.file ?? null;

    if (sourceFile) {
      const cacheKey = buildFileCacheKey(
        sourceFile.name,
        sourceFile.size,
        sourceFile.lastModified,
      );
      let pcm = uhmPcmCacheRef.current.get(cacheKey);
      if (!pcm) {
        const decoded = await decodeMediaToMono(sourceFile, 16000);
        pcm = decoded.samples;
        uhmPcmCacheRef.current.set(cacheKey, pcm);
      }
      const activeFillers = getActiveFillers(result.fillers, normalized);
      const cutPcm = cutFillersFromPCM(pcm, 16000, activeFillers);
      nextWav = encodeWavBlob(cutPcm, 16000);
      updateAudioPreview(nextWav, sourceFile);
    }

    const updated: PipelineResult = {
      ...result,
      excludedFillerIndices: normalized,
      outputWavBlob: nextWav,
    };
    setResult(updated);
    setQueue((prev) =>
      prev.map((it) => (it.result?.id === updated.id ? {...it, result: updated} : it)),
    );
    saveResultToHistory(updated).catch(() => {});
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
      if (!action) return;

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
        setCurrentTimeSec(el.currentTime);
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
        if (result.words.length > 0) {
          downloadText(
            `${result.fileName}.${settings.exportFormat}`,
            exportTranscript(result, settings.exportFormat, subtitleWrap),
            TRANSCRIPT_FORMAT_META.find((m) => m.id === settings.exportFormat)?.mime,
          );
        } else if (result.outputWavBlob) {
          downloadBlob(`${result.fileName}.processed.wav`, result.outputWavBlob);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const selectTool = (nextMode: AppMode) => {
    setMode(nextMode);
    setView('studio');
    setErrorText('');
  };

  const dismissEnhanceTip = () => {
    setHideEnhanceTip(true);
    try {
      localStorage.setItem(ENHANCE_TIP_KEY, '1');
    } catch {
      // Ignore storage failures
    }
  };

  const handleContinueIn = (
    nextMode: AppMode,
    opts?: {useLanguage?: string; useSpeakerTurns?: boolean},
  ) => {
    if (!result) return;
    const sourceItem =
      queue.find((item) => item.id === activeQueueId) ??
      (queue.length === 1 ? queue[0] : null);
    if (!sourceItem) return;

    const sourceMode = result.mode;
    const hasProcessedAudio =
      Boolean(result.outputWavBlob) && (sourceMode === 'clear' || sourceMode === 'uhm');
    const nextFile = hasProcessedAudio
      ? new File([result.outputWavBlob!], deriveChainedFileName(sourceItem.file.name, sourceMode), {
          type: 'audio/wav',
          lastModified: Date.now(),
        })
      : sourceItem.file;

    const originalFile = sourceItem.originalFile ?? sourceItem.file;
    const prevSteps = sourceItem.chainSteps ?? [];
    const nextSteps =
      prevSteps[prevSteps.length - 1] === sourceMode ? prevSteps : [...prevSteps, sourceMode];
    const nextSpeakerTurns =
      opts?.useSpeakerTurns && result.turns.length > 0
        ? result.turns
        : sourceItem.carriedSpeakerTurns;
    const nextSpeakerNames =
      opts?.useSpeakerTurns && result.speakerNames && Object.keys(result.speakerNames).length > 0
        ? result.speakerNames
        : sourceItem.carriedSpeakerNames;

    setQueue((prev) =>
      prev.map((item) =>
        item.id === sourceItem.id
          ? {
              ...item,
              file: nextFile,
              originalFile,
              chainSteps: nextSteps,
              carriedSpeakerTurns: nextSpeakerTurns,
              carriedSpeakerNames: nextSpeakerNames,
              status: 'queued',
              statusText: 'Queued',
              progressPct: null,
              error: undefined,
              result: undefined,
            }
          : item,
      ),
    );

    if (opts?.useLanguage) {
      setEngine('whisper');
      setWhisperLanguage(opts.useLanguage);
    }

    setActiveQueueId(sourceItem.id);
    setResult(null);
    setMode(nextMode);
    setView('studio');
    setErrorText('');
    setProgressPct(null);
    updateAudioPreview(
      nextFile,
      hasProcessedAudio || Boolean(sourceItem.originalFile) ? originalFile : undefined,
    );

    const nextTool = ALL_TOOLS.find((t) => t.id === nextMode) ?? TRANSCRIBE_TOOL;
    const notes: string[] = [];
    if (hasProcessedAudio) notes.push('processed audio');
    if (opts?.useSpeakerTurns && result.turns.length > 0) notes.push('speaker labels');
    if (opts?.useLanguage) notes.push(`${opts.useLanguage.toUpperCase()} language`);
    setStatusText(
      notes.length > 0
        ? `Ready for ${nextTool.label} (${notes.join(', ')})`
        : `Ready for ${nextTool.label}`,
    );
  };

  const handleChainBatch = (nextMode: AppMode) => {
    setQueue((prev) => chainQueueToNextStep(prev, mode));
    setActiveQueueId(null);
    setResult(null);
    setMode(nextMode);
    setView('studio');
    setErrorText('');
    setProgressPct(null);
    updateAudioPreview(null);
    const nextTool = ALL_TOOLS.find((t) => t.id === nextMode) ?? TRANSCRIBE_TOOL;
    setStatusText(`Ready to run ${nextTool.label} on ${queue.length} file(s)`);
  };

  const handleResetToOriginal = () => {
    setQueue((prev) => {
      const next = resetQueueToOriginals(prev);
      if (next.length === 1) {
        setActiveQueueId(next[0].id);
        updateAudioPreview(next[0].file);
      } else {
        setActiveQueueId(null);
        updateAudioPreview(null);
      }
      return next;
    });
    setResult(null);
    setErrorText('');
    setProgressPct(null);
    setStatusText('Restored original file(s)');
  };

  const batchSummary = useMemo(() => summarizeBatch(queue, mode), [queue, mode]);
  const singleItem = queue.length === 1 ? queue[0] : null;
  const singleFile = singleItem ? singleItem.file : null;
  const activeQueueItem = activeQueueId
    ? queue.find((it) => it.id === activeQueueId) ?? null
    : null;
  const hasChainSteps = queue.some((it) => Boolean(it.chainSteps && it.chainSteps.length > 0));
  const canContinueAudio = Boolean(result && (activeQueueItem || singleItem));
  const activePreset = useMemo(
    () => (mode === 'transcribe' ? getWorkflowPresetById(selectedPresetId) : null),
    [mode, selectedPresetId],
  );
  const canStart = !isRunning && queue.length > 0;
  const activeAudioSrc =
    audioUrl ? (abTrack === 'original' && originalAudioUrl ? originalAudioUrl : audioUrl) : null;

  const previewSourceItem = activeQueueItem ?? singleItem;
  const showingProcessedWav =
    abTrack === 'processed' && Boolean(result?.outputWavBlob);
  const isVideoPreviewAvailable =
    Boolean(activeAudioSrc) &&
    !showingProcessedWav &&
    isVideoFile(
      abTrack === 'original'
        ? previewSourceItem?.originalFile ?? previewSourceItem?.file
        : previewSourceItem?.file,
    );

  let primaryCtaLabel: string;
  if (isRunning) {
    primaryCtaLabel = 'Running...';
  } else if (activePreset) {
    primaryCtaLabel =
      queue.length > 1
        ? `Run Pipeline (${queue.length} files)`
        : `Run ${activePreset.label}`;
  } else if (queue.length > 1) {
    if (batchSummary.pendingForMode > 0 && batchSummary.doneForMode > 0) {
      primaryCtaLabel = `Run Remaining (${batchSummary.pendingForMode})`;
    } else if (batchSummary.pendingForMode === 0) {
      primaryCtaLabel =
        mode === 'transcribe'
          ? `Re-transcribe All (${queue.length})`
          : `Re-run All (${queue.length})`;
    } else {
      primaryCtaLabel =
        mode === 'transcribe'
          ? `Transcribe All (${queue.length})`
          : `Run Utility (${queue.length})`;
    }
  } else {
    primaryCtaLabel = mode === 'transcribe' ? 'Transcribe' : 'Run Utility';
  }

  const renderToolNavButtons = (compact = false) => (
    <>
      {ALL_TOOLS.map((tool) => {
        const active = view === 'studio' && mode === tool.id;
        return (
          <button
            key={tool.id}
            type="button"
            data-active={active ? 'true' : undefined}
            aria-current={active ? 'page' : undefined}
            title={tool.label}
            onClick={() => selectTool(tool.id)}
            className={`model-mark-btn relative flex flex-col items-center justify-center gap-1 rounded-md transition-colors whitespace-nowrap ${
              compact ? 'px-1 py-1.5 flex-1 min-w-0' : 'px-3 py-1.5 min-w-[68px] shrink-0'
            } ${
              active
                ? 'text-[var(--ink)] font-semibold'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <ModelIcon
              mode={tool.id}
              className={`w-6 h-4 ${active ? 'text-[var(--accent)]' : 'text-current'}`}
            />
            <span className={`${compact ? 'text-[10px]' : 'text-[11px]'} leading-none`}>
              {tool.shortLabel}
            </span>
            {active && (
              <span
                aria-hidden="true"
                className="swiss-nav-indicator absolute bottom-0 left-2 right-2 h-[2px] bg-[var(--accent)]"
              />
            )}
          </button>
        );
      })}

      <span
        aria-hidden="true"
        className={`h-6 w-px bg-[var(--border)] shrink-0 ${compact ? 'mx-0.5' : 'mx-1'}`}
      />

      <button
        type="button"
        aria-current={view === 'history' ? 'page' : undefined}
        onClick={() => setView('history')}
        className={`swiss-btn relative flex flex-col items-center justify-center gap-1 rounded transition-colors whitespace-nowrap cursor-pointer ${
          compact ? 'px-1 py-1.5 shrink-0' : 'px-3 py-1.5 min-w-[74px] shrink-0'
        } ${
          view === 'history'
            ? 'text-[var(--ink)] font-semibold'
            : 'text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]'
        }`}
      >
        <History
          className={`w-4 h-4 ${view === 'history' ? 'text-[var(--accent)]' : 'text-current'}`}
          strokeWidth={1.6}
          aria-hidden="true"
        />
        <span className={`${compact ? 'text-[10px]' : 'text-[11px]'} leading-none tabular-nums`}>
          History ({history.length})
        </span>
        {view === 'history' && (
          <span
            aria-hidden="true"
            className="swiss-nav-indicator absolute bottom-0 left-2 right-2 h-[2px] bg-[var(--accent)]"
          />
        )}
      </button>
    </>
  );

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)] transition-colors duration-150">
      <header ref={headerRef} className="sticky top-0 z-30 bg-[var(--canvas)]/95 backdrop-blur-sm border-b border-[var(--border)]">
        <div className="max-w-[1440px] mx-auto px-3 min-[400px]:px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <a
            href="#studio"
            onClick={(e) => {
              e.preventDefault();
              setView('studio');
            }}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 group"
          >
            <AppBrandIcon className="w-8 h-8" />
            <span className="max-[349px]:sr-only font-display text-sm sm:text-base font-semibold tracking-tight text-[var(--ink)]">
              Speechdesk
            </span>
          </a>

          <nav aria-label="Tools" className="hidden lg:flex items-center gap-1">
            {renderToolNavButtons(false)}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isRunning && (
              <div
                role="region"
                aria-label="Active job progress"
                className="hidden xl:flex items-center gap-2 px-2.5 py-1.5 rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] text-xs font-mono-nums"
              >
                <span className="font-sans font-medium text-[var(--ink)] max-w-[130px] truncate">
                  {activeRunLabel || 'Processing'}
                </span>
                {progressPct !== null && (
                  <span className="text-[var(--accent)] font-semibold">{progressPct}%</span>
                )}
                <button
                  type="button"
                  onClick={handleCancel}
                  aria-label="Cancel active job"
                  className="p-0.5 text-[var(--ink-secondary)] hover:text-[var(--ink)] rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                </button>
              </div>
            )}

            <PWAInstallButton />

            {notifyPermission !== 'unsupported' && (() => {
              const alertsActive = notifyEnabled && notifyPermission === 'granted';
              return (
                <button
                  type="button"
                  aria-pressed={alertsActive}
                  disabled={notifyPermission === 'denied'}
                  onClick={handleToggleNotifications}
                  aria-label={
                    notifyPermission === 'denied'
                      ? 'System notifications blocked'
                      : alertsActive
                        ? 'Disable system notifications'
                        : 'Enable system notifications'
                  }
                  title={
                    notifyPermission === 'denied'
                      ? 'Notifications blocked in browser settings'
                      : alertsActive
                        ? 'System notifications on'
                        : notifyPermission === 'granted'
                          ? 'System notifications off'
                          : 'Enable system notifications'
                  }
                  className={`swiss-btn w-9 h-9 inline-flex items-center justify-center rounded border shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                    alertsActive
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--surface-hover)]'
                      : 'border-[var(--border-strong)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  {alertsActive ? (
                    <Bell className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
                  ) : (
                    <BellOff className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
                  )}
                </button>
              );
            })()}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
              className="swiss-btn w-9 h-9 inline-flex items-center justify-center rounded border border-[var(--border-strong)] bg-transparent hover:bg-[var(--surface-hover)] text-[var(--ink)] shrink-0 cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setCacheModalOpen(true)}
              aria-label={`Manage cached models (${storageMB} MB)`}
              className="swiss-btn h-9 min-w-9 px-2.5 sm:px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--ink)] bg-transparent hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded whitespace-nowrap shrink-0 font-mono-nums cursor-pointer"
            >
              <HardDrive className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.6} aria-hidden="true" />
              <span className="hidden sm:inline lg:max-xl:hidden">Cache ·</span>
              <span className="hidden min-[440px]:inline">{storageMB} MB</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Settings"
              className="swiss-btn w-9 h-9 inline-flex items-center justify-center rounded border border-[var(--border-strong)] bg-transparent hover:bg-[var(--surface-hover)] text-[var(--ink)] shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>
        </div>

        <nav
          aria-label="Tools mobile"
          className="lg:hidden border-t border-[var(--border)] bg-[var(--surface)] overflow-x-auto"
        >
          <div className="flex items-center justify-between gap-0.5 px-1.5 py-1 w-full">
            {renderToolNavButtons(true)}
          </div>
        </nav>

        {isRunning && (
          <div className="border-t border-[var(--border)] bg-[var(--surface-muted)]">
            <div className="xl:hidden max-w-[1440px] mx-auto px-4 sm:px-6 py-1.5 flex items-center justify-between gap-3">
              <div className="min-w-0 flex items-center gap-2 text-xs font-mono-nums">
                <span className="font-sans font-medium text-[var(--ink)] shrink-0">
                  {activeRunLabel || 'Processing'}
                </span>
                {statusText && (
                  <span className="text-[var(--ink-muted)] truncate">{statusText}</span>
                )}
                {progressPct !== null && (
                  <span className="text-[var(--accent)] font-semibold shrink-0">
                    {progressPct}%
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleCancel}
                className="px-2 py-0.5 text-xs font-medium text-[var(--ink)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
            </div>
            {progressPct !== null && (
              <div className="w-full h-[2px] bg-[var(--border)]">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-200"
                  style={{width: `${Math.max(3, Math.min(100, progressPct))}%`}}
                />
              </div>
            )}
          </div>
        )}
      </header>

      <main
        id="studio"
        className={
          view === 'history'
            ? 'max-w-4xl mx-auto px-4 sm:px-6 py-6'
            : 'max-w-[1440px] mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-[minmax(340px,36%)_1fr] gap-6 lg:gap-7 items-start'
        }
      >
        {view !== 'history' && (
          <ErrorBoundary scope="controls">
            <ControlPanel
              profile={runProfile}
            queue={queue}
            batchSummary={batchSummary}
            singleItem={singleItem}
            singleFile={singleFile}
            activeQueueId={activeQueueId}
            isDragging={isDragging}
            setIsDragging={setIsDragging}
            mode={mode}
            activeTool={activeTool}
            standaloneUtilities={STANDALONE_UTILITIES}
            engine={engine}
            setEngine={setEngine}
            whisperSize={whisperSize}
            setWhisperSize={setWhisperSize}
            whisperLanguage={whisperLanguage}
            setWhisperLanguage={setWhisperLanguage}
            timestampGranularity={timestampGranularity}
            setTimestampGranularity={setTimestampGranularity}
            lufsPreset={lufsPreset}
            setLufsPreset={setLufsPreset}
            uhmBias={uhmBias}
            setUhmBias={setUhmBias}
            minSpeakerShare={minSpeakerShare}
            setMinSpeakerShare={setMinSpeakerShare}
            selectedPresetId={selectedPresetId}
            setSelectedPresetId={setSelectedPresetId}
            hideEnhanceTip={hideEnhanceTip}
            onDismissEnhanceTip={dismissEnhanceTip}
            isRunning={isRunning}
            statusText={statusText}
            progressPct={progressPct}
            errorText={errorText}
            primaryCtaLabel={primaryCtaLabel}
              canStart={canStart}
              result={result && result.mode === mode ? result : null}
              hasChainSteps={hasChainSteps}
            combinedTranscript={combinedTranscript}
            activeAudioSrc={activeAudioSrc}
            originalAudioUrl={originalAudioUrl}
            abTrack={abTrack}
            onSwitchAbTrack={handleSwitchAbTrack}
            isVideoPreviewAvailable={isVideoPreviewAvailable}
            currentTimeSec={currentTimeSec}
            audioDurationSec={audioDurationSec}
            mediaRef={mediaRef}
            fileInputRef={fileInputRef}
            onLoadedMetadata={setAudioDurationSec}
            onTimeUpdate={setCurrentTimeSec}
            onSeeked={setCurrentTimeSec}
            onSeek={handleSeek}
            onRun={() => {
              if (notifyEnabled && getNotificationPermission() === 'default') {
                void requestNotificationPermission().then((nextPerm) => {
                  setNotifyPermission(nextPerm);
                  setNotifyEnabled(nextPerm === 'granted');
                });
              }
              void handleRun();
            }}
            onCancel={handleCancel}
            onSelectTool={selectTool}
            onAddFiles={handleAddFiles}
            onReplaceSingleFile={handleReplaceSingleFile}
            onLoadSample={handleLoadSample}
            onClearQueue={handleClearQueue}
            onSelectQueueItem={handleSelectQueueItem}
            onRemoveQueueItem={handleRemoveQueueItem}
            onReorderQueue={handleReorderQueue}
            onChangeItemLanguage={handleChangeItemLanguage}
            onRetryFailed={handleRetryFailed}
            onChainBatch={handleChainBatch}
            onResetToOriginal={handleResetToOriginal}
            onDownloadCombinedTxt={handleDownloadCombinedTxt}
            onDownloadBatchZip={handleDownloadBatchZip}
          />
          </ErrorBoundary>
        )}

        <section className="min-h-[420px] lg:min-h-[calc(100vh-112px)] space-y-5 lg:pl-1">
          <ErrorBoundary scope="results panel">
            {view === 'history' ? (
              <HistoryPanel
                items={history}
                activeId={result?.id}
                onOpen={handleOpenHistory}
                onDelete={handleDeleteHistory}
                onBackToStudio={() => setView('studio')}
              />
            ) : (
              <>
                <div className="border-b border-[var(--border)] pb-4">
                  {mode === 'transcribe' ? (
                    <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--ink)]">
                      {activeTool.label}
                    </h1>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      <ModelHeaderWordmark mode={mode} />
                      <h1 className="text-sm font-medium text-[var(--ink-secondary)]">
                        {activeTool.label}
                      </h1>
                    </div>
                  )}
                  <p
                    className={`text-sm text-[var(--ink-muted)] ${mode === 'transcribe' ? 'mt-1' : 'mt-2'}`}
                  >
                    {activeTool.description}
                  </p>
                </div>

                {result && result.mode === mode ? (
                  <ResultPanel
                    result={result}
                    currentTimeSec={currentTimeSec}
                    canContinueAudio={canContinueAudio}
                    exportFormat={settings.exportFormat}
                    subtitleWrap={subtitleWrap}
                    onChangeSubtitleWrap={setSubtitleWrap}
                    canUndo={canUndo}
                    canRedo={canRedo}
                    onUndo={handleUndo}
                    onRedo={handleRedo}
                    onContinueIn={handleContinueIn}
                    onUpdateWords={handleUpdateWords}
                    onUpdateSpeakerNames={handleUpdateSpeakerNames}
                    onToggleFiller={handleToggleFiller}
                    onSetAllFillers={handleSetAllFillers}
                    onDownloadText={downloadText}
                    onDownloadBlob={downloadBlob}
                    onSeek={handleSeek}
                  />
                ) : (
                  <div className="py-16 sm:py-24 flex flex-col items-center justify-center text-center space-y-3">
                    <div className="w-12 h-12 rounded-xl bg-[var(--surface-muted)] border border-[var(--border)] flex items-center justify-center text-[var(--ink-muted)]">
                      <ModelIcon mode={mode} className="w-7 h-5" />
                    </div>
                    <h2 className="text-base font-semibold text-[var(--ink)]">
                      {queue.length > 0 ? `Ready to run` : 'Drop a file to start'}
                    </h2>
                    <p className="text-sm text-[var(--ink-muted)] max-w-xs leading-relaxed">
                      {queue.length > 0
                        ? 'Run from the left panel.'
                        : 'Audio or video stays local in your browser.'}
                    </p>
                    {queue.length === 0 && (
                      <button
                        type="button"
                        onClick={handleLoadSample}
                        className="mt-1 px-3.5 py-2 text-xs font-medium text-[var(--ink)] bg-[var(--surface-muted)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md transition-colors"
                      >
                        Load 2s sample
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </ErrorBoundary>
        </section>
      </main>

      <CacheManagerModal
        open={cacheModalOpen}
        totalStorageMB={storageMB}
        onClose={() => setCacheModalOpen(false)}
        onCacheChanged={refreshStorageAndHistory}
        onClearAll={handleClearAllCache}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        subtitleWrap={subtitleWrap}
        onChange={handleChangeSettings}
        onChangeSubtitleWrap={setSubtitleWrap}
        onClose={() => setSettingsOpen(false)}
      />

      <OfflineIndicator />
    </div>
  );
}
