import compatWasmUrl from '@wllama/wllama-compat/wasm/wllama.wasm?url';
import {type ChatCompletionMessage, Wllama} from '@wllama/wllama';
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url';
import type {Summary} from '../types';
import {charLimit, DEVICE_QUESTIONS, dropUnfinished, parseSummary, splitText} from '../utils/summary';
import {downloadModel} from './cache';
import {disposeWarmWorkersAsync} from './pipeline';

/** LFM2.5-350M by Liquid AI, in a version that was trained to be stored in 4 bits. Fixed to one version. */
const MODEL_URL =
  'https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF/resolve/657e078c94084481950a2d555a941481f715536b/LFM2.5-350M-QAD-Q4_0.gguf';
const MODEL_BYTES = 219_312_832;

/** Room for one part, the questions and the answers. More room takes more memory. */
const CONTEXT_TOKENS = 4096;
/** With longer parts, the model only remembers how they began. */
const PART_CHARS = 3500;

/**
 * Runs on the processor only. It is a small model, and a phone needs its graphics chip for the screen.
 * The model is in memory just for this one summary.
 */
export async function summarizeOnDevice(
  text: string,
  language: string,
  threads: number,
  onProgress: (text: string) => void,
  signal: AbortSignal,
): Promise<Summary> {
  onProgress('Downloading, 0%');
  const model = await downloadModel(
    MODEL_URL,
    (loaded) => onProgress(`Downloading, ${Math.floor((100 * loaded) / MODEL_BYTES)}%`),
    signal,
  );
  onProgress('Loading the model');
  await disposeWarmWorkersAsync();
  signal.throwIfAborted();

  const wllama = new Wllama({default: wasmUrl}, {suppressNativeLog: true});
  // For browsers without the newest processor instructions, such as Safari
  wllama.setCompat({wasm: compatWasmUrl});
  const stop = () => void wllama.exit();
  signal.addEventListener('abort', stop);

  const ask = async (messages: ChatCompletionMessage[], maxTokens: number, onRead: (part: number) => void) => {
    let answer = '';
    let isCut = false;
    await wllama.createChatCompletion({
      messages,
      max_tokens: maxTokens,
      temperature: 0,
      // The engine knows this one, but the types of the package do not
      ...{repeat_penalty: 1.05},
      stream: true,
      return_progress: true,
      onData: ({choices, prompt_progress: read}) => {
        if (read) onRead(read.processed / read.total);
        answer += choices[0]?.delta?.content ?? '';
        isCut ||= choices[0]?.finish_reason === 'length';
      },
    });
    return isCut ? dropUnfinished(answer) : answer;
  };

  try {
    await wllama.loadModel([model], {n_gpu_layers: 0, n_threads: threads, n_ctx: CONTEXT_TOKENS, n_batch: 128});
    const questions = DEVICE_QUESTIONS(language);
    const limit = charLimit(text, PART_CHARS);
    let material = text;
    // An hour of speech becomes notes on its parts first
    while (material.length > limit) {
      // About equal parts, so the last one is not just a few words
      const share = (1.1 * material.length) / Math.ceil(material.length / limit);
      const parts = splitText(material, Math.min(limit, share));
      const notes: string[] = [];
      for (const [i, part] of parts.entries()) {
        const report = (read: number) => onProgress(`Reading, ${Math.floor((100 * (i + read)) / parts.length)}%`);
        report(0);
        const answer = await ask([{role: 'user', content: questions.notes(part)}], 220, report);
        notes.push(...parseSummary(answer).points.map((p) => `- ${p}`));
      }
      const joined = notes.join('\n');
      if (joined.length >= material.length) break;
      material = joined;
    }

    const first: ChatCompletionMessage = {role: 'user', content: questions.summary(material.slice(0, limit))};
    onProgress(material === text ? 'Reading, 0%' : 'Writing');
    const overview = await ask([first], 160, (read) =>
      onProgress(material === text && read < 1 ? `Reading, ${Math.floor(100 * read)}%` : 'Writing'),
    );
    onProgress('Writing');
    // In the same conversation, so it does not have to read everything again
    const list = await ask(
      [first, {role: 'assistant', content: overview}, {role: 'user', content: questions.points}],
      240,
      () => {},
    );
    const {text: summary, points} = parseSummary(overview);
    return {text: summary || points.join(' '), points: parseSummary(list).points};
  } catch (err) {
    signal.throwIfAborted();
    throw err;
  } finally {
    signal.removeEventListener('abort', stop);
    await wllama.exit();
  }
}
