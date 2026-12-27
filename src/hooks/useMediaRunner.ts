import {useEffect, useRef, useState} from 'react';
import {saveResultToHistory} from '../services/cache';
import {startKeepAlive} from '../services/keepAlive';
import {
  disposeWarmAntModelAsync,
  disposeWarmWorkersAsync,
  runAudioJob,
  type PredecodedPcm16k,
} from '../services/pipeline';
import type {
  AppMode,
  BatchQueueItem,
  DeviceProfile,
  EngineChoice,
  PipelineResult,
  TimestampGranularity,
  WhisperSize,
} from '../types';
import type {CompletionNotificationInput, StageTiming} from '../utils/notifications';
import {fileUnderRecording} from '../utils/recordings';
import type {AppSettings} from '../utils/settings';
import {
  WORKFLOW_STEP_LABELS,
  applyStepHandoff,
  computeStepProgress,
  resolveWorkflowLanguage,
} from '../utils/workflows';

export interface RunRequest {
  /** The recordings to work on. The others in the queue are left as they are. */
  ids: string[];
  /** Done in this order. The last step gives the result. */
  steps: AppMode[];
}

interface UseMediaRunnerArgs {
  queue: BatchQueueItem[];
  setQueue: React.Dispatch<React.SetStateAction<BatchQueueItem[]>>;
  engine: EngineChoice;
  whisperSize: WhisperSize;
  whisperLanguage: string;
  timestampGranularity: TimestampGranularity;
  profile: DeviceProfile;
  settings: AppSettings;
  /** After every step, with the recording as it was before that step. */
  onStepDone: (item: BatchQueueItem, result: PipelineResult) => void;
  onItemDone: (item: BatchQueueItem) => void;
  refreshStorageAndHistory: () => Promise<void>;
  onJobComplete: (info: CompletionNotificationInput) => void;
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function useMediaRunner({
  queue,
  setQueue,
  engine,
  whisperSize,
  whisperLanguage,
  timestampGranularity,
  profile,
  settings,
  onStepDone,
  onItemDone,
  refreshStorageAndHistory,
  onJobComplete,
}: UseMediaRunnerArgs) {
  const [isRunning, setIsRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const patchItem = (id: string, patch: Partial<BatchQueueItem>) =>
    setQueue((prev) => prev.map((it) => (it.id === id ? {...it, ...patch} : it)));

  const handleRun = async ({ids, steps}: RunRequest) => {
    const targets = queue
      .filter((item) => ids.includes(item.id))
      .map(
        (item): BatchQueueItem => ({
          ...item,
          status: 'queued',
          statusText: 'Queued',
          progressPct: null,
          error: undefined,
          result: undefined,
        }),
      );
    if (targets.length === 0) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const stopKeepAlive = startKeepAlive({
      screen: settings.keepScreenOn,
      background: settings.runWithScreenOff,
    });
    const {keepModelLoaded} = settings;
    setIsRunning(true);

    const targetById = new Map(targets.map((item) => [item.id, item]));
    setQueue((prev) => prev.map((it) => targetById.get(it.id) ?? it));

    const totalSteps = steps.length;
    const startedAt = performance.now();
    const stageTimings: StageTiming[] = [];
    const pcm16kMap = new Map<string, PredecodedPcm16k>();
    const workingItems = new Map(targetById);
    const processedWavs = new Map<string, {blob: Blob; measuredLUFS?: number | null}>();
    const detectedLanguages = new Map<string, string>();
    const failedIds = new Set<string>();
    let lastError = '';
    let cancelled = false;

    // Each step runs over the whole batch before the next one starts, so every model loads only once.
    try {
      for (const [sIdx, step] of steps.entries()) {
        const isLastStep = sIdx === totalSteps - 1;
        const stageStartedAt = performance.now();
        const activeItems = targets.filter((t) => !failedIds.has(t.id));
        if (activeItems.length === 0) break;

        for (const [fIdx, target] of activeItems.entries()) {
          if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          const {id} = target;
          const item = workingItems.get(id)!;
          const detected = detectedLanguages.get(id);
          const stepEngine = detected ? 'whisper' : engine;

          patchItem(id, {
            status: 'running',
            runningStep: step,
            statusText: 'Preparing...',
            progressPct: computeStepProgress(sIdx, totalSteps),
          });

          try {
            const made = await runAudioJob(item.file, {
              mode: step,
              engine: stepEngine,
              whisperSize,
              whisperLanguage: target.languageOverride ?? detected ?? whisperLanguage,
              timestampGranularity,
              lufsPreset: settings.lufsPreset,
              uhmBias: settings.uhmBias,
              minSpeakerShare: settings.minSpeakerShare,
              speakerTurns: item.carriedSpeakerTurns,
              speakerNames: item.carriedSpeakerNames,
              profile,
              signal: controller.signal,
              predecodedPcm16k: step === 'clear' ? undefined : pcm16kMap.get(id),
              onPcm16kReady:
                isLastStep || (step !== 'clear' && step !== 'uhm')
                  ? undefined
                  : (pcm) => {
                      pcm16kMap.set(id, pcm);
                    },
              keepAntWarm:
                (step !== 'transcribe' || stepEngine === 'voz') &&
                (keepModelLoaded || fIdx < activeItems.length - 1),
              onProgress: ({text, percent}) =>
                patchItem(id, {
                  statusText: text,
                  ...(typeof percent === 'number' && {
                    progressPct: computeStepProgress(sIdx, totalSteps, percent),
                  }),
                }),
            });

            const res: PipelineResult = {...fileUnderRecording(made, item), cuts: item.carriedCuts};
            const carried = processedWavs.get(id);
            const result: PipelineResult =
              !res.outputWavBlob && carried
                ? {
                    ...res,
                    outputWavBlob: carried.blob,
                    measuredLUFS: res.measuredLUFS ?? carried.measuredLUFS ?? null,
                  }
                : res;
            await saveResultToHistory(result);
            await refreshStorageAndHistory();
            onStepDone(item, result);

            if (isLastStep) {
              pcm16kMap.delete(id);
              const done: BatchQueueItem = {
                ...item,
                status: 'done',
                statusText: 'Done',
                progressPct: 100,
                error: undefined,
                result,
              };
              patchItem(id, {...done, runningStep: undefined});
              onItemDone(done);
            } else {
              if (res.outputWavBlob) {
                processedWavs.set(id, {
                  blob: res.outputWavBlob,
                  measuredLUFS: res.measuredLUFS ?? processedWavs.get(id)?.measuredLUFS ?? null,
                });
              }
              const lang = resolveWorkflowLanguage(step, res, whisperLanguage);
              if (lang.useWhisper) detectedLanguages.set(id, lang.language);
              const next = {...applyStepHandoff(item, step, res), result: undefined};
              workingItems.set(id, next);
              patchItem(id, {
                file: next.file,
                originalFile: next.originalFile,
                chainSteps: next.chainSteps,
                carriedSpeakerTurns: next.carriedSpeakerTurns,
                carriedCuts: next.carriedCuts,
                status: 'queued',
                statusText: 'Queued',
                runningStep: undefined,
                progressPct: computeStepProgress(sIdx + 1, totalSteps),
              });
            }
          } catch (err) {
            if (isAbort(err)) throw err;
            failedIds.add(id);
            pcm16kMap.delete(id);
            lastError = messageOf(err);
            // Back to the recording it started from, so trying again does not repeat finished steps on top
            const failed: BatchQueueItem = {...target, status: 'error', error: lastError};
            setQueue((prev) => prev.map((it) => (it.id === id ? failed : it)));
          }
        }

        stageTimings.push({mode: step, ms: Math.round(performance.now() - stageStartedAt)});
        if (!isLastStep) await disposeWarmAntModelAsync();
      }
    } catch (err) {
      cancelled = isAbort(err);
      lastError = messageOf(err);
      setQueue((prev) =>
        prev.map((it) => {
          const target = targetById.get(it.id);
          if (!target || (it.status !== 'running' && it.status !== 'queued')) return it;
          return cancelled
            ? {...target, status: 'cancelled'}
            : {...target, status: 'error', error: lastError};
        }),
      );
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      // Release the models before announcing the end, so a click on the notification finds a quiet page.
      if (!keepModelLoaded) await disposeWarmWorkersAsync();
      stopKeepAlive();
      setIsRunning(false);
    }

    if (cancelled) return;
    const failedCount = failedIds.size;
    onJobComplete({
      ok: failedCount < targets.length,
      label: WORKFLOW_STEP_LABELS[steps[totalSteps - 1]],
      completedCount: targets.length - failedCount,
      failedCount,
      isBatch: targets.length > 1,
      elapsedMs: Math.round(performance.now() - startedAt),
      stageTimings: totalSteps > 1 ? stageTimings : undefined,
      errorMessage: lastError || undefined,
    });
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  return {isRunning, handleRun, handleCancel};
}
