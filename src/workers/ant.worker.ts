import {Voz} from '@desert-ant-labs/ant-web/voz';
import {Clear} from '@desert-ant-labs/clear';
import {Ear} from '@desert-ant-labs/ear';
import {Uhm} from '@desert-ant-labs/uhm';
import {Who} from '@desert-ant-labs/who';
import type {
  FillerSpan,
  LanguageCandidate,
  LufsPreset,
  SpeakerTurn,
  UhmBias,
  WordSpan,
} from '../types';
import {ANT_FETCH_SECONDS, ANT_STALL_SECONDS, loadAntWithRetry} from '../utils/antLoad';
import {packSpeechWindows, remapFillersToPackedSegments} from '../utils/audioMath';

export type AntMode = 'clear' | 'ear' | 'uhm' | 'who' | 'voz';

export interface AntLoadParams {
  assetsUrl: string;
  lowMemory: boolean;
  threads: number;
  hasWebGPU: boolean;
}

export type AntWorkerRequest =
  | {type: 'dispose'}
  | {
      type: 'run';
      mode: AntMode;
      samples: Float32Array;
      sampleRate: number;
      params: AntLoadParams;
      lufsPreset?: LufsPreset;
      uhmBias?: UhmBias;
      minSpeakerShare?: number;
    };

export type AntWorkerResult =
  | {
      mode: 'clear';
      samples: Float32Array;
      sampleRate: number;
      measuredLUFS: number | null;
      loadMs: number;
      inferMs: number;
    }
  | {
      mode: 'ear';
      language: string | null;
      isReliable: boolean;
      candidates: LanguageCandidate[];
      loadMs: number;
      inferMs: number;
    }
  | {
      mode: 'uhm';
      fillers: FillerSpan[];
      loadMs: number;
      inferMs: number;
      note?: string;
    }
  | {
      mode: 'who';
      turns: SpeakerTurn[];
      loadMs: number;
      inferMs: number;
    }
  | {
      mode: 'voz';
      words: WordSpan[];
      duration: number;
      processingTime: number;
      gpu: boolean;
      build?: string;
      gpuMode?: string;
      loadMs: number;
    };

export type AntWorkerResponse =
  | {type: 'status'; text: string; percent: number | null}
  | {type: 'done'; result: AntWorkerResult}
  | {type: 'disposed'}
  | {type: 'error'; message: string};

interface DisposableAnt {
  dispose: () => void;
}

interface ActiveAntEntry {
  mode: AntMode;
  lowMemory: boolean;
  threads: number;
  hasWebGPU: boolean;
  model: DisposableAnt;
}

const LABELS: Record<AntMode, string> = {
  clear: 'Clear',
  ear: 'Ear',
  uhm: 'Uhm',
  who: 'Who',
  voz: 'Voz',
};

let activeAnt: ActiveAntEntry | null = null;

function post(msg: AntWorkerResponse, transfer: Transferable[] = []) {
  (self as unknown as Worker).postMessage(msg, transfer);
}

function postStatus(text: string, percent: number | null = null) {
  post({type: 'status', text, percent});
}

function disposeActive(): boolean {
  if (!activeAnt) return false;
  const {model} = activeAnt;
  activeAnt = null;
  try {
    model.dispose();
  } catch {
    // Ignore double-dispose errors
  }
  return true;
}

function makeLoadOpts(params: AntLoadParams, label: string) {
  return {
    assetsUrl: params.assetsUrl,
    lowMemory: params.lowMemory,
    threads: params.threads,
    cache: true,
    stallSeconds: ANT_STALL_SECONDS,
    fetchSeconds: ANT_FETCH_SECONDS,
    onProgress: (fraction: number) => {
      if (fraction < 1) {
        postStatus(`Downloading ${label} (${Math.round(fraction * 100)}%)`, Math.round(fraction * 70));
      }
    },
  };
}

async function getOrLoadModel<T extends DisposableAnt>(
  mode: AntMode,
  params: AntLoadParams,
  loader: () => Promise<T>,
): Promise<{model: T; loadMs: number}> {
  if (
    activeAnt &&
    activeAnt.mode === mode &&
    activeAnt.lowMemory === params.lowMemory &&
    activeAnt.threads === params.threads &&
    activeAnt.hasWebGPU === params.hasWebGPU
  ) {
    return {model: activeAnt.model as T, loadMs: 0};
  }
  if (disposeActive()) {
    await new Promise((r) => setTimeout(r, 80));
  }
  const loadStart = performance.now();
  const model = await loadAntWithRetry(LABELS[mode], loader, {
    onRetry: (statusText) => {
      postStatus(statusText, 15);
    },
  });
  const loadMs = performance.now() - loadStart;
  activeAnt = {
    mode,
    lowMemory: params.lowMemory,
    threads: params.threads,
    hasWebGPU: params.hasWebGPU,
    model,
  };
  return {model, loadMs};
}

function toTransferable(samples: Float32Array): Float32Array {
  if (samples.byteOffset === 0 && samples.byteLength === samples.buffer.byteLength) {
    return samples;
  }
  return samples.slice();
}

self.onmessage = async (e: MessageEvent<AntWorkerRequest>) => {
  if (e.data.type === 'dispose') {
    const hadModel = disposeActive();
    // Allow nested antpar kernel threads to stop cleanly before the host terminates this worker.
    if (hadModel) {
      await new Promise((r) => setTimeout(r, 120));
    }
    post({type: 'disposed'});
    return;
  }

  const {mode, samples, sampleRate, params} = e.data;
  const durationSec = sampleRate > 0 ? samples.length / sampleRate : 0;

  try {
    if (mode === 'clear') {
      const {model: clear, loadMs} = await getOrLoadModel('clear', params, () =>
        Clear.load(makeLoadOpts(params, 'Clear')),
      );
      postStatus('Enhancing speech', 75);
      const inferStart = performance.now();
      const enhanced = await clear.enhance(samples, sampleRate, {
        targetLUFS: e.data.lufsPreset ?? 'spotify',
        outputSampleRate: 48000,
      });
      const inferMs = performance.now() - inferStart;
      const outSamples = toTransferable(enhanced.samples);
      post(
        {
          type: 'done',
          result: {
            mode: 'clear',
            samples: outSamples,
            sampleRate: enhanced.sampleRate || 48000,
            measuredLUFS: enhanced.measuredLUFS ?? null,
            loadMs,
            inferMs,
          },
        },
        [outSamples.buffer],
      );
      return;
    }

    if (mode === 'ear') {
      const {model: ear, loadMs} = await getOrLoadModel('ear', params, () =>
        Ear.load(makeLoadOpts(params, 'Ear')),
      );
      postStatus('Detecting spoken language (Ear)...', 75);
      const inferStart = performance.now();
      const id = await ear.identify(samples, sampleRate);
      const inferMs = performance.now() - inferStart;
      post({
        type: 'done',
        result: {
          mode: 'ear',
          language: id.language,
          isReliable: id.isReliable,
          candidates: id.candidates.slice(0, 5).map((c) => ({
            language: c.language,
            probability: c.probability,
          })),
          loadMs,
          inferMs,
        },
      });
      return;
    }

    if (mode === 'uhm') {
      const {model: uhm, loadMs} = await getOrLoadModel('uhm', params, () =>
        Uhm.load(makeLoadOpts(params, 'Uhm')),
      );
      postStatus('Scanning for filler words (Uhm)...', 75);
      const inferStart = performance.now();
      const bias: UhmBias = e.data.uhmBias ?? 'balanced';
      // Skip long silent pauses/intros/outros losslessly since fillers only occur in active vocal audio.
      const speechWindows = packSpeechWindows(samples, sampleRate, {
        maxWindowSec: 60,
        bridgeSec: 0.4,
        minSilenceSec: 0.8,
        padSec: 0.25,
        silenceRms: 0.002,
      });
      const activeSec = speechWindows.reduce((acc, w) => acc + w.durationSec, 0);
      const usePacked = speechWindows.length > 0 && activeSec < Math.max(0, durationSec * 0.9);
      let fillers: FillerSpan[];
      if (speechWindows.length === 0) {
        fillers = [];
      } else if (!usePacked) {
        const out = await uhm.detect(samples, sampleRate, {bias});
        fillers = out.fillers.map((f) => ({
          start: f.start,
          end: f.end,
          confidence: f.confidence,
          ...(f.type !== undefined ? {type: f.type} : {}),
        }));
      } else {
        const merged: FillerSpan[] = [];
        for (const win of speechWindows) {
          if (win.samples.length < 1600) continue;
          const out = await uhm.detect(win.samples, sampleRate, {bias});
          merged.push(...remapFillersToPackedSegments(out.fillers, win.segments));
        }
        fillers = merged.sort((a, b) => a.start - b.start);
      }
      const inferMs = performance.now() - inferStart;
      post({
        type: 'done',
        result: {
          mode: 'uhm',
          fillers,
          loadMs,
          inferMs,
          note: usePacked ? `packed ${activeSec.toFixed(1)}s/${durationSec.toFixed(1)}s` : undefined,
        },
      });
      return;
    }

    if (mode === 'who') {
      const {model: who, loadMs} = await getOrLoadModel('who', params, () =>
        Who.load(makeLoadOpts(params, 'Who')),
      );
      postStatus('Labeling speakers (Who)...', 75);
      const inferStart = performance.now();
      const diarized = await who.diarize(samples, {sampleRate});
      const inferMs = performance.now() - inferStart;
      const minShare = e.data.minSpeakerShare ?? 0;
      const filtered =
        minShare > 0 ? diarized.keepingSpeakers({minimumShare: minShare}) : diarized;
      const turns: SpeakerTurn[] = filtered.turns.map((t) => ({
        speaker: t.speaker,
        start: t.start,
        end: t.end,
      }));
      post({
        type: 'done',
        result: {
          mode: 'who',
          turns,
          loadMs,
          inferMs,
        },
      });
      return;
    }

    // mode === 'voz'
    const {model: voz, loadMs} = await getOrLoadModel('voz', params, () =>
      Voz.load({
        ...makeLoadOpts(params, 'Voz'),
        gpu: params.hasWebGPU,
      }),
    );
    const isGpu = Boolean(voz.info?.gpu);
    const backendLabel = isGpu ? 'WebGPU' : 'CPU';
    postStatus(`Transcribing (Voz · ${backendLabel})...`, 72);
    const out = await voz.transcribe(samples, {
      sampleRate,
      onProgress: (fraction) => {
        const pct = Math.min(99, Math.round(72 + fraction * 27));
        postStatus(`Transcribing (Voz · ${backendLabel}) ${Math.round(fraction * 100)}%`, pct);
      },
    });
    const info = voz.info as {build?: string; gpuMode?: string; gpu?: boolean} | undefined;
    post({
      type: 'done',
      result: {
        mode: 'voz',
        words: out.words.map((w) => ({text: w.text, start: w.start, end: w.end})),
        duration: out.duration || durationSec,
        processingTime: out.processingTime,
        gpu: isGpu,
        build: info?.build,
        gpuMode: info?.gpuMode,
        loadMs,
      },
    });
  } catch (err) {
    post({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
