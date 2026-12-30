import type {Summary} from '../types';
import {
  type SummaryService,
  type SummarySetup,
  charLimit,
  ON_DEVICE,
  parseSetup,
  parseSummary,
  partPrompt,
  secondsToWait,
  splitText,
  summaryPrompt,
  summaryService,
} from '../utils/summary';

const SETUP_KEY = 'speechdesk_summary_v1';
/** Longer than this means the limit for the day is reached. */
const MAX_WAIT_SEC = 90;
const MAX_TRIES = 4;

export function loadSummarySetup(): SummarySetup {
  try {
    return parseSetup(localStorage.getItem(SETUP_KEY));
  } catch {
    return parseSetup(null);
  }
}

export function saveSummarySetup(setup: SummarySetup): void {
  try {
    localStorage.setItem(SETUP_KEY, JSON.stringify(setup));
  } catch {
    // Private mode: the key only lasts until the sheet is closed
  }
}

export function forgetSummarySetup(): void {
  try {
    localStorage.removeItem(SETUP_KEY);
  } catch {
    // Nothing was saved
  }
}

class ServiceError extends Error {
  constructor(
    message: string,
    readonly waitSec?: number,
  ) {
    super(message);
  }
}

async function request(
  service: SummaryService,
  key: string,
  path: string,
  signal: AbortSignal | undefined,
  body?: object,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> =
    service.id === 'anthropic'
      ? {'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true'}
      : {authorization: `Bearer ${key}`};
  if (body) headers['content-type'] = 'application/json';
  let res: Response;
  let raw: string;
  try {
    res = await fetch(service.baseUrl + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body && JSON.stringify(body),
      signal,
    });
    raw = await res.text();
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ServiceError(`Could not reach ${service.name}. Check your internet connection and try again.`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    json = {};
  }
  if (res.ok) return json as Record<string, unknown>;

  // Gemini puts its errors in a list
  const {error, detail, message} = (Array.isArray(json) ? json[0] : json) as {
    error?: {message?: string};
    detail?: unknown;
    message?: string;
  };
  const said = String(error?.message ?? message ?? (typeof detail === 'string' ? detail : ''));
  if (res.status === 401 || (res.status === 400 && /api key/i.test(said))) {
    throw new ServiceError(`${service.name} did not accept this key. Check that you copied all of it.`);
  }
  if (res.status === 429) {
    const wait = secondsToWait(said, res.headers.get('retry-after'));
    throw new ServiceError(
      `You have reached the limit of ${service.name} for now. Try again later, or choose another service.`,
      wait ?? 30,
    );
  }
  if (res.status >= 500) {
    throw new ServiceError(`${service.name} is too busy right now. Try again in a moment.`, 5);
  }
  throw new ServiceError(`${service.name} answered: ${said.slice(0, 200) || `error ${res.status}`}`);
}

/** Checks a key, without using up any of the plan, and finds the models it can use. */
export async function findModels(service: SummaryService, key: string): Promise<string[]> {
  // This service lists its models for everyone, so the key needs a check of its own
  if (service.id === 'openrouter') await request(service, key, '/key', undefined);
  const list = await request(service, key, service.id === 'anthropic' ? '/models?limit=100' : '/models', undefined);
  const models = service.pickModels([...new Set((list.data as Array<{id: string}>).map((m) => m.id))]);
  if (models.length === 0) throw new ServiceError(`${service.name} has no model for this key that can write summaries.`);
  return models;
}

const pause = (sec: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, sec * 1000);
    signal.addEventListener('abort', stop, {once: true});
  });

async function ask(
  service: SummaryService,
  {key, model}: {key: string; model: string},
  instructions: string,
  text: string,
  onWait: () => void,
  signal: AbortSignal,
): Promise<string> {
  const user = {role: 'user', content: `<text>\n${text}\n</text>`};
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    try {
      let answer: string | undefined;
      if (service.id === 'anthropic') {
        const res = await request(service, key, '/messages', signal, {
          model,
          max_tokens: 8000,
          system: instructions,
          messages: [user],
        });
        answer = (res.content as Array<{type: string; text?: string}>)
          ?.filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('');
      } else {
        const res = await request(service, key, '/chat/completions', signal, {
          model,
          messages: [{role: 'system', content: instructions}, user],
        });
        answer = (res.choices as Array<{message?: {content?: string}}>)?.[0]?.message?.content;
      }
      if (answer?.trim()) return answer;
      throw new ServiceError(`${service.name} sent an empty answer. Try again, or choose another model.`);
    } catch (err) {
      const wait = err instanceof ServiceError ? err.waitSec : undefined;
      if (wait === undefined || wait > MAX_WAIT_SEC || attempt === MAX_TRIES) throw err;
      onWait();
      await pause(wait + 1, signal);
    }
  }
}

/** With a service, only the text is sent, straight from this device. */
export async function summarize(
  text: string,
  setup: SummarySetup,
  language: string,
  threads: number,
  onProgress: (text: string) => void,
  signal: AbortSignal,
): Promise<Summary> {
  if (setup.service === ON_DEVICE) {
    const {summarizeOnDevice} = await import('./deviceSummarizer');
    return summarizeOnDevice(text, language, threads, onProgress, signal);
  }
  const service = summaryService(setup.service);
  const access = setup.connected[setup.service]!;
  const askFor = (doing: string, instructions: string, content: string) => {
    onProgress(doing);
    return ask(service, access, instructions, content, () => onProgress(`${doing}, waiting for ${service.name}`), signal);
  };

  const maxChars = charLimit(text, service.maxChars);

  let material = text;
  let fromNotes = false;
  // Notes on many parts can still be too long, so they may need another round
  while (material.length > maxChars) {
    const parts = splitText(material, maxChars);
    const notes: string[] = [];
    for (const [i, part] of parts.entries()) {
      notes.push(await askFor(`Reading part ${i + 1} of ${parts.length}`, partPrompt(language), part));
    }
    const joined = notes.join('\n');
    if (joined.length >= material.length) throw new Error('This model did not shorten the text. Choose another one.');
    material = joined;
    fromNotes = true;
  }
  const summary = parseSummary(await askFor('Writing', summaryPrompt(language, fromNotes), material));
  if (!summary.text && summary.points.length === 0) {
    throw new Error(`${service.name} sent an empty answer. Try again, or choose another model.`);
  }
  return summary;
}
