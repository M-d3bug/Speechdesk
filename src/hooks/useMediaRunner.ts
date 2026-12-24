import {useEffect, useRef, useState} from 'react';
import {disposeWarmWorkers, runAudioJob} from '../services/pipeline';
import type {
  AppMode,
  BatchQueueItem,
  DeviceProfile,
  EngineChoice,
  LufsPreset,
  PipelineResult,
  TimestampGranularity,
  UhmBias,
  WhisperSize,
} from '../types';
import {
  markRemainingQueuedAsCancelled,
  prepareQueueForRun,
  summarizeBatch,
} from '../utils/batchQueue';
import {
  WORKFLOW_STEP_LABELS,
  applyStepHandoff,
  computeWorkflowProgress,
  formatWorkflowStatus,
  getWorkflowPresetById,
  resolveWorkflowLanguage,
} from '../utils/workflows';

interface UseMediaRunnerArgs {
  queue: BatchQueueItem[];
  setQueue: React.Dispatch<React.SetStateAction<BatchQueueItem[]>>;
  mode: AppMode;
  activeToolLabel: string;
  engine: EngineChoice;
  setEngine: (engine: EngineChoice) => void;
  whisperSize: WhisperSize;
  whisperLanguage: string;
  setWhisperLanguage: (lang: string) => void;
  timestampGranularity: TimestampGranularity;
  lufsPreset: LufsPreset;
  uhmBias: UhmBias;
  minSpeakerShare: number;
  selectedPresetId: string | null;
  profile: DeviceProfile;
  userPinnedRef: React.MutableRefObject<boolean>;
  setResult: React.Dispatch<React.SetStateAction<PipelineResult | null>>;
  setActiveQueueId: React.Dispatch<React.SetStateAction<string | null>>;
  updateAudioPreview: (source?: Blob | File | null, originalSource?: Blob | File | null) => void;
  refreshStorageAndHistory: () => Promise<void>;
}

export function useMediaRunner({
  queue,
  setQueue,
  mode,
  activeToolLabel,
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
  profile,
  userPinnedRef,
  setResult,
  setActiveQueueId,
  updateAudioPreview,
  refreshStorageAndHistory,
}: UseMediaRunnerArgs) {
  const [isRunning, setIsRunning] = useState(false);
  const [activeRunLabel, setActiveRunLabel] = useState('');
  const [statusText, setStatusText] = useState('');
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const [errorText, setErrorText] = useState('');

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleRun = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setErrorText('');
    userPinnedRef.current = false;

    try {
      if (queue.length === 0) return;

      const preset = mode === 'transcribe' ? getWorkflowPresetById(selectedPresetId) : null;
      setActiveRunLabel(preset ? preset.label : activeToolLabel);
      const preSummary = summarizeBatch(queue, mode);
      const isBatch = queue.length > 1;
      const forceRerunAll = Boolean(preset) || !isBatch || preSummary.pendingForMode === 0;
      const prepared = prepareQueueForRun(queue, mode, forceRerunAll);
      setQueue(prepared);

      const targets = prepared.filter((item) => item.status === 'queued');
      if (targets.length === 0) return;

      let completedCount = 0;
      let failedCount = 0;

      for (let idx = 0; idx < targets.length; idx++) {
        const current = targets[idx];
        if (controller.signal.aborted) {
          throw new DOMException('Cancelled', 'AbortError');
        }

        const itemPrefix = isBatch ? `[${idx + 1}/${targets.length}] ${current.file.name} · ` : '';

        if (preset) {
          const totalSteps = preset.steps.length;
          let workingItem: BatchQueueItem = current;
          let stepEngine: EngineChoice = engine;
          let stepLanguage: string = whisperLanguage;
          let lastResult: PipelineResult | null = null;

          setStatusText(
            formatWorkflowStatus(
              preset.steps[0],
              0,
              totalSteps,
              idx,
              targets.length,
              current.file.name,
              'Preparing...',
            ),
          );
          setProgressPct(computeWorkflowProgress(0, totalSteps, idx, targets.length, 4));
          setQueue((prev) =>
            prev.map((it) =>
              it.id === current.id
                ? {
                    ...it,
                    status: 'running',
                    statusText: `Step 1/${totalSteps} (${WORKFLOW_STEP_LABELS[preset.steps[0]]})...`,
                    progressPct: 4,
                    error: undefined,
                  }
                : it,
            ),
          );

          try {
            for (let sIdx = 0; sIdx < totalSteps; sIdx++) {
              if (controller.signal.aborted) {
                throw new DOMException('Cancelled', 'AbortError');
              }
              const stepMode = preset.steps[sIdx];
              const stepLangForFile =
                stepMode === 'transcribe' && current.languageOverride
                  ? current.languageOverride
                  : stepLanguage;
              const stepRes = await runAudioJob(workingItem.file, {
                mode: stepMode,
                engine: stepEngine,
                whisperSize,
                whisperLanguage: stepLangForFile,
                timestampGranularity,
                lufsPreset,
                uhmBias,
                minSpeakerShare,
                speakerTurns: workingItem.carriedSpeakerTurns,
                speakerNames: workingItem.carriedSpeakerNames,
                profile,
                signal: controller.signal,
                onProgress: ({text, percent}) => {
                  const statusLabel = formatWorkflowStatus(
                    stepMode,
                    sIdx,
                    totalSteps,
                    idx,
                    targets.length,
                    current.file.name,
                    text,
                  );
                  setStatusText(statusLabel);
                  const overall = computeWorkflowProgress(
                    sIdx,
                    totalSteps,
                    idx,
                    targets.length,
                    percent,
                  );
                  setProgressPct(overall);
                  setQueue((prev) =>
                    prev.map((it) =>
                      it.id === current.id
                        ? {
                            ...it,
                            statusText: `Step ${sIdx + 1}/${totalSteps} (${WORKFLOW_STEP_LABELS[stepMode]}) · ${text}`,
                            progressPct: Math.round(
                              ((sIdx + Math.max(0, percent ?? 0) / 100) / totalSteps) * 100,
                            ),
                          }
                        : it,
                    ),
                  );
                },
              });

              lastResult = stepRes;
              const langResolved = resolveWorkflowLanguage(stepMode, stepRes, stepLanguage);
              if (langResolved.useWhisper) {
                stepEngine = 'whisper';
                stepLanguage = langResolved.language;
                setEngine('whisper');
                setWhisperLanguage(langResolved.language);
              }

              if (sIdx < totalSteps - 1) {
                workingItem = applyStepHandoff(workingItem, stepMode, stepRes);
                setQueue((prev) =>
                  prev.map((it) =>
                    it.id === current.id
                      ? {
                          ...it,
                          file: workingItem.file,
                          originalFile: workingItem.originalFile,
                          chainSteps: workingItem.chainSteps,
                          carriedSpeakerTurns: workingItem.carriedSpeakerTurns,
                          carriedSpeakerNames: workingItem.carriedSpeakerNames,
                        }
                      : it,
                  ),
                );
                if (!userPinnedRef.current && stepRes.outputWavBlob) {
                  updateAudioPreview(workingItem.file);
                }
              }

              await refreshStorageAndHistory();
            }

            if (lastResult) {
              completedCount++;
              setQueue((prev) =>
                prev.map((it) =>
                  it.id === current.id
                    ? {
                        ...it,
                        file: workingItem.file,
                        originalFile: workingItem.originalFile,
                        chainSteps: workingItem.chainSteps,
                        carriedSpeakerTurns: workingItem.carriedSpeakerTurns,
                        carriedSpeakerNames: workingItem.carriedSpeakerNames,
                        status: 'done',
                        statusText: `Done (${preset.label})`,
                        progressPct: 100,
                        result: lastResult!,
                        error: undefined,
                      }
                    : it,
                ),
              );

              if (!userPinnedRef.current) {
                setResult(lastResult);
                setActiveQueueId(current.id);
                updateAudioPreview(
                  lastResult.outputWavBlob ?? workingItem.file,
                  workingItem.originalFile ?? current.originalFile ?? current.file,
                );
              }
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              throw err;
            }
            failedCount++;
            const message = err instanceof Error ? err.message : String(err);
            setQueue((prev) =>
              prev.map((it) =>
                it.id === current.id
                  ? {
                      ...it,
                      status: 'error',
                      statusText: 'Failed',
                      progressPct: null,
                      error: message,
                    }
                  : it,
              ),
            );

            if (!isBatch) {
              setErrorText(message);
              setStatusText('');
              setProgressPct(null);
              return;
            }
          }
          continue;
        }

        setStatusText(`${itemPrefix}Preparing...`);
        setProgressPct(isBatch ? Math.round((idx / targets.length) * 100) : 4);

        setQueue((prev) =>
          prev.map((it) =>
            it.id === current.id
              ? {
                  ...it,
                  status: 'running',
                  statusText: 'Preparing...',
                  progressPct: 4,
                  error: undefined,
                }
              : it,
          ),
        );

        try {
          const itemLang =
            mode === 'transcribe' && current.languageOverride
              ? current.languageOverride
              : whisperLanguage;
          const res = await runAudioJob(current.file, {
            mode,
            engine,
            whisperSize,
            whisperLanguage: itemLang,
            timestampGranularity,
            lufsPreset,
            uhmBias,
            minSpeakerShare,
            speakerTurns: current.carriedSpeakerTurns,
            speakerNames: current.carriedSpeakerNames,
            profile,
            signal: controller.signal,
            onProgress: ({text, percent}) => {
              setStatusText(`${itemPrefix}${text}`);
              if (percent !== undefined) {
                const overall = isBatch
                  ? Math.round(((idx + Math.max(0, percent ?? 0) / 100) / targets.length) * 100)
                  : percent;
                setProgressPct(overall);
              }
              setQueue((prev) =>
                prev.map((it) =>
                  it.id === current.id
                    ? {
                        ...it,
                        statusText: text,
                        progressPct: percent !== undefined ? percent : it.progressPct,
                      }
                    : it,
                ),
              );
            },
          });

          completedCount++;
          setQueue((prev) =>
            prev.map((it) =>
              it.id === current.id
                ? {
                    ...it,
                    status: 'done',
                    statusText: 'Done',
                    progressPct: 100,
                    result: res,
                    error: undefined,
                  }
                : it,
            ),
          );

          if (!userPinnedRef.current) {
            setResult(res);
            setActiveQueueId(current.id);
            updateAudioPreview(
              res.outputWavBlob ?? current.file,
              res.outputWavBlob ? current.originalFile ?? current.file : current.originalFile,
            );
          }

          await refreshStorageAndHistory();
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw err;
          }
          failedCount++;
          const message = err instanceof Error ? err.message : String(err);
          setQueue((prev) =>
            prev.map((it) =>
              it.id === current.id
                ? {
                    ...it,
                    status: 'error',
                    statusText: 'Failed',
                    progressPct: null,
                    error: message,
                  }
                : it,
            ),
          );

          if (!isBatch) {
            setErrorText(message);
            setStatusText('');
            setProgressPct(null);
            return;
          }
        }
      }

      if (isBatch) {
        setProgressPct(100);
        if (failedCount > 0 && completedCount === 0) {
          setStatusText('');
          setErrorText(
            `Batch failed on all ${failedCount} file(s). Inspect errors in the queue above.`,
          );
        } else if (failedCount > 0) {
          setStatusText(`Batch finished · ${completedCount} done, ${failedCount} failed`);
        } else {
          setStatusText(`Batch finished · ${completedCount} file(s) completed`);
        }
      } else if (targets.length === 1) {
        setStatusText('Done');
        setProgressPct(100);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setQueue((prev) => markRemainingQueuedAsCancelled(prev));
        setStatusText('Cancelled');
        setProgressPct(null);
      } else {
        setErrorText(err instanceof Error ? err.message : String(err));
        setStatusText('');
        setProgressPct(null);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      // Keep workers warm across items in the same run, then release RAM/VRAM once idle.
      disposeWarmWorkers();
      setIsRunning(false);
      setActiveRunLabel('');
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  return {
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
  };
}
