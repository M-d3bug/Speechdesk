import engineCode from '@browsermt/bergamot-translator/worker/bergamot-translator-worker.js?raw';

export interface TranslationModelData {
  model: ArrayBuffer;
  /** One for both languages, or one for each. */
  vocabs: ArrayBuffer[];
}

export interface TranslateRequest {
  wasm: ArrayBuffer;
  model: TranslationModelData;
  texts: string[];
}

export type TranslateMessage =
  | {type: 'progress'; done: number}
  | {type: 'done'; texts: string[]}
  | {type: 'error'; message: string};

/** Bergamot, the engine behind translation in Firefox. Its calls are not typed. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Engine = any;

const BATCH = 8;
const CONFIG = `beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
`;

/** Outside Firefox, the engine does its matrix work with functions of its own. */
const MATRIX_FUNCTIONS = {
  int8_prepare_a: 'int8PrepareAFallback',
  int8_prepare_b: 'int8PrepareBFallback',
  int8_prepare_b_from_transposed: 'int8PrepareBFromTransposedFallback',
  int8_prepare_b_from_quantized_transposed: 'int8PrepareBFromQuantizedTransposedFallback',
  int8_prepare_bias: 'int8PrepareBiasFallback',
  int8_multiply_and_add_bias: 'int8MultiplyAndAddBiasFallback',
  int8_select_columns_of_b: 'int8SelectColumnsOfBFallback',
};

const post = (message: TranslateMessage) => (self as unknown as Worker).postMessage(message);

function startEngine(wasm: ArrayBuffer): Promise<Engine> {
  return new Promise((resolve, reject) => {
    const engine: Engine = {
      instantiateWasm: (imports: WebAssembly.Imports, ready: (instance: WebAssembly.Instance) => void) => {
        const wasm_gemm = Object.fromEntries(
          Object.entries(MATRIX_FUNCTIONS).map(([name, own]) => [
            name,
            (...args: unknown[]) => engine.asm[own](...args),
          ]),
        );
        WebAssembly.instantiate(wasm, {...imports, wasm_gemm}).then((r) => ready(r.instance), reject);
        return {};
      },
      onRuntimeInitialized: () => resolve(engine),
      onAbort: () => reject(new Error('Not enough memory to translate.')),
    };
    new Function('Module', engineCode)(engine);
  });
}

function loadModel(engine: Engine, {model, vocabs}: TranslationModelData): Engine {
  const toMemory = (data: ArrayBuffer, alignment: number) => {
    const memory = new engine.AlignedMemory(data.byteLength, alignment);
    memory.getByteArrayView().set(new Int8Array(data));
    return memory;
  };
  const vocabList = new engine.AlignedMemoryList();
  for (const vocab of vocabs) vocabList.push_back(toMemory(vocab, 64));
  // Without the usual shortlist of likely words: in short texts it leaves out the right one, which gives broken words
  return new engine.TranslationModel(CONFIG, toMemory(model, 256), null, vocabList, null);
}

self.onmessage = async (e: MessageEvent<TranslateRequest>) => {
  const {wasm, model: data, texts} = e.data;
  try {
    const engine = await startEngine(wasm);
    const model = loadModel(engine, data);
    const service = new engine.BlockingService({cacheSize: 0});
    const translated: string[] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const input = new engine.VectorString();
      const options = new engine.VectorResponseOptions();
      const batch = texts.slice(i, i + BATCH);
      for (const text of batch) {
        input.push_back(text);
        options.push_back({qualityScores: false, alignment: false, html: false});
      }
      const responses = service.translate(model, input, options);
      batch.forEach((_, n) => translated.push(responses.get(n).getTranslatedText()));
      input.delete();
      options.delete();
      responses.delete();
      post({type: 'progress', done: translated.length});
    }
    post({type: 'done', texts: translated});
  } catch (err) {
    post({type: 'error', message: err instanceof Error ? err.message : 'The translation stopped unexpectedly.'});
  }
};
