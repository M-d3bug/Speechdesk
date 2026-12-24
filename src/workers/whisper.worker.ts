import {env, pipeline} from '@huggingface/transformers';
import type {ComputeBackend, TimestampGranularity, WordSpan} from '../types';
import {packSpeechWindows, remapPackedTime, splitSegmentToWords} from '../utils/audioMath';
import {
  computeWorkerThreads,
  normalizeWhisperLanguage,
  resolveWhisperFallbackDtype,
  type WhisperDtypeConfig,
} from '../utils/routing';

env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.simd = true;
  env.backends.onnx.wasm.proxy = false;
  env.backends.onnx.wasm.numThreads = computeWorkerThreads(
    navigator.hardwareConcurrency || 4,
    Boolean(self.crossOriginIsolated),
    8,
  );
  env.backends.onnx.wasm.wasmPaths = `${import.meta.env.BASE_URL}ort/`;
}
if (env.backends?.onnx?.webgpu) {
  env.backends.onnx.webgpu.powerPreference = 'high-performance';
}

type WhisperMsg =
  | {type: 'dispose'}
  | {
      type?: 'run';
      samples: Float32Array;
      language?: string | null;
      model: string;
      dtype: WhisperDtypeConfig;
      useWebGPU: boolean;
      timestampGranularity: TimestampGranularity;
    };

interface WhisperChunk {
  text: string;
  timestamp: [number | null, number | null];
}

interface WhisperOut {
  text: string;
  chunks?: WhisperChunk[];
}

interface InternalWhisperModel {
  config?: {max_source_positions?: number};
  generation_config?: {
    decoder_start_token_id?: number;
    lang_to_id?: Record<string, number>;
    is_multilingual?: boolean;
  };
  _prepare_encoder_decoder_kwargs_for_generation?: (args: {
    inputs_tensor: unknown;
    model_inputs: Record<string, unknown>;
    model_input_name: string;
    generation_config: unknown;
  }) => Promise<{encoder_outputs?: unknown}>;
  generate?: (opts: Record<string, unknown>) => Promise<{
    sequences?: {tolist: () => number[][]};
    token_timestamps?: {tolist: () => number[][]};
    tolist?: () => bigint[][];
    [idx: number]: {tolist: () => number[]};
  }>;
}

interface InternalTokenizer {
  timestamp_begin: number;
  _decode_asr: (
    chunks: Array<{
      stride: number[];
      tokens: number[];
      token_timestamps?: number[];
      is_last: boolean;
    }>,
    opts: {
      time_precision: number;
      return_timestamps: boolean | 'word';
      force_full_sequences: boolean;
    },
  ) => [string, {chunks?: WhisperChunk[]}];
}

type AsrPipeline = Awaited<ReturnType<typeof createTranscriber>>;

let cachedTranscriber: AsrPipeline | null = null;
let cachedTranscriberKey = '';
let cachedDevice: ComputeBackend = 'wasm';
let webgpuFailedForModel = new Set<string>();

function postStatus(text: string, percent: number | null = null) {
  (self as unknown as Worker).postMessage({type: 'status', text, percent});
}

function shortModelFile(file?: string): string {
  if (!file) return 'model';
  const clean = file.split('/').pop() || file;
  if (clean.includes('encoder')) return 'encoder';
  if (clean.includes('decoder')) return 'decoder';
  return clean;
}

function detectLanguageFromEncoder(
  model: InternalWhisperModel,
  encoderOutputs: unknown,
  inputFeatures: unknown,
): Promise<string | undefined> {
  const genCfg = model.generation_config;
  if (!model.generate || !genCfg?.is_multilingual || !genCfg.lang_to_id) {
    return Promise.resolve(undefined);
  }

  const langEntries = Object.entries(genCfg.lang_to_id);
  const allowedIds = new Set(langEntries.map(([, id]) => id));
  const idToCode = new Map<number, string>(
    langEntries.map(([tok, id]) => [id, tok.slice(2, -2)]),
  );
  const startId = genCfg.decoder_start_token_id ?? 50258;

  const langMaskProcessor = (
    _inputIds: unknown,
    logits: {data: Float32Array; dims: number[]},
  ) => {
    const vocabSize = logits.dims[logits.dims.length - 1];
    const rowStart = logits.data.length - vocabSize;
    for (let i = 0; i < vocabSize; i++) {
      if (!allowedIds.has(i)) {
        logits.data[rowStart + i] = -Infinity;
      }
    }
    return logits;
  };

  return model
    .generate({
      inputs: inputFeatures,
      encoder_outputs: encoderOutputs,
      decoder_input_ids: [[startId]],
      max_new_tokens: 1,
      return_timestamps: false,
      begin_suppress_tokens: null,
      logits_processor: [langMaskProcessor],
    })
    .then((seq) => {
      const row = seq.tolist?.()[0];
      const predictedId = row && row.length > 1 ? Number(row[1]) : NaN;
      return idToCode.get(predictedId);
    })
    .catch(() => undefined);
}

async function createTranscriber(
  model: string,
  device: ComputeBackend,
  dtype: WhisperDtypeConfig,
) {
  let lastReport = 0;
  return pipeline('automatic-speech-recognition', model, {
    device,
    dtype,
    progress_callback: (p) => {
      if ('progress' in p && typeof p.progress === 'number') {
        const now = Date.now();
        const pct = Math.round(p.progress);
        if (pct >= 100 || now - lastReport >= 140) {
          lastReport = now;
          const fileName = 'file' in p && typeof p.file === 'string' ? shortModelFile(p.file) : 'model';
          postStatus(`Downloading Whisper ${fileName} (${pct}%)...`, Math.min(70, Math.round(pct * 0.7)));
        }
      }
    },
  });
}

async function disposeCachedTranscriber() {
  if (cachedTranscriber) {
    await (cachedTranscriber as unknown as {dispose?: () => Promise<void>}).dispose?.().catch(() => {});
    cachedTranscriber = null;
    cachedTranscriberKey = '';
  }
}

async function runSingleEncoderChunk(
  transcriber: AsrPipeline,
  slice: Float32Array,
  cleanLang: string | undefined,
  wordLevel: boolean,
  autoDetectLang: boolean,
  onLangDetected?: (lang: string) => void,
): Promise<WhisperOut> {
  const model = transcriber.model as unknown as InternalWhisperModel;
  const processor = (
    transcriber as unknown as {
      processor?: (audio: Float32Array) => Promise<{input_features: unknown}>;
    }
  ).processor;
  const tokenizer = (transcriber as unknown as {tokenizer?: InternalTokenizer}).tokenizer;

  const canReuseEncoder =
    Boolean(model._prepare_encoder_decoder_kwargs_for_generation) &&
    Boolean(model.generate) &&
    Boolean(processor) &&
    Boolean(tokenizer);

  if (canReuseEncoder) {
    const {input_features} = await processor!(slice);
    const prepared = await model._prepare_encoder_decoder_kwargs_for_generation!({
      inputs_tensor: input_features,
      model_inputs: {input_features},
      model_input_name: 'input_features',
      generation_config: model.generation_config,
    });
    const encoderOutputs = prepared.encoder_outputs;

    let resolvedLang = cleanLang;
    if (!resolvedLang && autoDetectLang && encoderOutputs) {
      resolvedLang = await detectLanguageFromEncoder(model, encoderOutputs, input_features);
      if (resolvedLang && onLangDetected) {
        onLangDetected(resolvedLang);
      }
    }

    const numFrames = Math.floor(slice.length / 160);
    const genOpts: Record<string, unknown> = {
      inputs: input_features,
      encoder_outputs: encoderOutputs,
      language: resolvedLang,
      task: 'transcribe',
      return_timestamps: true,
      num_frames: numFrames,
      max_new_tokens: wordLevel ? 224 : 192,
      force_full_sequences: false,
    };

    if (wordLevel) {
      genOpts.return_token_timestamps = true;
    }

    const data = await model.generate!(genOpts);
    const timePrecision = 30 / (model.config?.max_source_positions ?? 1500);

    let tokens: number[];
    let tokenTimestamps: number[] | undefined;

    if (wordLevel && data.sequences && data.token_timestamps) {
      const seq = data.sequences.tolist()[0].map(Number);
      const ts = data.token_timestamps.tolist()[0];
      const tsBegin = tokenizer!.timestamp_begin;
      const prefixLen = Math.max(
        seq.findIndex((tok) => tok >= tsBegin),
        0,
      );
      tokens = seq.slice(prefixLen);
      tokenTimestamps = ts.slice(prefixLen).map((x) => Math.round(x * 100) / 100);
    } else {
      tokens = data[0].tolist().map(Number);
    }

    const [fullText, optional] = tokenizer!._decode_asr(
      [
        {
          stride: [slice.length / 16000, 0, 0],
          tokens,
          token_timestamps: tokenTimestamps,
          is_last: true,
        },
      ],
      {
        time_precision: timePrecision,
        return_timestamps: wordLevel ? 'word' : true,
        force_full_sequences: false,
      },
    );

    return {text: fullText, chunks: optional?.chunks};
  }

  // Fallback path through high-level pipeline
  const inferOpts: Record<string, unknown> = {
    language: cleanLang,
    task: 'transcribe',
    force_full_sequences: false,
    return_timestamps: wordLevel ? 'word' : true,
    max_new_tokens: wordLevel ? 224 : 192,
  };
  return (await transcriber(slice, inferOpts)) as WhisperOut;
}

self.onmessage = async (e: MessageEvent<WhisperMsg>) => {
  if (e.data.type === 'dispose') {
    await disposeCachedTranscriber();
    webgpuFailedForModel.clear();
    (self as unknown as Worker).postMessage({type: 'disposed'});
    return;
  }

  const {samples, language, model, dtype, useWebGPU, timestampGranularity} = e.data;

  try {
    const canUseGpu = useWebGPU && !webgpuFailedForModel.has(model);
    const fallbackDtype = resolveWhisperFallbackDtype(model);
    const effectiveDevice: ComputeBackend = canUseGpu ? 'webgpu' : 'wasm';
    const effectiveDtype = canUseGpu ? dtype : fallbackDtype;
    const requestedKey = `${model}::${effectiveDevice}::${JSON.stringify(effectiveDtype)}`;
    const shortName = model.replace('onnx-community/', '').replace('_timestamped', '');

    if (!cachedTranscriber || cachedTranscriberKey !== requestedKey) {
      await disposeCachedTranscriber();
      postStatus(`Loading ${shortName}...`, 8);

      let activeDevice: ComputeBackend = effectiveDevice;
      let activeDtype: WhisperDtypeConfig = effectiveDtype;
      try {
        cachedTranscriber = await createTranscriber(model, activeDevice, activeDtype);
      } catch (loadErr) {
        if (activeDevice === 'webgpu') {
          webgpuFailedForModel.add(model);
          activeDevice = 'wasm';
          activeDtype = fallbackDtype;
          postStatus(`WebGPU unavailable, loading ${shortName} on CPU WASM...`, 15);
          try {
            cachedTranscriber = await createTranscriber(model, activeDevice, activeDtype);
          } catch (fallbackErr) {
            const detail = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
            throw new Error(
              /429|too many requests/i.test(detail)
                ? `Hugging Face rate-limited ${shortName} (HTTP 429). Please wait a moment and retry.`
                : `Failed to load ${shortName}: ${detail}`,
            );
          }
        } else {
          const detail = loadErr instanceof Error ? loadErr.message : String(loadErr);
          throw new Error(
            /429|too many requests/i.test(detail)
              ? `Hugging Face rate-limited ${shortName} (HTTP 429). Please wait a moment and retry.`
              : `Failed to load ${shortName}: ${detail}`,
          );
        }
      }
      cachedDevice = activeDevice;
      cachedTranscriberKey = `${model}::${activeDevice}::${JSON.stringify(activeDtype)}`;
    }

    const backendLabel = cachedDevice === 'webgpu' ? 'WebGPU' : 'CPU WASM';
    let cleanLang = normalizeWhisperLanguage(language);
    const wantsAutoDetect = !cleanLang;

    const windows = packSpeechWindows(samples, 16000, {maxWindowSec: 28, bridgeSec: 0.2});
    const totalChunks = windows.length;
    const allWords: WordSpan[] = [];
    const wordLevel = timestampGranularity === 'word';
    const inferStartMs = performance.now();

    for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
      const win = windows[chunkIdx];
      const slice = win.samples;
      if (slice.length < 1600) continue;

      const pct = Math.min(98, Math.round(74 + (chunkIdx / Math.max(1, totalChunks)) * 24));
      const langTag = cleanLang ? ` · ${cleanLang.toUpperCase()}` : wantsAutoDetect ? ' · AUTO' : '';
      postStatus(
        `Transcribing (${backendLabel}${langTag}) chunk ${chunkIdx + 1}/${totalChunks}...`,
        pct,
      );

      let out: WhisperOut;
      try {
        out = await runSingleEncoderChunk(
          cachedTranscriber!,
          slice,
          cleanLang,
          wordLevel,
          wantsAutoDetect && !cleanLang,
          (detected) => {
            cleanLang = detected;
            postStatus(
              `Transcribing (${backendLabel} · ${detected.toUpperCase()}) chunk ${chunkIdx + 1}/${totalChunks}...`,
              pct,
            );
          },
        );
      } catch (err) {
        if (cachedDevice === 'webgpu') {
          webgpuFailedForModel.add(model);
          await disposeCachedTranscriber();
          cachedDevice = 'wasm';
          postStatus(`Retrying chunk ${chunkIdx + 1}/${totalChunks} on CPU WASM...`, pct);
          cachedTranscriber = await createTranscriber(model, 'wasm', fallbackDtype);
          cachedTranscriberKey = `${model}::wasm::${JSON.stringify(fallbackDtype)}`;
          out = await runSingleEncoderChunk(
            cachedTranscriber,
            slice,
            cleanLang,
            wordLevel,
            wantsAutoDetect && !cleanLang,
            (detected) => {
              cleanLang = detected;
            },
          );
        } else {
          throw err;
        }
      }

      if (out.chunks?.length) {
        for (const ch of out.chunks) {
          const txt = ch.text?.trim();
          if (!txt) continue;
          const localT0 = ch.timestamp?.[0] ?? 0;
          const fallbackLocalEnd =
            localT0 + (wordLevel ? 0.25 : Math.max(0.4, win.durationSec));
          const localT1 = Math.max(localT0 + 0.04, ch.timestamp?.[1] ?? fallbackLocalEnd);
          const t0 = remapPackedTime(localT0, win.segments);
          const t1 = Math.max(t0 + 0.04, remapPackedTime(localT1, win.segments));

          if (wordLevel && !/\s/.test(txt)) {
            allWords.push({text: txt, start: t0, end: t1});
          } else {
            allWords.push(...splitSegmentToWords(txt, t0, t1));
          }
        }
      } else if (out.text?.trim()) {
        const t0 = remapPackedTime(0, win.segments);
        const t1 = Math.max(t0 + 0.1, remapPackedTime(win.durationSec, win.segments));
        allWords.push(...splitSegmentToWords(out.text, t0, t1));
      }
    }

    const processingMs = Math.round(performance.now() - inferStartMs);
    postStatus(`Completed (${cachedDevice === 'webgpu' ? 'WebGPU' : 'CPU WASM'})`, 100);
    (self as unknown as Worker).postMessage({
      type: 'done',
      words: allWords,
      language: cleanLang ?? null,
      backend: cachedDevice,
      processingMs,
    });
  } catch (err) {
    (self as unknown as Worker).postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
