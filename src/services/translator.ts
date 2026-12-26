import wasmUrl from '@browsermt/bergamot-translator/worker/bergamot-translator-worker.wasm?url';
import type {WordSpan} from '../types';
import {toSentences, toTranslatedWords, translationSteps} from '../utils/translation';
import type {TranslateMessage, TranslateRequest, TranslationModelData} from '../workers/translate.worker';
import {fetchWithModelCache, removeFromModelCache} from './cache';

interface ModelFile {
  type: string;
  size: number;
  sha256: string;
  /** Index of a source, and the path there. */
  copies: Array<[number, string]>;
}

/**
 * The open models Mozilla made for Firefox. Its own server only answers Firefox, so they come from public copies.
 * Every file is checked against the fingerprint Mozilla publishes, so it does not matter who made the copy.
 */
const loadModelList = async () => {
  const {default: list} = await import('../utils/translationModels.json');
  return list as unknown as {sources: string[]; models: Record<string, ModelFile[]>};
};

/** Megabytes to download for each step, such as "en>fr". */
export async function loadModelSizes(): Promise<Record<string, number>> {
  const {models} = await loadModelList();
  return Object.fromEntries(
    Object.entries(models).map(([step, files]) => [step, files.reduce((sum, f) => sum + f.size, 0) / 1e6]),
  );
}

async function isIntact(data: ArrayBuffer, sha256: string): Promise<boolean> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') === sha256;
}

async function loadFile(
  file: ModelFile,
  sources: string[],
  onLoaded: (bytes: number) => void,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  const urls = file.copies.map(([source, path]) => `https://huggingface.co/${sources[source]}${path}`);
  // The one that is on this device already goes first
  const saved = await Promise.all(urls.map((url) => caches.match(url)));
  urls.sort((a, b) => Number(!saved[urls.indexOf(a)]) - Number(!saved[urls.indexOf(b)]));
  let failure: unknown;
  for (const url of urls) {
    try {
      const data = await fetchWithModelCache(url, onLoaded, signal);
      if (await isIntact(data, file.sha256)) return data;
      await removeFromModelCache(url);
      failure = new Error('A translation file arrived damaged. Try again.');
    } catch (err) {
      if (signal.aborted) throw err;
      failure = err;
    }
  }
  throw failure;
}

async function loadStep(
  step: string,
  onLoaded: (part: number) => void,
  signal: AbortSignal,
): Promise<TranslationModelData> {
  const {sources, models} = await loadModelList();
  const files = models[step];
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const loaded = files.map(() => 0);
  const data = await Promise.all(
    files.map((file, i) =>
      loadFile(
        file,
        sources,
        (bytes) => {
          loaded[i] = bytes;
          onLoaded(loaded.reduce((a, b) => a + b, 0) / total);
        },
        signal,
      ),
    ),
  );
  const ofType = (...types: string[]) => data.filter((_, i) => types.includes(files[i].type));
  return {
    model: ofType('model')[0],
    lex: ofType('lex')[0],
    vocabs: [...ofType('vocab', 'srcvocab'), ...ofType('trgvocab')],
  };
}

export interface TranslationProgress {
  text: string;
  percent: number;
}

async function runModel(
  request: TranslateRequest,
  onDone: (sentences: number) => void,
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted();
  onDone(0);
  const worker = new Worker(new URL('../workers/translate.worker.ts', import.meta.url), {type: 'module'});
  try {
    return await new Promise<string[]>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once: true});
      worker.onerror = (e) => reject(new Error(e.message || 'The translation stopped unexpectedly.'));
      worker.onmessage = ({data}: MessageEvent<TranslateMessage>) => {
        if (data.type === 'progress') onDone(data.done);
        else if (data.type === 'done') resolve(data.texts);
        else reject(new Error(data.message));
      };
      const {model, lex, vocabs} = request.model;
      worker.postMessage(request, [model, lex, ...vocabs]);
    });
  } finally {
    worker.terminate();
  }
}

export async function translateWords(
  words: WordSpan[],
  from: string,
  to: string,
  onProgress: (progress: TranslationProgress) => void,
  signal: AbortSignal,
): Promise<WordSpan[]> {
  const steps = translationSteps(from, to);
  const parts = steps.map(() => 0);
  const report = () =>
    onProgress({
      text: 'Downloading',
      percent: Math.round((100 * parts.reduce((a, b) => a + b, 0)) / parts.length),
    });
  report();
  const [wasm, ...models] = await Promise.all([
    fetchWithModelCache(new URL(wasmUrl, location.href).href, undefined, signal),
    ...steps.map((step, i) =>
      loadStep(
        step,
        (part) => {
          parts[i] = part;
          report();
        },
        signal,
      ),
    ),
  ]);
  const sentences = toSentences(words, from);
  let texts = sentences.map((s) => s.text);
  // One model at a time, each in a worker of its own, so a translation through English needs no more memory
  for (const [i, model] of models.entries()) {
    texts = await runModel(
      {wasm, model, texts},
      (done) =>
        onProgress({
          text: 'Translating',
          percent: Math.round((100 * (i + done / texts.length)) / models.length),
        }),
      signal,
    );
  }
  return toTranslatedWords(sentences, texts);
}
