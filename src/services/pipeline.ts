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
import {cutFillersFromPCM, encodeWavBlob} from '../utils/audioMath';
import {
  attachSpeakersToWords,
  buildFileCacheKey,
  chooseDirectEngine,
  resolveWhisperConfig,
  type WhisperDtypeConfig,
} from '../utils/routing';
import {decodeMediaToMono} from './audioDecoder';
import {requestPersistentStorage, saveResultToHistory} from './cache';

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
  onProgress: (update: ProgressUpdate) => void;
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
    cache: true,
    onProgress: (fraction: number) => {
      if (fraction < 1) {
        onProgress({
          text: `Downloading ${label} (${Math.round(fraction * 100)}%)...`,
          percent: Math.round(fraction * 70),
        });
      }
    },
  };
}

export async function runAudioJob(file: File | null, opts: RunOptions): Promise<PipelineResult> {
  const {mode, profile, onProgress, signal} = opts;
  checkAborted(signal);
  await requestPersistentStorage();

  if (!file) throw new Error('Please choose an audio or video file first.');
  checkAborted(signal);

  // Standalone Clear mode (48 kHz studio speech enhancement)
  if (mode === 'clear') {
    onProgress({text: 'Decoding audio to 48 kHz...', percent: 10});
    const {samples, durationSec} = await decodeMediaToMono(file, 48000);
    checkAborted(signal);
    const clear = await Clear.load(getAntLoadOpts(profile, 'Clear', onProgress));
    try {
      checkAborted(signal);
      onProgress({text: 'Enhancing speech (Clear)...', percent: 75});
      const enhanced = await clear.enhance(samples, 48000, {targetLUFS: opts.lufsPreset});
      const wav = encodeWavBlob(enhanced.samples, enhanced.sampleRate || 48000);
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
      return res;
    } finally {
      clear.dispose();
    }
  }

  onProgress({text: 'Decoding audio to 16 kHz mono...', percent: 8});
  const dec = await decodeMediaToMono(file, 16000);
  const pcm16k = dec.samples;
  const durationSec = dec.durationSec;
  checkAborted(signal);

  // Standalone Ear
  if (mode === 'ear') {
    const ear = await Ear.load(getAntLoadOpts(profile, 'Ear', onProgress));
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
      return res;
    } finally {
      ear.dispose();
    }
  }

  // Standalone Uhm
  if (mode === 'uhm') {
    const uhm = await Uhm.load(getAntLoadOpts(profile, 'Uhm', onProgress));
    let fillers: FillerSpan[];
    try {
      checkAborted(signal);
      onProgress({text: 'Scanning for filler words (Uhm)...', percent: 75});
      const out = await uhm.detect(pcm16k, 16000, {bias: opts.uhmBias});
      fillers = out.fillers;
    } finally {
      uhm.dispose();
    }

    const cutAudio = cutFillersFromPCM(pcm16k, 16000, fillers);
    const res: PipelineResult = {
      id: buildFileCacheKey(file.name, file.size, file.lastModified) + '::uhm',
      fileName: file.name,
      createdAt: Date.now(),
      mode,
      durationSec,
      words: [],
      turns: [],
      fillers,
      outputWavBlob: encodeWavBlob(cutAudio, 16000),
    };
    await saveResultToHistory(res);
    return res;
  }

  // Standalone Who
  if (mode === 'who') {
    const who = await Who.load(getAntLoadOpts(profile, 'Who', onProgress));
    let turns: SpeakerTurn[];
    try {
      checkAborted(signal);
      onProgress({text: 'Labeling speakers (Who)...', percent: 75});
      const diarized = await who.diarize(pcm16k, {sampleRate: 16000});
      const filtered =
        opts.minSpeakerShare > 0
          ? diarized.keepingSpeakers({minimumShare: opts.minSpeakerShare})
          : diarized;
      turns = filtered.turns.map((t) => ({speaker: t.speaker, start: t.start, end: t.end}));
    } finally {
      who.dispose();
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

  if (engineUsed === 'phonon-2.5') {
    const out = await runPhononWorker(pcm16k, profile.hasWebGPU, onProgress, signal);
    words = out.words;
    backendUsed = out.backend;
    processingMs = out.processingMs;
  } else {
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

let warmPhononWorker: Worker | null = null;
let warmWhisperWorker: Worker | null = null;

export function disposeWarmWorkers(): void {
  warmPhononWorker?.terminate();
  warmPhononWorker = null;
  warmWhisperWorker?.terminate();
  warmWhisperWorker = null;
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
