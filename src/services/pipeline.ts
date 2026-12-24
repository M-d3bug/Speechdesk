import {Voz} from '@desert-ant-labs/ant-web/voz';
import {Clear} from '@desert-ant-labs/clear';
import {Ear} from '@desert-ant-labs/ear';
import {Uhm} from '@desert-ant-labs/uhm';
import {Who} from '@desert-ant-labs/who';
import type {
  AppMode,
  ComputeBackend,
  DeviceProfile,
  EngineChoice,
  FillerSpan,
  LufsPreset,
  PipelineResult,
  ProgressUpdate,
  SpeakerTurn,
  TimestampGranularity,
  UhmBias,
  WhisperSize,
  WordSpan,
} from '../types';
import {
  cutFillersFromPCM,
  downsampleTo16k,
  encodeWavBlob,
  packSpeechWindows,
  remapFillersToPackedSegments,
} from '../utils/audioMath';
import {
  ANT_FETCH_SECONDS,
  ANT_STALL_SECONDS,
  loadAntWithRetry,
} from '../utils/antLoad';
import {
  attachSpeakersToWords,
  buildFileCacheKey,
  chooseDirectEngine,
  resolveWhisperConfig,
  type WhisperDtypeConfig,
} from '../utils/routing';
import {decodeMediaToMono} from './audioDecoder';
import {requestPersistentStorage, saveResultToHistory} from './cache';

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
  onProgress: (update: ProgressUpdate) => void;
}

type AntMode = 'clear' | 'ear' | 'uhm' | 'who' | 'voz';

interface DisposableAnt {
  dispose: () => void;
}

let warmAnt: {mode: AntMode; lowMemory: boolean; threads: number; model: DisposableAnt} | null = null;
let warmPhononWorker: Worker | null = null;
let warmWhisperWorker: Worker | null = null;

function releaseWorkerGracefully(worker: Worker | null, timeoutMs = 1200): Promise<void> {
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

export function disposeWarmAntModel(): void {
  if (warmAnt) {
    try {
      warmAnt.model.dispose();
    } catch {
      // Ignore double-dispose errors
    }
    warmAnt = null;
  }
}

export async function disposeWarmAntModelAsync(settleMs = 200): Promise<void> {
  if (!warmAnt) return;
  disposeWarmAntModel();
  if (settleMs > 0) {
    await new Promise((r) => setTimeout(r, settleMs));
  }
}

export function disposeWarmWorkers(): void {
  disposeWarmAntModel();
  warmPhononWorker?.terminate();
  warmPhononWorker = null;
  warmWhisperWorker?.terminate();
  warmWhisperWorker = null;
}

export async function disposeWarmWorkersAsync(): Promise<void> {
  const phonon = warmPhononWorker;
  const whisper = warmWhisperWorker;
  warmPhononWorker = null;
  warmWhisperWorker = null;
  const hadAnt = Boolean(warmAnt);
  disposeWarmAntModel();
  await Promise.all([
    releaseWorkerGracefully(phonon),
    releaseWorkerGracefully(whisper),
    hadAnt ? new Promise((r) => setTimeout(r, 200)) : Promise.resolve(),
  ]);
}

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }
}

function getAntLoadOpts(
  profile: DeviceProfile,
  label: string,
  onProgress: (u: ProgressUpdate) => void,
) {
  return {
    assetsUrl: `${import.meta.env.BASE_URL}ant-web/`,
    lowMemory: profile.lowMemory,
    threads: profile.threads,
    cache: true,
    stallSeconds: ANT_STALL_SECONDS,
    fetchSeconds: ANT_FETCH_SECONDS,
    onProgress: (fraction: number) => {
      if (fraction < 1) {
        onProgress({
          text: `Downloading ${label} (${Math.round(fraction * 100)}%)`,
          percent: Math.round(fraction * 70),
        });
      }
    },
  };
}

async function getOrLoadAntModel<T extends DisposableAnt>(
  mode: AntMode,
  label: string,
  profile: DeviceProfile,
  loader: () => Promise<T>,
  onProgress: (u: ProgressUpdate) => void,
  signal?: AbortSignal,
): Promise<T> {
  // Never keep ASR workers resident alongside an Ant model.
  if (warmPhononWorker || warmWhisperWorker) {
    const phonon = warmPhononWorker;
    const whisper = warmWhisperWorker;
    warmPhononWorker = null;
    warmWhisperWorker = null;
    await Promise.all([releaseWorkerGracefully(phonon), releaseWorkerGracefully(whisper)]);
  }

  if (
    warmAnt &&
    warmAnt.mode === mode &&
    warmAnt.lowMemory === profile.lowMemory &&
    warmAnt.threads === profile.threads
  ) {
    return warmAnt.model as T;
  }
  await disposeWarmAntModelAsync(120);

  const loaded = await loadAntWithRetry(label, loader, {
    signal,
    onRetry: (statusText) => {
      onProgress({text: statusText, percent: 15});
    },
  });
  checkAborted(signal);
  warmAnt = {mode, lowMemory: profile.lowMemory, threads: profile.threads, model: loaded};
  return loaded;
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

export async function runAudioJob(file: File | null, opts: RunOptions): Promise<PipelineResult> {
  const {mode, profile, onProgress, signal, keepAntWarm = false} = opts;
  checkAborted(signal);
  await requestPersistentStorage();

  if (!file) throw new Error('Please choose an audio or video file first.');
  checkAborted(signal);

  // Standalone Clear mode (48 kHz studio speech enhancement)
  if (mode === 'clear') {
    onProgress({text: 'Decoding audio to 48 kHz...', percent: 10});
    const {samples, durationSec} = await decodeMediaToMono(file, 48000);
    checkAborted(signal);
    const loadStart = performance.now();
    const clear = await getOrLoadAntModel(
      'clear',
      'Clear',
      profile,
      () => Clear.load(getAntLoadOpts(profile, 'Clear', onProgress)),
      onProgress,
      signal,
    );
    const loadMs = performance.now() - loadStart;
    let succeeded = false;
    try {
      checkAborted(signal);
      onProgress({text: 'Enhancing speech', percent: 75});
      const inferStart = performance.now();
      const enhanced = await clear.enhance(samples, 48000, {
        targetLUFS: opts.lufsPreset,
        outputSampleRate: 48000,
      });
      const inferMs = performance.now() - inferStart;
      logStageTiming('Clear', profile, {
        audioSec: durationSec,
        loadMs,
        inferMs,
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
      await saveResultToHistory(res);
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
    onProgress({text: 'Decoding audio to 16 kHz mono...', percent: 8});
    const dec = await decodeMediaToMono(file, 16000);
    pcm16k = dec.samples;
    durationSec = dec.durationSec;
  }
  checkAborted(signal);

  // Standalone Ear
  if (mode === 'ear') {
    const ear = await getOrLoadAntModel(
      'ear',
      'Ear',
      profile,
      () => Ear.load(getAntLoadOpts(profile, 'Ear', onProgress)),
      onProgress,
      signal,
    );
    let succeeded = false;
    try {
      checkAborted(signal);
      onProgress({text: 'Detecting spoken language (Ear)...', percent: 75});
      const id = await ear.identify(pcm16k, 16000);
      const res: PipelineResult = {
        id: buildFileCacheKey(file.name, file.size, file.lastModified) + '::ear',
        fileName: file.name,
        createdAt: Date.now(),
        mode,
        durationSec,
        language: id.language,
        languageReliable: id.isReliable,
        candidates: id.candidates.slice(0, 5),
        words: [],
        turns: [],
        fillers: [],
      };
      await saveResultToHistory(res);
      succeeded = true;
      return res;
    } finally {
      if (!keepAntWarm || !succeeded) {
        disposeWarmAntModel();
      }
    }
  }

  // Standalone Uhm
  if (mode === 'uhm') {
    const loadStart = performance.now();
    const uhm = await getOrLoadAntModel(
      'uhm',
      'Uhm',
      profile,
      () => Uhm.load(getAntLoadOpts(profile, 'Uhm', onProgress)),
      onProgress,
      signal,
    );
    const loadMs = performance.now() - loadStart;
    let fillers: FillerSpan[] = [];
    let succeeded = false;
    try {
      checkAborted(signal);
      onProgress({text: 'Scanning for filler words (Uhm)...', percent: 75});
      const inferStart = performance.now();
      // Skip long silent pauses/intros/outros losslessly since fillers only occur in active vocal audio.
      const speechWindows = packSpeechWindows(pcm16k, 16000, {
        maxWindowSec: 60,
        bridgeSec: 0.4,
        minSilenceSec: 0.8,
        padSec: 0.25,
        silenceRms: 0.002,
      });
      const activeSec = speechWindows.reduce((acc, w) => acc + w.durationSec, 0);
      const usePacked =
        speechWindows.length > 0 && activeSec < Math.max(0, durationSec * 0.9);
      if (speechWindows.length === 0) {
        fillers = [];
      } else if (!usePacked) {
        const out = await uhm.detect(pcm16k, 16000, {bias: opts.uhmBias});
        fillers = out.fillers;
      } else {
        const merged: FillerSpan[] = [];
        for (const win of speechWindows) {
          checkAborted(signal);
          if (win.samples.length < 1600) continue;
          const out = await uhm.detect(win.samples, 16000, {bias: opts.uhmBias});
          merged.push(...remapFillersToPackedSegments(out.fillers, win.segments));
        }
        fillers = merged.sort((a, b) => a.start - b.start);
      }
      logStageTiming('Uhm', profile, {
        audioSec: durationSec,
        loadMs,
        inferMs: performance.now() - inferStart,
        backend: 'wasm',
        note: usePacked ? `packed ${activeSec.toFixed(1)}s/${durationSec.toFixed(1)}s` : undefined,
      });
      succeeded = true;
    } finally {
      if (!keepAntWarm || !succeeded) {
        disposeWarmAntModel();
      }
    }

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
    await saveResultToHistory(res);
    return res;
  }

  // Standalone Who
  if (mode === 'who') {
    const loadStart = performance.now();
    const who = await getOrLoadAntModel(
      'who',
      'Who',
      profile,
      () => Who.load(getAntLoadOpts(profile, 'Who', onProgress)),
      onProgress,
      signal,
    );
    const loadMs = performance.now() - loadStart;
    let turns: SpeakerTurn[];
    let succeeded = false;
    try {
      checkAborted(signal);
      onProgress({text: 'Labeling speakers (Who)...', percent: 75});
      const inferStart = performance.now();
      const diarized = await who.diarize(pcm16k, {sampleRate: 16000});
      logStageTiming('Who', profile, {
        audioSec: durationSec,
        loadMs,
        inferMs: performance.now() - inferStart,
        backend: 'wasm',
      });
      const filtered =
        opts.minSpeakerShare > 0
          ? diarized.keepingSpeakers({minimumShare: opts.minSpeakerShare})
          : diarized;
      turns = filtered.turns.map((t) => ({speaker: t.speaker, start: t.start, end: t.end}));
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
    await saveResultToHistory(res);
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
    const loadStart = performance.now();
    const voz = await getOrLoadAntModel(
      'voz',
      'Voz',
      profile,
      () =>
        Voz.load({
          ...getAntLoadOpts(profile, 'Voz', onProgress),
          gpu: profile.hasWebGPU,
        }),
      onProgress,
      signal,
    );
    const loadMs = performance.now() - loadStart;
    let succeeded = false;
    try {
      checkAborted(signal);
      const isGpu = Boolean(voz.info?.gpu);
      backendUsed = isGpu ? 'webgpu' : 'wasm';
      const backendLabel = isGpu ? 'WebGPU' : 'CPU';
      onProgress({text: `Transcribing (Voz · ${backendLabel})...`, percent: 72});
      const out = await voz.transcribe(pcm16k, {
        sampleRate: 16000,
        onProgress: (fraction) => {
          const pct = Math.min(99, Math.round(72 + fraction * 27));
          onProgress({text: `Transcribing (Voz · ${backendLabel}) ${Math.round(fraction * 100)}%`, percent: pct});
        },
      });
      processingMs = Math.round(out.processingTime * 1000);
      logStageTiming('Voz', profile, {
        audioSec: out.duration || durationSec,
        loadMs,
        inferMs: processingMs,
        backend: backendUsed,
        note: `build=${voz.info?.build ?? '?'}, gpuMode=${(voz.info as {gpuMode?: string} | undefined)?.gpuMode ?? 'n/a'}`,
      });
      words = out.words.map((w) => ({text: w.text, start: w.start, end: w.end}));
      succeeded = true;
    } finally {
      if (!keepAntWarm || !succeeded) {
        disposeWarmAntModel();
      }
    }
  } else {
    // Free any warm Ant model and let its worker exit before allocating heavy ORT ASR workers.
    await disposeWarmAntModelAsync(120);

    if (engineUsed === 'phonon-2.5') {
      if (warmWhisperWorker) {
        const w = warmWhisperWorker;
        warmWhisperWorker = null;
        await releaseWorkerGracefully(w);
      }
      const out = await runPhononWorker(pcm16k, profile.hasWebGPU, onProgress, signal);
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

  await saveResultToHistory(result);
  return result;
}

function toTransferableSamples(samples: Float32Array): Float32Array {
  if (samples.byteOffset === 0 && samples.byteLength === samples.buffer.byteLength) {
    return samples;
  }
  return samples.slice();
}

function runPhononWorker(
  samples: Float32Array,
  useWebGPU: boolean,
  onProgress: (u: ProgressUpdate) => void,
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
      worker.terminate();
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
        onProgress({text: e.data.text, percent: e.data.percent ?? null});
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
    worker.postMessage({samples: transferable, useWebGPU}, [transferable.buffer]);
  });
}

function runWhisperWorker(
  payload: {
    samples: Float32Array;
    language?: string | null;
    model: string;
    dtype: WhisperDtypeConfig;
    useWebGPU: boolean;
    timestampGranularity: TimestampGranularity;
  },
  onProgress: (u: ProgressUpdate) => void,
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
        onProgress({text: e.data.text, percent: e.data.percent ?? null});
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
