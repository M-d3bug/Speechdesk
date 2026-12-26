import type {
  AppMode,
  ComputeBackend,
  DeviceProfile,
  EngineChoice,
  LufsPreset,
  PipelineResult,
  ProgressUpdate,
  SpeakerTurn,
  TimestampGranularity,
  UhmBias,
  WhisperSize,
  WordSpan,
} from '../types';
import {cutFillersFromPCM, downsampleTo16k, encodeWavBlob} from '../utils/audioMath';
import {type JobStatus, createProgressMeter} from '../utils/progress';
import {
  attachSpeakersToWords,
  buildFileCacheKey,
  chooseDirectEngine,
  resolveWhisperConfig,
  type WhisperDtypeConfig,
} from '../utils/routing';
import type {
  AntLoadParams,
  AntMode,
  AntWorkerRequest,
  AntWorkerResponse,
  AntWorkerResult,
} from '../workers/ant.worker';
import {decodeMediaToMono} from './audioDecoder';
import {requestPersistentStorage, saveResultToHistory} from './cache';
import {isMobileDevice} from './device';

export interface PredecodedPcm16k {
  samples: Float32Array;
  durationSec: number;
}

export interface RunOptions {
  mode: AppMode;
  engine: EngineChoice;
  whisperSize: WhisperSize;
  whisperLanguage: string;
  timestampGranularity: TimestampGranularity;
  lufsPreset: LufsPreset;
  uhmBias: UhmBias;
  minSpeakerShare: number;
  speakerTurns?: SpeakerTurn[];
  speakerNames?: Record<number, string>;
  profile: DeviceProfile;
  signal?: AbortSignal;
  /** Optional in-memory 16 kHz mono PCM from an earlier workflow step to skip re-decoding WAV blobs. */
  predecodedPcm16k?: PredecodedPcm16k;
  /** Optional callback receiving 16 kHz mono PCM produced by Clear or Uhm for downstream workflow steps. */
  onPcm16kReady?: (pcm: PredecodedPcm16k) => void;
  /** When true, keep the loaded Ant model warm in memory for subsequent calls in the same batch stage. */
  keepAntWarm?: boolean;
  /** False for a step whose result is only the input of the next one. */
  saveToHistory: boolean;
  onProgress: (update: ProgressUpdate) => void;
}

let warmAntWorker: Worker | null = null;
let warmPhononWorker: Worker | null = null;
let warmWhisperWorker: Worker | null = null;
let warmThreads = 0;

/** Longer than the workers themselves take at most. Ending one too early keeps its memory in use. */
const RELEASE_TIMEOUT_MS = 4000;
/** Phonon first finishes the piece it is working on, which takes a while on a slow device. */
const PHONON_RELEASE_TIMEOUT_MS = 30000;
/** Workers on their way out. The next model waits for them, so that two are never in memory together. */
let releasing: Promise<void> = Promise.resolve();

function releaseWorkerGracefully(worker: Worker | null, timeoutMs = RELEASE_TIMEOUT_MS): Promise<void> {
  if (!worker) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    worker.onmessage = (e) => {
      if (e.data?.type === 'disposed') {
        finish();
      }
    };
    worker.onerror = finish;
    try {
      worker.postMessage({type: 'dispose'});
    } catch {
      finish();
    }
  });
}

function releaseInBackground(worker: Worker | null, timeoutMs?: number) {
  const release = releaseWorkerGracefully(worker, timeoutMs);
  releasing = releasing.then(() => release);
}

export function disposeWarmAntModel(): void {
  releaseInBackground(warmAntWorker);
  warmAntWorker = null;
}

export async function disposeWarmAntModelAsync(): Promise<void> {
  const ant = warmAntWorker;
  warmAntWorker = null;
  await Promise.all([releasing, releaseWorkerGracefully(ant)]);
}

export function disposeWarmWorkers(): void {
  disposeWarmAntModel();
  releaseInBackground(warmPhononWorker);
  warmPhononWorker = null;
  releaseInBackground(warmWhisperWorker);
  warmWhisperWorker = null;
}

export async function disposeWarmWorkersAsync(): Promise<void> {
  const ant = warmAntWorker;
  const phonon = warmPhononWorker;
  const whisper = warmWhisperWorker;
  warmAntWorker = null;
  warmPhononWorker = null;
  warmWhisperWorker = null;
  await Promise.all([
    releaseWorkerGracefully(ant),
    releaseWorkerGracefully(phonon),
    releaseWorkerGracefully(whisper),
  ]);
}

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }
}

function getAntParams(profile: DeviceProfile): AntLoadParams {
  return {
    assetsUrl: new URL(`${import.meta.env.BASE_URL}ant-web/`, window.location.origin).href,
    lowMemory: profile.lowMemory,
    threads: profile.threads,
    hasWebGPU: profile.hasWebGPU,
  };
}

function logStageTiming(
  stage: string,
  profile: DeviceProfile,
  extra: {
    audioSec: number;
    loadMs: number;
    inferMs: number;
    backend?: string;
    note?: string;
  },
) {
  const inferSec = extra.inferMs / 1000;
  const rtf = inferSec > 0 ? Number((extra.audioSec / inferSec).toFixed(2)) : 0;
  console.info(
    `[Speechdesk] ${stage}: infer=${inferSec.toFixed(1)}s, load=${(extra.loadMs / 1000).toFixed(1)}s, audio=${extra.audioSec.toFixed(1)}s, rtf=${rtf}x, threads=${profile.threads}, isolated=${profile.crossOriginIsolated}, lowMemory=${profile.lowMemory}${extra.backend ? `, backend=${extra.backend}` : ''}${extra.note ? ` (${extra.note})` : ''}`,
  );
}

function toTransferableSamples(samples: Float32Array): Float32Array {
  if (samples.byteOffset === 0 && samples.byteLength === samples.buffer.byteLength) {
    return samples;
  }
  return samples.slice();
}

async function runAntWorker<T extends AntMode>(
  payload: {
    mode: T;
    samples: Float32Array;
    sampleRate: number;
    profile: DeviceProfile;
    lufsPreset?: LufsPreset;
    uhmBias?: UhmBias;
    minSpeakerShare?: number;
  },
  onProgress: (status: JobStatus) => void,
  signal?: AbortSignal,
  transferSamples = true,
): Promise<Extract<AntWorkerResult, {mode: T}>> {
  // Never keep ORT ASR workers resident alongside an Ant model.
  if (warmPhononWorker || warmWhisperWorker) {
    const phonon = warmPhononWorker;
    const whisper = warmWhisperWorker;
    warmPhononWorker = null;
    warmWhisperWorker = null;
    await Promise.all([releaseWorkerGracefully(phonon), releaseWorkerGracefully(whisper)]);
  }

  return new Promise((resolve, reject) => {
    if (!warmAntWorker) {
      warmAntWorker = new Worker(new URL('../workers/ant.worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    const worker = warmAntWorker;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
    };

    const onAbort = () => {
      cleanup();
      releaseInBackground(worker);
      if (warmAntWorker === worker) warmAntWorker = null;
      reject(new DOMException('Cancelled', 'AbortError'));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, {once: true});

    worker.onmessage = (e: MessageEvent<AntWorkerResponse>) => {
      const msg = e.data;
      if (msg.type === 'status') {
        onProgress(msg);
      } else if (msg.type === 'done') {
        cleanup();
        resolve(msg.result as Extract<AntWorkerResult, {mode: T}>);
      } else if (msg.type === 'error') {
        cleanup();
        releaseInBackground(worker);
        if (warmAntWorker === worker) warmAntWorker = null;
        reject(new Error(msg.message));
      }
    };
    worker.onerror = (err) => {
      cleanup();
      releaseInBackground(worker);
      if (warmAntWorker === worker) warmAntWorker = null;
      reject(new Error(err.message || 'Ant worker failed.'));
    };

    const samplesToSend = transferSamples
      ? toTransferableSamples(payload.samples)
      : payload.samples;
    const request: AntWorkerRequest = {
      type: 'run',
      mode: payload.mode,
      samples: samplesToSend,
      sampleRate: payload.sampleRate,
      params: getAntParams(payload.profile),
      lufsPreset: payload.lufsPreset,
      uhmBias: payload.uhmBias,
      minSpeakerShare: payload.minSpeakerShare,
    };
    if (transferSamples) {
      worker.postMessage(request, [samplesToSend.buffer]);
    } else {
      worker.postMessage(request);
    }
  });
}

const SPEED_KEY = 'speechdesk_speed_v1';
const TICK_MS = 500;
/** Phonon reports every few seconds of audio, so this long without a word means that it hangs. */
const PHONON_STALL_TICKS = (5 * 60 * 1000) / TICK_MS;

function loadSpeeds(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SPEED_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

/** Runs one job, with progress that keeps moving and is based on how fast this device was the last time. */
export async function runAudioJob(file: File | null, opts: RunOptions): Promise<PipelineResult> {
  const meter = createProgressMeter(performance.now());
  const speedKey =
    (opts.mode !== 'transcribe'
      ? opts.mode
      : opts.engine === 'whisper'
        ? `whisper-${opts.whisperSize}`
        : opts.engine) + (opts.profile.gpuShare < 1 ? `@${opts.profile.gpuShare}` : '');
  const isPhonon = opts.mode === 'transcribe' && opts.engine === 'phonon';
  const speeds = loadSpeeds();
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (opts.signal?.aborted) abort();
  opts.signal?.addEventListener('abort', abort, {once: true});

  let text = '';
  let shown = -1;
  let silentTicks = 0;
  let stalled = false;
  const show = (percent: number, nextText = text) => {
    if (percent === shown && nextText === text) return;
    shown = percent;
    text = nextText;
    opts.onProgress({text, percent});
  };
  const timer = window.setInterval(() => {
    show(meter.percentAt(performance.now()));
    if (isPhonon && ++silentTicks >= PHONON_STALL_TICKS) {
      stalled = true;
      abort();
    }
  }, TICK_MS);

  try {
    const result = await runJob(
      file,
      {...opts, signal: controller.signal},
      (status) => {
        silentTicks = 0;
        show(meter.report(status, performance.now()), status.text);
      },
      // Seconds of work for each second of audio
      (durationSec) => meter.expectRunMs(1000 + durationSec * 1000 * (speeds[speedKey] ?? (isPhonon ? 2 : 0.5))),
    );
    const runMs = meter.runMs(performance.now());
    if (runMs !== null && result.durationSec > 0) {
      const speed = Math.max(0, runMs - 1000) / 1000 / result.durationSec;
      try {
        localStorage.setItem(SPEED_KEY, JSON.stringify({...speeds, [speedKey]: Number(speed.toFixed(3))}));
      } catch {
        // Ignore storage failures
      }
    }
    return result;
  } catch (err) {
    if (stalled) throw new Error('Phonon stopped responding on this device. Try Voz or Whisper instead.');
    throw err;
  } finally {
    window.clearInterval(timer);
    opts.signal?.removeEventListener('abort', abort);
  }
}

async function runJob(
  file: File | null,
  opts: RunOptions,
  onProgress: (status: JobStatus) => void,
  onDuration: (durationSec: number) => void,
): Promise<PipelineResult> {
  const {mode, profile, signal, keepAntWarm = false} = opts;
  checkAborted(signal);
  await requestPersistentStorage();

  // A loaded runtime cannot change its thread count, so start over when battery saver was toggled.
  if (warmThreads !== profile.threads) await disposeWarmWorkersAsync();
  warmThreads = profile.threads;
  await releasing;

  if (!file) throw new Error('Please choose an audio or video file first.');
  checkAborted(signal);

  // Standalone Clear mode (48 kHz studio speech enhancement)
  if (mode === 'clear') {
    onProgress({text: 'Reading the recording', phase: 'prepare'});
    const {samples, durationSec} = await decodeMediaToMono(file, 48000);
    onDuration(durationSec);
    checkAborted(signal);
    let succeeded = false;
    try {
      const enhanced = await runAntWorker(
        {
          mode: 'clear',
          samples,
          sampleRate: 48000,
          profile,
          lufsPreset: opts.lufsPreset,
        },
        onProgress,
        signal,
        true,
      );
      logStageTiming('Clear', profile, {
        audioSec: durationSec,
        loadMs: enhanced.loadMs,
        inferMs: enhanced.inferMs,
        backend: 'wasm',
      });
      const outRate = enhanced.sampleRate || 48000;
      const wav = encodeWavBlob(enhanced.samples, outRate);
      if (opts.onPcm16kReady) {
        const pcm16k =
          outRate === 16000 ? enhanced.samples : downsampleTo16k(enhanced.samples, outRate);
        opts.onPcm16kReady({samples: pcm16k, durationSec: pcm16k.length / 16000 || durationSec});
      }
      const res: PipelineResult = {
        id: buildFileCacheKey(file.name, file.size, file.lastModified) + '::clear',
        fileName: file.name,
        createdAt: Date.now(),
        mode,
        durationSec,
        words: [],
        turns: [],
        fillers: [],
        measuredLUFS: enhanced.measuredLUFS,
        outputWavBlob: wav,
      };
      if (opts.saveToHistory) await saveResultToHistory(res);
      succeeded = true;
      return res;
    } finally {
      if (!keepAntWarm || !succeeded) {
        disposeWarmAntModel();
      }
    }
  }

  let pcm16k: Float32Array;
  let durationSec: number;
  if (opts.predecodedPcm16k && opts.predecodedPcm16k.samples.length > 0) {
    pcm16k = opts.predecodedPcm16k.samples;
    durationSec = opts.predecodedPcm16k.durationSec;
  } else {
    onProgress({text: 'Reading the recording', phase: 'prepare'});
    const dec = await decodeMediaToMono(file, 16000);
    pcm16k = dec.samples;
    durationSec = dec.durationSec;
  }
  onDuration(durationSec);
  checkAborted(signal);

  // Standalone Ear
  if (mode === 'ear') {
    let succeeded = false;
    try {
      const id = await runAntWorker(
        {mode: 'ear', samples: pcm16k, sampleRate: 16000, profile},
        onProgress,
        signal,
        true,
      );
      logStageTiming('Ear', profile, {
        audioSec: durationSec,
        loadMs: id.loadMs,
        inferMs: id.inferMs,
        backend: 'wasm',
      });
      const res: PipelineResult = {
        id: buildFileCacheKey(file.name, file.size, file.lastModified) + '::ear',
        fileName: file.name,
        createdAt: Date.now(),
        mode,
        durationSec,
        language: id.language,
        languageReliable: id.isReliable,
        candidates: id.candidates,
        words: [],
        turns: [],
        fillers: [],
      };
      if (opts.saveToHistory) await saveResultToHistory(res);
      succeeded = true;
      return res;
    } finally {
      if (!keepAntWarm || !succeeded) {
        disposeWarmAntModel();
      }
    }
  }

  // Standalone Uhm (keep pcm16k intact via structured clone so cutFillersFromPCM can reuse it)
  if (mode === 'uhm') {
    let out: Extract<AntWorkerResult, {mode: 'uhm'}>;
    let succeeded = false;
    try {
      out = await runAntWorker(
        {
          mode: 'uhm',
          samples: pcm16k,
          sampleRate: 16000,
          profile,
          uhmBias: opts.uhmBias,
        },
        onProgress,
        signal,
        false,
      );
      logStageTiming('Uhm', profile, {
        audioSec: durationSec,
        loadMs: out.loadMs,
        inferMs: out.inferMs,
        backend: 'wasm',
        note: out.note,
      });
      succeeded = true;
    } finally {
      if (!keepAntWarm || !succeeded) {
        disposeWarmAntModel();
      }
    }

    const fillers = out.fillers;
    const cutAudio = fillers.length > 0 ? cutFillersFromPCM(pcm16k, 16000, fillers) : pcm16k;
    if (opts.onPcm16kReady) {
      opts.onPcm16kReady({samples: cutAudio, durationSec: cutAudio.length / 16000 || durationSec});
    }
    // Preserve upstream 48 kHz Clear audio when Uhm runs in a chain and finds zero fillers.
    const skipUnchangedChainedWav = Boolean(opts.predecodedPcm16k) && fillers.length === 0;
    const res: PipelineResult = {
      id: buildFileCacheKey(file.name, file.size, file.lastModified) + '::uhm',
      fileName: file.name,
      createdAt: Date.now(),
      mode,
      durationSec,
      words: [],
      turns: [],
      fillers,
      outputWavBlob: skipUnchangedChainedWav ? undefined : encodeWavBlob(cutAudio, 16000),
    };
    if (opts.saveToHistory) await saveResultToHistory(res);
    return res;
  }

  // Standalone Who
  if (mode === 'who') {
    let turns: SpeakerTurn[];
    let succeeded = false;
    try {
      const out = await runAntWorker(
        {
          mode: 'who',
          samples: pcm16k,
          sampleRate: 16000,
          profile,
          minSpeakerShare: opts.minSpeakerShare,
        },
        onProgress,
        signal,
        true,
      );
      logStageTiming('Who', profile, {
        audioSec: durationSec,
        loadMs: out.loadMs,
        inferMs: out.inferMs,
        backend: 'wasm',
      });
      turns = out.turns;
      succeeded = true;
    } finally {
      if (!keepAntWarm || !succeeded) {
        disposeWarmAntModel();
      }
    }

    const res: PipelineResult = {
      id: buildFileCacheKey(file.name, file.size, file.lastModified) + '::who',
      fileName: file.name,
      createdAt: Date.now(),
      mode,
      durationSec,
      words: [],
      turns,
      fillers: [],
    };
    if (opts.saveToHistory) await saveResultToHistory(res);
    return res;
  }

  // Pure Transcription mode by default; speaker turns only attached when explicitly chained from Who
  const engineUsed = chooseDirectEngine(opts.engine);
  const timestampGranularity: TimestampGranularity = opts.timestampGranularity ?? 'segment';
  let words: WordSpan[];
  let resolvedLanguage: string | null = null;
  let backendUsed: ComputeBackend = profile.hasWebGPU ? 'webgpu' : 'wasm';
  let processingMs: number | undefined;

  const carriedTurns = opts.speakerTurns?.length ? opts.speakerTurns : [];
  const carriedSpeakerNames =
    opts.speakerNames && Object.keys(opts.speakerNames).length > 0
      ? {...opts.speakerNames}
      : undefined;
  const resultId = `${buildFileCacheKey(file.name, file.size, file.lastModified)}::${engineUsed}::${timestampGranularity}${carriedTurns.length > 0 ? '::who' : ''}`;

  if (engineUsed === 'voz') {
    let succeeded = false;
    try {
      const out = await runAntWorker(
        {mode: 'voz', samples: pcm16k, sampleRate: 16000, profile},
        onProgress,
        signal,
        true,
      );
      backendUsed = out.gpu ? 'webgpu' : 'wasm';
      processingMs = Math.round(out.processingTime * 1000);
      logStageTiming('Voz', profile, {
        audioSec: out.duration || durationSec,
        loadMs: out.loadMs,
        inferMs: processingMs,
        backend: backendUsed,
        note: `build=${out.build ?? '?'}, gpuMode=${out.gpuMode ?? 'n/a'}`,
      });
      words = out.words;
      succeeded = true;
    } finally {
      if (!keepAntWarm || !succeeded) {
        disposeWarmAntModel();
      }
    }
  } else {
    // Free any warm Ant worker and its nested threads/WebGPU before allocating heavy ORT ASR workers.
    await disposeWarmAntModelAsync();

    if (engineUsed === 'phonon-2.5') {
      if (warmWhisperWorker) {
        const w = warmWhisperWorker;
        warmWhisperWorker = null;
        await releaseWorkerGracefully(w);
      }
      const out = await runPhononWorker(pcm16k, profile, onProgress, signal);
      words = out.words;
      backendUsed = out.backend;
      processingMs = out.processingMs;
      logStageTiming('Phonon-2.5', profile, {
        audioSec: durationSec,
        loadMs: 0,
        inferMs: processingMs ?? 0,
        backend: backendUsed,
      });
    } else {
      if (warmPhononWorker) {
        const p = warmPhononWorker;
        warmPhononWorker = null;
        await releaseWorkerGracefully(p);
      }
      const whisperCfg = resolveWhisperConfig(
        opts.whisperSize,
        profile.hasWebGPU,
        profile.hasWebGPUFp16,
      );
      const out = await runWhisperWorker(
        {
          samples: pcm16k,
          language: opts.whisperLanguage,
          model: whisperCfg.model,
          dtype: whisperCfg.dtype,
          useWebGPU: profile.hasWebGPU,
          threads: profile.threads,
          gpuShare: profile.gpuShare,
          timestampGranularity,
        },
        onProgress,
        signal,
      );
      words = out.words;
      resolvedLanguage = out.language;
      backendUsed = out.backend;
      processingMs = out.processingMs;
      logStageTiming('Whisper', profile, {
        audioSec: durationSec,
        loadMs: 0,
        inferMs: processingMs ?? 0,
        backend: backendUsed,
      });
    }
  }

  const finalWords = carriedTurns.length > 0 ? attachSpeakersToWords(words, carriedTurns) : words;

  const result: PipelineResult = {
    id: resultId,
    fileName: file.name,
    createdAt: Date.now(),
    mode,
    durationSec,
    language: resolvedLanguage,
    engineUsed,
    backendUsed,
    timestampGranularity,
    words: finalWords,
    turns: carriedTurns,
    fillers: [],
    speakerNames: carriedSpeakerNames,
    processingMs,
  };

  if (opts.saveToHistory) await saveResultToHistory(result);
  return result;
}

function runPhononWorker(
  samples: Float32Array,
  {hasWebGPU: useWebGPU, threads, gpuShare}: DeviceProfile,
  onProgress: (status: JobStatus) => void,
  signal?: AbortSignal,
): Promise<{words: WordSpan[]; backend: ComputeBackend; processingMs?: number}> {
  return new Promise((resolve, reject) => {
    // Keep only one heavy ASR model worker resident at a time
    warmWhisperWorker?.terminate();
    warmWhisperWorker = null;

    if (!warmPhononWorker) {
      warmPhononWorker = new Worker(new URL('../workers/phonon.worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    const worker = warmPhononWorker;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
    };

    const onAbort = () => {
      cleanup();
      releaseInBackground(worker, PHONON_RELEASE_TIMEOUT_MS);
      if (warmPhononWorker === worker) warmPhononWorker = null;
      reject(new DOMException('Cancelled', 'AbortError'));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, {once: true});

    worker.onmessage = (e) => {
      if (e.data.type === 'status') {
        onProgress(e.data);
      } else if (e.data.type === 'done') {
        cleanup();
        resolve({
          words: e.data.words,
          backend: e.data.backend ?? 'wasm',
          processingMs: typeof e.data.processingMs === 'number' ? e.data.processingMs : undefined,
        });
      } else if (e.data.type === 'error') {
        cleanup();
        worker.terminate();
        if (warmPhononWorker === worker) warmPhononWorker = null;
        reject(new Error(e.data.message));
      }
    };
    worker.onerror = (err) => {
      cleanup();
      worker.terminate();
      if (warmPhononWorker === worker) warmPhononWorker = null;
      reject(new Error(err.message || 'Phonon worker failed.'));
    };
    const transferable = toTransferableSamples(samples);
    // Shorter pieces mean less memory at once, and the screen gets its turn on the graphics chip more often.
    const maxWindowSec = isMobileDevice() || gpuShare < 1 ? 8 : 16;
    worker.postMessage({samples: transferable, useWebGPU, threads, maxWindowSec, gpuShare}, [transferable.buffer]);
  });
}

function runWhisperWorker(
  payload: {
    samples: Float32Array;
    language?: string | null;
    model: string;
    dtype: WhisperDtypeConfig;
    useWebGPU: boolean;
    threads: number;
    gpuShare: number;
    timestampGranularity: TimestampGranularity;
  },
  onProgress: (status: JobStatus) => void,
  signal?: AbortSignal,
): Promise<{words: WordSpan[]; language: string | null; backend: ComputeBackend; processingMs?: number}> {
  return new Promise((resolve, reject) => {
    // Keep only one heavy ASR model worker resident at a time
    warmPhononWorker?.terminate();
    warmPhononWorker = null;

    if (!warmWhisperWorker) {
      warmWhisperWorker = new Worker(new URL('../workers/whisper.worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    const worker = warmWhisperWorker;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
    };

    const onAbort = () => {
      cleanup();
      worker.terminate();
      if (warmWhisperWorker === worker) warmWhisperWorker = null;
      reject(new DOMException('Cancelled', 'AbortError'));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, {once: true});

    worker.onmessage = (e) => {
      if (e.data.type === 'status') {
        onProgress(e.data);
      } else if (e.data.type === 'done') {
        cleanup();
        resolve({
          words: e.data.words,
          language: e.data.language ?? null,
          backend: e.data.backend ?? 'wasm',
          processingMs: typeof e.data.processingMs === 'number' ? e.data.processingMs : undefined,
        });
      } else if (e.data.type === 'error') {
        cleanup();
        worker.terminate();
        if (warmWhisperWorker === worker) warmWhisperWorker = null;
        reject(new Error(e.data.message));
      }
    };
    worker.onerror = (err) => {
      cleanup();
      worker.terminate();
      if (warmWhisperWorker === worker) warmWhisperWorker = null;
      reject(new Error(err.message || 'Whisper worker failed.'));
    };
    const transferable = toTransferableSamples(payload.samples);
    worker.postMessage({...payload, samples: transferable}, [transferable.buffer]);
  });
}
