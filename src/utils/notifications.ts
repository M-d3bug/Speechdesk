import type {AppMode} from '../types';
import {WORKFLOW_STEP_LABELS} from './workflows';

export interface StageTiming {
  mode: AppMode;
  ms: number;
}

export interface CompletionNotificationInput {
  ok: boolean;
  label: string;
  completedCount: number;
  failedCount: number;
  isBatch: boolean;
  elapsedMs: number;
  stageTimings?: StageTiming[];
  errorMessage?: string;
}

export interface CompletionNotificationPayload {
  title: string;
  body: string;
}

export function formatElapsedCompact(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatStageTimings(timings: StageTiming[] = []): string {
  return timings
    .filter((t) => Number.isFinite(t.ms) && t.ms >= 0)
    .map((t) => `${WORKFLOW_STEP_LABELS[t.mode]} ${formatElapsedCompact(t.ms)}`)
    .join(' · ');
}

export function buildCompletionNotification(
  input: CompletionNotificationInput,
): CompletionNotificationPayload {
  const elapsed = formatElapsedCompact(input.elapsedMs);
  const timingSummary = formatStageTimings(input.stageTimings);

  if (!input.ok) {
    const title = `${input.label} failed`;
    const base = input.isBatch
      ? `All ${input.failedCount} file(s) failed after ${elapsed}.`
      : input.errorMessage
        ? `${input.errorMessage}`
        : `Stopped with an error after ${elapsed}.`;
    return {
      title,
      body: timingSummary ? `${base} (${timingSummary})` : base,
    };
  }

  if (input.isBatch) {
    const title =
      input.failedCount > 0
        ? `${input.label} finished (${input.completedCount} done, ${input.failedCount} failed)`
        : `${input.label} finished (${input.completedCount} files)`;
    const body = timingSummary
      ? `Completed in ${elapsed} · ${timingSummary}`
      : `Completed in ${elapsed}`;
    return {title, body};
  }

  const title = `${input.label} complete`;
  const body = timingSummary
    ? `Done in ${elapsed} · ${timingSummary}`
    : `Done in ${elapsed}`;
  return {title, body};
}
