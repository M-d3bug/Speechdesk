import {useEffect, useRef, useState} from 'react';
import {
  disposeWarmAntModel,
  disposeWarmWorkers,
  runAudioJob,
  type PredecodedPcm16k,
} from '../services/pipeline';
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
  computeStageWorkflowProgress,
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
      const pcm16kMap = new Map<string, PredecodedPcm16k>();

      try {
        if (preset) {
          const totalSteps = preset.steps.length;
          const workingItems = new Map<string, BatchQueueItem>();
          const itemEngines = new Map<string, EngineChoice>();
          const itemLanguages = new Map<string, string>();
          const lastResults = new Map<string, PipelineResult>();
          const failedIds = new Set<string>();

          for (const item of targets) {
            workingItems.set(item.id, item);
            itemEngines.set(item.id, engine);
            itemLanguages.set(item.id, whisperLanguage);
          }

          setStatusText(
            formatWorkflowStatus(
              preset.steps[0],
              0,
              totalSteps,
              0,
              targets.length,
              targets[0].file.name,
              'Preparing...',
            ),
          );
          setProgressPct(computeStageWorkflowProgress(0, totalSteps, 0, targets.length, 4));
          setQueue((prev) =>
            prev.map((it) =>
              workingItems.has(it.id)
                ? {
                    ...it,
                    status: 'queued',
                    statusText: `Step 1/${totalSteps} (${WORKFLOW_STEP_LABELS[preset.steps[0]]})...`,
                    progressPct: 0,
                    error: undefined,
                  }
                : it,
            ),
          );

          for (let sIdx = 0; sIdx < totalSteps; sIdx++) {
            const stepMode = preset.steps[sIdx];
            const isLastStep = sIdx === totalSteps - 1;
            const activeItems = targets.filter((t) => !failedIds.has(t.id));
            if (activeItems.length === 0) break;

            for (let fIdx = 0; fIdx < activeItems.length; fIdx++) {
              if (controller.signal.aborted) {
                throw new DOMException('Cancelled', 'AbortError');
              }
              const baseItem = activeItems[fIdx];
              let workingItem = workingItems.get(baseItem.id) ?? baseItem;
              const stepEngine = itemEngines.get(baseItem.id) ?? engine;
              const stepLanguage = itemLanguages.get(baseItem.id) ?? whisperLanguage;
              const stepLangForFile =
                stepMode === 'transcribe' && baseItem.languageOverride
                  ? baseItem.languageOverride
                  : stepLanguage;
              const keepAntWarm = stepMode !== 'transcribe' && fIdx < activeItems.length - 1;

              setQueue((prev) =>
                prev.map((it) =>
                  it.id === baseItem.id
                    ? {
                        ...it,
                        status: 'running',
                        statusText: `Step ${sIdx + 1}/${totalSteps} (${WORKFLOW_STEP_LABELS[stepMode]})...`,
                        progressPct: Math.max(4, Math.round((sIdx / totalSteps) * 100)),
                        error: undefined,
                      }
                    : it,
                ),
              );

              try {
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
                  predecodedPcm16k: stepMode === 'clear' ? undefined : pcm16kMap.get(baseItem.id),
                  onPcm16kReady:
                    isLastStep || (stepMode !== 'clear' && stepMode !== 'uhm')
                      ? undefined
                      : (pcm) => {
                          pcm16kMap.set(baseItem.id, pcm);
                        },
                  keepAntWarm,
                  onProgress: ({text, percent}) => {
                    const statusLabel = formatWorkflowStatus(
                      stepMode,
                      sIdx,
                      totalSteps,
                      fIdx,
                      activeItems.length,
                      baseItem.file.name,
                      text,
                    );
                    setStatusText(statusLabel);
                    const overall = computeStageWorkflowProgress(
                      sIdx,
                      totalSteps,
                      fIdx,
                      activeItems.length,
                      percent,
                    );
                    setProgressPct(overall);
                    setQueue((prev) =>
                      prev.map((it) =>
                        it.id === baseItem.id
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

                lastResults.set(baseItem.id, stepRes);
                const langResolved = resolveWorkflowLanguage(stepMode, stepRes, stepLanguage);
                if (langResolved.useWhisper) {
                  itemEngines.set(baseItem.id, 'whisper');
                  itemLanguages.set(baseItem.id, langResolved.language);
                  if (!isBatch) {
                    setEngine('whisper');
                    setWhisperLanguage(langResolved.language);
                  }
                }

                if (!isLastStep) {
                  workingItem = applyStepHandoff(workingItem, stepMode, stepRes);
                  workingItems.set(baseItem.id, workingItem);
                  setQueue((prev) =>
                    prev.map((it) =>
                      it.id === baseItem.id
                        ? {
                            ...it,
                            file: workingItem.file,
                            originalFile: workingItem.originalFile,
                            chainSteps: workingItem.chainSteps,
                            carriedSpeakerTurns: workingItem.carriedSpeakerTurns,
                            carriedSpeakerNames: workingItem.carriedSpeakerNames,
                            status: 'queued',
                            statusText: `Ready for step ${sIdx + 2}/${totalSteps} (${WORKFLOW_STEP_LABELS[preset.steps[sIdx + 1]]})`,
                            progressPct: Math.round(((sIdx + 1) / totalSteps) * 100),
                          }
                        : it,
                    ),
                  );
                  if (!userPinnedRef.current && stepRes.outputWavBlob && !isBatch) {
                    updateAudioPreview(workingItem.file);
                  }
                } else {
                  pcm16kMap.delete(baseItem.id);
                  completedCount++;
                  setQueue((prev) =>
                    prev.map((it) =>
                      it.id === baseItem.id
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
                            result: stepRes,
                            error: undefined,
                          }
                        : it,
                    ),
                  );

                  if (!userPinnedRef.current) {
                    setResult(stepRes);
                    setActiveQueueId(baseItem.id);
                    updateAudioPreview(
                      stepRes.outputWavBlob ?? workingItem.file,
                      workingItem.originalFile ?? baseItem.originalFile ?? baseItem.file,
                    );
                  }
                }

                await refreshStorageAndHistory();
              } catch (err) {
                if (err instanceof DOMException && err.name === 'AbortError') {
                  throw err;
                }
                failedIds.add(baseItem.id);
                pcm16kMap.delete(baseItem.id);
                failedCount++;
                const message = err instanceof Error ? err.message : String(err);
                setQueue((prev) =>
                  prev.map((it) =>
                    it.id === baseItem.id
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

            if (stepMode !== 'transcribe') {
              disposeWarmAntModel();
            }
          }
        } else {
          for (let idx = 0; idx < targets.length; idx++) {
            const current = targets[idx];
            if (controller.signal.aborted) {
              throw new DOMException('Cancelled', 'AbortError');
            }

            const itemPrefix = isBatch
              ? `[${idx + 1}/${targets.length}] ${current.file.name} · `
              : '';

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
                keepAntWarm: mode !== 'transcribe' && idx < targets.length - 1,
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
        }
      } finally {
        pcm16kMap.clear();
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
