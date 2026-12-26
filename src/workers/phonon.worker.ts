import * as ort from 'onnxruntime-web/webgpu';
import {fetchWithModelCache} from '../services/cache';
import type {ComputeBackend, WordSpan} from '../types';
import {setGpuPace} from '../utils/gpuPace';
import type {JobStatus} from '../utils/progress';
import {packSpeechWindows} from '../utils/audioMath';
import {
  PHONON_BLANK_ID,
  argmaxRange,
  computeMel128,
  createCenteredHann512,
  createSlaneyMelFilterbank,
  findTensorName,
  piecesToWords,
  remapWordsToPackedSegments,
} from '../utils/melAndTdt';

const BASE = 'https://huggingface.co/enriqueag/phonon-2.5-onnx/resolve/main';

type PhononMsg =
  | {type: 'dispose'}
  | {
      type?: 'run';
      samples: Float32Array;
      useWebGPU: boolean;
      threads: number;
      /** Length of the pieces the recording is cut into, in seconds. */
      maxWindowSec: number;
      gpuShare: number;
    };

let cachedVocab: string[] | null = null;
let cachedEncBuf: ArrayBuffer | null = null;
let cachedEncoderSession: ort.InferenceSession | null = null;
let cachedDecoderSession: ort.InferenceSession | null = null;
let cachedProvider: ComputeBackend | null = null;
let cachedLayoutAttempted: 'NCHW' | 'NHWC' = 'NCHW';
let webgpuEncoderFailed = false;
let cachedMelFilterbank: ReturnType<typeof createSlaneyMelFilterbank> | null = null;
let cachedHann400: Float32Array | null = null;

function postStatus(text: string, phase: JobStatus['phase'], fraction?: number) {
  (self as unknown as Worker).postMessage({type: 'status', text, phase, fraction});
}

const toMB = (bytes: number) => Math.round(bytes / (1024 * 1024));
/** The decoder is this part of the whole download. */
const DECODER_SHARE = 0.05;
const CPU_NOTICE = 'Your graphics chip cannot run Phonon, so this will be slower';

async function createEncoderSession(
  encBuf: ArrayBuffer,
  provider: ComputeBackend,
  preferredLayout: 'NCHW' | 'NHWC' = 'NCHW',
): Promise<ort.InferenceSession> {
  if (provider === 'webgpu') {
    return ort.InferenceSession.create(encBuf, {
      executionProviders: [{name: 'webgpu', preferredLayout}],
      graphOptimizationLevel: 'all',
    });
  }
  return ort.InferenceSession.create(encBuf, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
}

async function resetEncoderSession() {
  if (cachedEncoderSession) {
    await cachedEncoderSession.release().catch(() => {});
    cachedEncoderSession = null;
  }
}

async function disposeAllSessions() {
  if (cachedEncoderSession) {
    await cachedEncoderSession.release().catch(() => {});
    cachedEncoderSession = null;
  }
  if (cachedDecoderSession) {
    await cachedDecoderSession.release().catch(() => {});
    cachedDecoderSession = null;
  }
  cachedEncBuf = null;
  cachedVocab = null;
  cachedProvider = null;
  webgpuEncoderFailed = false;
  cachedMelFilterbank = null;
  cachedHann400 = null;
}

/** Set while a recording is worked on, from the moment the model goes to the graphics chip. */
let working: Promise<void> | null = null;
let stopping = false;

self.onmessage = async (e: MessageEvent<PhononMsg>) => {
  if (e.data.type === 'dispose') {
    // Ending in the middle of a piece would keep about 2 GB in use, so finish that piece first.
    stopping = true;
    await working;
    await disposeAllSessions();
    (self as unknown as Worker).postMessage({type: 'disposed'});
    return;
  }

  const {samples, useWebGPU, threads, maxWindowSec, gpuShare} = e.data;

  let finished = () => {};
  try {
    ort.env.wasm.simd = true;
    ort.env.wasm.proxy = false;
    ort.env.wasm.numThreads = Math.min(threads, 8);
    ort.env.wasm.wasmPaths = `${import.meta.env.BASE_URL}ort/`;
    if (ort.env.webgpu) {
      ort.env.webgpu.powerPreference = 'high-performance';
    }

    const getEncoderBuf = async (): Promise<ArrayBuffer> => {
      if (cachedEncBuf) return cachedEncBuf;
      cachedEncBuf = await fetchWithModelCache(`${BASE}/encoder.exact2x2.onnx`, (loaded, total) => {
        const ratio = total > 0 ? loaded / total : 0.5;
        postStatus(
          `Loading Phonon, ${toMB(loaded)}${total > 0 ? ` of ${toMB(total)}` : ''} MB`,
          'load',
          DECODER_SHARE + (1 - DECODER_SHARE) * ratio,
        );
      });
      return cachedEncBuf;
    };

    if (!cachedVocab || !cachedDecoderSession) {
      postStatus('Loading Phonon', 'load', 0);
      const [vocabBuf, decBuf] = await Promise.all([
        fetchWithModelCache(`${BASE}/vocab.txt`),
        fetchWithModelCache(`${BASE}/decoder_joint.int8.onnx`, (loaded, total) => {
          if (total > 0) {
            postStatus('Loading Phonon', 'load', DECODER_SHARE * (loaded / total));
          }
        }),
      ]);

      cachedVocab = new TextDecoder()
        .decode(vocabBuf)
        .split('\n')
        .map((l) => l.split(' ')[0]);

      // Keep the tiny sequential LSTM decoder on 1 thread. Disabling QDQ folds its int8 weights once at load
      // instead of on every step: ~3.5x faster per step, same output (as the model card recommends).
      cachedDecoderSession = await ort.InferenceSession.create(decBuf, {
        executionProviders: ['wasm'],
        executionMode: 'sequential',
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
        graphOptimizationLevel: 'all',
        enableCpuMemArena: true,
        enableMemPattern: true,
        extra: {session: {disable_quant_qdq: '1'}},
      } as ort.InferenceSession.SessionOptions);
    }

    let workerHasWebGPU = useWebGPU;
    if (workerHasWebGPU && typeof navigator !== 'undefined' && 'gpu' in navigator) {
      try {
        const gpu = (
          navigator as unknown as {
            gpu: {
              requestAdapter: (opts?: {powerPreference?: 'high-performance'}) => Promise<unknown>;
            };
          }
        ).gpu;
        const adapter =
          (await gpu.requestAdapter({powerPreference: 'high-performance'})) ??
          (await gpu.requestAdapter());
        workerHasWebGPU = Boolean(adapter);
      } catch {
        workerHasWebGPU = false;
      }
    }

    const desiredProvider: ComputeBackend =
      workerHasWebGPU && !webgpuEncoderFailed ? 'webgpu' : 'wasm';
    if (!cachedEncoderSession || (cachedProvider !== desiredProvider && !webgpuEncoderFailed)) {
      await resetEncoderSession();
      cachedProvider = desiredProvider;
      cachedLayoutAttempted = 'NCHW';

      const encBuf = await getEncoderBuf();
      working = new Promise((resolve) => (finished = resolve));
      if (cachedProvider === 'webgpu') {
        postStatus('Getting Phonon ready', 'prepare');
        try {
          cachedEncoderSession = await createEncoderSession(encBuf, 'webgpu', 'NCHW');
        } catch {
          try {
            cachedLayoutAttempted = 'NHWC';
            cachedEncoderSession = await createEncoderSession(encBuf, 'webgpu', 'NHWC');
          } catch {
            webgpuEncoderFailed = true;
            cachedProvider = 'wasm';
            postStatus(CPU_NOTICE, 'prepare');
            cachedEncoderSession = await createEncoderSession(encBuf, 'wasm');
          }
        }
      } else {
        postStatus('Getting Phonon ready', 'prepare');
        cachedEncoderSession = await createEncoderSession(encBuf, 'wasm');
      }
      // Drop the raw ONNX buffer once compiled to avoid holding ~2× RAM during inference.
      cachedEncBuf = null;
    }

    if (!cachedMelFilterbank) {
      cachedMelFilterbank = createSlaneyMelFilterbank(16000, 512, 128, 0, 8000);
    }
    if (!cachedHann400) {
      cachedHann400 = createCenteredHann512();
    }
    const melFilterbank = cachedMelFilterbank;
    const hann400 = cachedHann400;

    // Short windows reduce quadratic FastConformer self-attention cost on CPU and integrated GPUs.
    const windows = packSpeechWindows(samples, 16000, {maxWindowSec, bridgeSec: 0.2});
    const totalChunks = windows.length;
    const totalSamples = windows.reduce((sum, w) => sum + w.samples.length, 0);
    let doneSamples = 0;
    const words: WordSpan[] = [];
    const inferStartMs = performance.now();

    working ??= new Promise((resolve) => (finished = resolve));
    for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
      if (stopping) return;
      const win = windows[chunkIdx];
      const slice = win.samples;
      postStatus(
        totalChunks > 1 ? `Part ${chunkIdx + 1} of ${totalChunks}` : '',
        'run',
        doneSamples / totalSamples,
      );
      if (slice.length < 1600) continue;

      const {features, frames} = computeMel128(slice, hann400, melFilterbank);
      if (frames < 8) continue;

      setGpuPace(gpuShare, slice.length);
      const runEncoder = async (session: ort.InferenceSession) => {
        const encInName = session.inputNames[0];
        const inTensor = new ort.Tensor('float32', features, [1, frames, 128]);
        try {
          const out = await session.run({[encInName]: inTensor});
          // Some phone graphics chips return NaN, which would decode to an empty transcript without any error.
          const data = out[session.outputNames[0]].data as Float32Array;
          if (cachedProvider === 'webgpu' && !data.every(Number.isFinite)) {
            throw new Error('WebGPU returned invalid numbers.');
          }
          return out;
        } finally {
          inTensor.dispose();
        }
      };

      let encOutMap: ort.InferenceSession.OnnxValueMapType;
      try {
        encOutMap = await runEncoder(cachedEncoderSession);
      } catch (runErr) {
        if (cachedProvider === 'webgpu' && cachedLayoutAttempted === 'NCHW') {
          await resetEncoderSession();
          cachedLayoutAttempted = 'NHWC';
          const encBuf = await getEncoderBuf();
          try {
            cachedEncoderSession = await createEncoderSession(encBuf, 'webgpu', 'NHWC');
            cachedEncBuf = null;
            encOutMap = await runEncoder(cachedEncoderSession);
          } catch {
            await resetEncoderSession();
            webgpuEncoderFailed = true;
            cachedProvider = 'wasm';
            postStatus(CPU_NOTICE, 'run', doneSamples / totalSamples);
            const fallbackBuf = await getEncoderBuf();
            cachedEncoderSession = await createEncoderSession(fallbackBuf, 'wasm');
            cachedEncBuf = null;
            encOutMap = await runEncoder(cachedEncoderSession);
          }
        } else if (cachedProvider === 'webgpu') {
          await resetEncoderSession();
          webgpuEncoderFailed = true;
          cachedProvider = 'wasm';
          postStatus(CPU_NOTICE, 'run', doneSamples / totalSamples);
          const fallbackBuf = await getEncoderBuf();
          cachedEncoderSession = await createEncoderSession(fallbackBuf, 'wasm');
          cachedEncBuf = null;
          encOutMap = await runEncoder(cachedEncoderSession);
        } else {
          throw runErr;
        }
      }

      const encOutName = cachedEncoderSession.outputNames[0];
      const encoded = encOutMap[encOutName];
      const steps = encoded.dims[1];
      const encData = encoded.data as Float32Array;

      const localWords = await greedyTDTDecode(
        cachedDecoderSession,
        encData,
        steps,
        cachedVocab,
        0,
      );
      words.push(...remapWordsToPackedSegments(localWords, win.segments));
      encoded.dispose();
      doneSamples += slice.length;
    }

    const processingMs = Math.round(performance.now() - inferStartMs);
    (self as unknown as Worker).postMessage({
      type: 'done',
      words,
      backend: cachedProvider,
      processingMs,
    });
  } catch (err) {
    (self as unknown as Worker).postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    working = null;
    finished();
  }
};

async function greedyTDTDecode(
  decoder: ort.InferenceSession,
  encData: Float32Array,
  steps: number,
  vocab: string[],
  baseTime: number,
): Promise<WordSpan[]> {
  const inEnc = findTensorName(decoder.inputNames, ['encoded', 'encoder_outputs', 'enc'], 0);
  const inTok = findTensorName(decoder.inputNames, ['token', 'targets', 'target'], 1);
  const inH = findTensorName(decoder.inputNames, ['h', 'states_1', 'state_h'], 2);
  const inC = findTensorName(decoder.inputNames, ['c', 'states_2', 'state_c'], 3);

  const outLogits = findTensorName(decoder.outputNames, ['logits', 'outputs', 'out'], 0);
  const outH = findTensorName(decoder.outputNames, ['h_out', 'out_h', 'states_1'], 1);
  const outC = findTensorName(decoder.outputNames, ['c_out', 'out_c', 'states_2'], 2);

  let h: ort.Tensor = new ort.Tensor('float32', new Float32Array(2 * 640), [2, 1, 640]);
  let c: ort.Tensor = new ort.Tensor('float32', new Float32Array(2 * 640), [2, 1, 640]);
  let prevToken = PHONON_BLANK_ID;
  let tokTensor: ort.Tensor = new ort.Tensor('int32', new Int32Array([prevToken]), [1]);
  let t = 0;
  let emittedAtStep = 0;

  const rawPieces: Array<{piece: string; step: number}> = [];

  try {
    while (t < steps) {
      const stepVec = encData.subarray(t * 640, (t + 1) * 640);
      const encTensor = new ort.Tensor('float32', stepVec, [1, 640]);
      let out: ort.InferenceSession.OnnxValueMapType;
      try {
        out = await decoder.run({
          [inEnc]: encTensor,
          [inTok]: tokTensor,
          [inH]: h,
          [inC]: c,
        });
      } finally {
        encTensor.dispose();
      }

      const logitsTensor = out[outLogits];
      const logits = logitsTensor.data as Float32Array;
      const token = argmaxRange(logits, 0, 8193);
      const dur = argmaxRange(logits, 8193, 8198);
      logitsTensor.dispose();

      if (token !== PHONON_BLANK_ID) {
        rawPieces.push({piece: vocab[token] ?? '', step: t});
        if (token !== prevToken) {
          prevToken = token;
          tokTensor.dispose();
          tokTensor = new ort.Tensor('int32', new Int32Array([prevToken]), [1]);
        }
        h.dispose();
        c.dispose();
        h = out[outH];
        c = out[outC];
        emittedAtStep += 1;
      } else {
        out[outH].dispose();
        out[outC].dispose();
      }

      if (dur > 0) {
        t += dur;
        emittedAtStep = 0;
      } else if (token === PHONON_BLANK_ID || emittedAtStep >= 10) {
        t += 1;
        emittedAtStep = 0;
      }
    }
  } finally {
    tokTensor.dispose();
    h.dispose();
    c.dispose();
  }

  return piecesToWords(rawPieces, baseTime);
}
