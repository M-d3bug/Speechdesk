import {ArrowRight, Cpu, Plus, Upload, X} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import type {
  AppMode,
  BatchQueueItem,
  DeviceProfile,
  EngineChoice,
  LufsPreset,
  PipelineResult,
  TimestampGranularity,
  UhmBias,
  WhisperSize,
} from '../types';
import {groupWordsIntoLines} from '../utils/audioMath';
import type {BatchSummary} from '../utils/batchQueue';
import {getModelNote} from '../utils/modelGuide';
import {formatComputeModeLabel, WHISPER_LANGUAGE_OPTIONS} from '../utils/routing';
import {formatSpeakerLabel} from '../utils/transcriptEdit';
import {
  WORKFLOW_PRESETS,
  WORKFLOW_STEP_LABELS,
  getWorkflowPresetById,
} from '../utils/workflows';
import {BatchQueuePanel} from './BatchQueuePanel';
import {ModelIcon} from './ModelMarks';
import {VideoCaptionPreview} from './VideoCaptionPreview';
import {WaveformPlayer} from './WaveformPlayer';

export interface ToolMeta {
  id: AppMode;
  label: string;
  shortLabel: string;
  description: string;
}

const CHAIN_LABELS: Record<AppMode, string> = {
  transcribe: 'Transcribe',
  clear: 'Clear',
  uhm: 'Uhm',
  who: 'Who',
  ear: 'Ear',
};

interface ControlPanelProps {
  profile: DeviceProfile;
  queue: BatchQueueItem[];
  batchSummary: BatchSummary;
  singleItem: BatchQueueItem | null;
  singleFile: File | null;
  activeQueueId: string | null;
  isDragging: boolean;
  setIsDragging: (dragging: boolean) => void;
  mode: AppMode;
  activeTool: ToolMeta;
  standaloneUtilities: ToolMeta[];
  engine: EngineChoice;
  setEngine: (engine: EngineChoice) => void;
  whisperSize: WhisperSize;
  setWhisperSize: (size: WhisperSize) => void;
  whisperLanguage: string;
  setWhisperLanguage: (lang: string) => void;
  timestampGranularity: TimestampGranularity;
  setTimestampGranularity: (g: TimestampGranularity) => void;
  lufsPreset: LufsPreset;
  setLufsPreset: (p: LufsPreset) => void;
  uhmBias: UhmBias;
  setUhmBias: (b: UhmBias) => void;
  minSpeakerShare: number;
  setMinSpeakerShare: (v: number) => void;
  selectedPresetId: string | null;
  setSelectedPresetId: (id: string | null) => void;
  hideEnhanceTip: boolean;
  onDismissEnhanceTip: () => void;
  isRunning: boolean;
  statusText: string;
  progressPct: number | null;
  errorText: string;
  primaryCtaLabel: string;
  canStart: boolean;
  result: PipelineResult | null;
  hasChainSteps: boolean;
  combinedTranscript: string;
  activeAudioSrc: string | null;
  originalAudioUrl: string | null;
  abTrack: 'original' | 'processed';
  onSwitchAbTrack: (track: 'original' | 'processed') => void;
  isVideoPreviewAvailable: boolean;
  currentTimeSec: number;
  audioDurationSec: number;
  mediaRef: React.RefObject<HTMLMediaElement | null>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onLoadedMetadata: (dur: number) => void;
  onTimeUpdate: (t: number) => void;
  onSeeked: (t: number) => void;
  onSeek: (sec: number) => void;
  onRun: () => void;
  onCancel: () => void;
  onSelectTool: (nextMode: AppMode) => void;
  onAddFiles: (files: File[]) => void;
  onReplaceSingleFile: (files: File[]) => void;
  onLoadSample: () => void;
  onClearQueue: () => void;
  onSelectQueueItem: (id: string) => void;
  onRemoveQueueItem: (id: string) => void;
  onReorderQueue: (fromIdx: number, toIdx: number) => void;
  onChangeItemLanguage: (id: string, lang: string) => void;
  onRetryFailed: () => void;
  onChainBatch: (nextMode: AppMode) => void;
  onResetToOriginal: () => void;
  onDownloadCombinedTxt: () => void;
  onDownloadBatchZip: () => void;
}

export const ControlPanel: React.FC<ControlPanelProps> = ({
  profile,
  queue,
  batchSummary,
  singleItem,
  singleFile,
  activeQueueId,
  isDragging,
  setIsDragging,
  mode,
  activeTool,
  standaloneUtilities,
  engine,
  setEngine,
  whisperSize,
  setWhisperSize,
  whisperLanguage,
  setWhisperLanguage,
  timestampGranularity,
  setTimestampGranularity,
  lufsPreset,
  setLufsPreset,
  uhmBias,
  setUhmBias,
  minSpeakerShare,
  setMinSpeakerShare,
  selectedPresetId,
  setSelectedPresetId,
  hideEnhanceTip,
  onDismissEnhanceTip,
  isRunning,
  statusText,
  progressPct,
  errorText,
  primaryCtaLabel,
  canStart,
  result,
  hasChainSteps,
  combinedTranscript,
  activeAudioSrc,
  originalAudioUrl,
  abTrack,
  onSwitchAbTrack,
  isVideoPreviewAvailable,
  currentTimeSec,
  audioDurationSec,
  mediaRef,
  fileInputRef,
  onLoadedMetadata,
  onTimeUpdate,
  onSeeked,
  onSeek,
  onRun,
  onCancel,
  onSelectTool,
  onAddFiles,
  onReplaceSingleFile,
  onLoadSample,
  onClearQueue,
  onSelectQueueItem,
  onRemoveQueueItem,
  onReorderQueue,
  onChangeItemLanguage,
  onRetryFailed,
  onChainBatch,
  onResetToOriginal,
  onDownloadCombinedTxt,
  onDownloadBatchZip,
}) => {
  const [previewMode, setPreviewMode] = useState<'waveform' | 'video'>('video');

  const activePreset = useMemo(
    () => (mode === 'transcribe' ? getWorkflowPresetById(selectedPresetId) : null),
    [mode, selectedPresetId],
  );

  const showVideoElement = isVideoPreviewAvailable && previewMode === 'video';
  const computeLabel = formatComputeModeLabel(profile);
  const modelNote = getModelNote(mode, engine, whisperSize);

  const captionLines = useMemo(
    () => (showVideoElement && result ? groupWordsIntoLines(result.words) : []),
    [showVideoElement, result?.words],
  );

  const activeCaptionInfo = useMemo(() => {
    if (!result || currentTimeSec < 0) return null;
    const hit = captionLines.find(
      (l) => currentTimeSec >= l.start && currentTimeSec < Math.max(l.start + 0.15, l.end + 0.2),
    );
    if (!hit) return null;
    return {
      text: hit.text,
      speakerLabel:
        hit.speaker !== undefined ? formatSpeakerLabel(hit.speaker, result.speakerNames) : null,
    };
  }, [result, captionLines, currentTimeSec]);

  return (
    <aside
      aria-label="Source and controls"
      className="space-y-6 lg:sticky lg:top-[calc(var(--header-h,64px)+20px)] lg:pr-7 lg:border-r lg:border-[var(--border)] lg:min-h-[calc(100vh-112px)]"
    >
      {/* Source / Dropzone / Batch Queue Section */}
      <div className="space-y-3 pb-6 border-b border-[var(--border)]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-medium tracking-wide text-[var(--ink-muted)]">
            {queue.length > 1 ? `Queue (${queue.length})` : 'Source Media'}
          </h2>
          {queue.length === 0 && (
            <button
              type="button"
              onClick={onLoadSample}
              className="text-xs font-medium text-[var(--accent)] hover:text-[var(--accent-hover)] underline underline-offset-4 whitespace-nowrap"
            >
              Load 2s sample
            </button>
          )}
        </div>

        {queue.length === 0 ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const dropped = Array.from(e.dataTransfer.files || []);
              if (dropped.length > 0) onAddFiles(dropped);
            }}
            className={`swiss-btn border border-dashed rounded-md px-4 py-8 text-center ${
              isDragging
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-strong)] hover:border-[var(--ink)] bg-[var(--surface)]'
            }`}
          >
            <label className="cursor-pointer block">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="audio/*,video/*"
                className="sr-only"
                onChange={(e) => {
                  const picked = Array.from(e.target.files || []);
                  if (picked.length > 0) onAddFiles(picked);
                  e.currentTarget.value = '';
                }}
              />
              <div className="flex flex-col items-center gap-2">
                <span className="w-10 h-10 rounded-full bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center">
                  <Upload className="w-4 h-4 text-[var(--ink-secondary)]" aria-hidden="true" />
                </span>
                <span className="text-sm font-medium text-[var(--ink)]">
                  Drop media or browse
                </span>
                <span className="text-xs text-[var(--ink-muted)]">
                  MP4, MOV, WebM, MP3, WAV, M4A
                </span>
              </div>
            </label>
          </div>
        ) : singleFile ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isRunning) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (isRunning) return;
              const dropped = Array.from(e.dataTransfer.files || []);
              if (dropped.length > 0) onAddFiles(dropped);
            }}
            className={`rounded-lg border p-3 space-y-2.5 transition-colors ${
              isDragging
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--border)] bg-[var(--surface-muted)]'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--ink)] truncate">{singleFile.name}</p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-muted)] font-mono-nums mt-0.5">
                  <span>{(singleFile.size / (1024 * 1024)).toFixed(2)} MB</span>
                  {singleItem?.chainSteps && singleItem.chainSteps.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--accent)]">
                        {singleItem.chainSteps.map((s) => CHAIN_LABELS[s]).join(' → ')}
                      </span>
                    </>
                  )}
                  {singleItem?.carriedSpeakerTurns && singleItem.carriedSpeakerTurns.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{singleItem.carriedSpeakerTurns.length} turn(s)</span>
                    </>
                  )}
                </div>
              </div>
              {!isRunning && (
                <button
                  type="button"
                  onClick={onClearQueue}
                  aria-label="Remove selected file"
                  className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink)] rounded shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--ink)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md whitespace-nowrap ${
                  isRunning ? 'opacity-40 pointer-events-none' : 'cursor-pointer'
                }`}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add files
                <input
                  type="file"
                  multiple
                  accept="audio/*,video/*"
                  disabled={isRunning}
                  className="sr-only"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files || []);
                    if (picked.length > 0) onAddFiles(picked);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              <label
                className={`px-2.5 py-1 text-xs font-medium text-[var(--ink)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded-md whitespace-nowrap ${
                  isRunning ? 'opacity-40 pointer-events-none' : 'cursor-pointer'
                }`}
              >
                Replace
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="audio/*,video/*"
                  disabled={isRunning}
                  className="sr-only"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files || []);
                    if (picked.length > 0) onReplaceSingleFile(picked);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              {!isRunning && singleItem?.chainSteps && singleItem.chainSteps.length > 0 && (
                <button
                  type="button"
                  onClick={onResetToOriginal}
                  className="text-xs text-[var(--ink-secondary)] underline underline-offset-4 hover:text-[var(--accent)]"
                >
                  Reset to original
                </button>
              )}
            </div>
          </div>
        ) : (
          <BatchQueuePanel
            queue={queue}
            summary={batchSummary}
            mode={mode}
            engine={engine}
            activeItemId={activeQueueId}
            isRunning={isRunning}
            hasCombinedTranscript={combinedTranscript.length > 0}
            hasChainSteps={hasChainSteps}
            onChainToMode={onChainBatch}
            onResetOriginals={onResetToOriginal}
            onReorderItem={onReorderQueue}
            onChangeItemLanguage={onChangeItemLanguage}
            onAddFiles={onAddFiles}
            onSelectItem={onSelectQueueItem}
            onRemoveItem={onRemoveQueueItem}
            onRetryFailed={onRetryFailed}
            onClearQueue={onClearQueue}
            onDownloadCombinedTxt={onDownloadCombinedTxt}
            onDownloadZip={onDownloadBatchZip}
          />
        )}
      </div>

      {/* Interactive Audio / Video Preview Section */}
      {activeAudioSrc && (
        <div className="swiss-reveal space-y-3 pb-6 border-b border-[var(--border)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-medium tracking-wide text-[var(--ink-muted)]">
              {showVideoElement ? 'Video Preview' : 'Audio Preview'}
            </h2>
            <div className="flex items-center gap-1.5">
              {isVideoPreviewAvailable && (
                <div
                  role="group"
                  aria-label="Preview view mode"
                  className="inline-flex rounded-md border border-[var(--border-strong)] bg-[var(--surface-muted)] p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={previewMode === 'waveform'}
                    onClick={() => setPreviewMode('waveform')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      previewMode === 'waveform'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Waveform
                  </button>
                  <button
                    type="button"
                    aria-pressed={previewMode === 'video'}
                    onClick={() => setPreviewMode('video')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      previewMode === 'video'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Video
                  </button>
                </div>
              )}

              {originalAudioUrl && (
                <div
                  role="group"
                  aria-label="Compare original and processed audio"
                  className="inline-flex rounded-md border border-[var(--border-strong)] bg-[var(--surface-muted)] p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={abTrack === 'original'}
                    onClick={() => onSwitchAbTrack('original')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      abTrack === 'original'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Original
                  </button>
                  <button
                    type="button"
                    aria-pressed={abTrack === 'processed'}
                    onClick={() => onSwitchAbTrack('processed')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      abTrack === 'processed'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Processed
                  </button>
                </div>
              )}
            </div>
          </div>

          {showVideoElement ? (
            <VideoCaptionPreview
              src={activeAudioSrc}
              mediaRef={mediaRef}
              activeCaption={activeCaptionInfo?.text ?? null}
              speakerLabel={activeCaptionInfo?.speakerLabel}
              onLoadedMetadata={onLoadedMetadata}
              onTimeUpdate={onTimeUpdate}
              onSeeked={onSeeked}
            />
          ) : (
            <audio
              ref={mediaRef as React.RefObject<HTMLAudioElement | null>}
              src={activeAudioSrc}
              preload="metadata"
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur) && dur > 0) onLoadedMetadata(dur);
              }}
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onSeeked={(e) => onSeeked(e.currentTarget.currentTime)}
              className="hidden"
            />
          )}

          <WaveformPlayer
            src={activeAudioSrc}
            currentTimeSec={currentTimeSec}
            durationSec={audioDurationSec}
            audioRef={mediaRef}
            fillers={result?.mode === 'uhm' ? result.fillers : undefined}
            excludedFillerIndices={
              result?.mode === 'uhm' ? result.excludedFillerIndices : undefined
            }
            onSeek={onSeek}
          />
        </div>
      )}

      {/* Tool Options & Run Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-medium tracking-wide text-[var(--ink-muted)]">
            {activeTool.shortLabel} Settings
          </h2>
          <span
            title={
              profile.crossOriginIsolated
                ? `Multi-threaded WASM active (${profile.threads} threads)${profile.hasWebGPU ? ' + WebGPU' : ''}`
                : `Single-threaded CPU WASM (1 thread · crossOriginIsolated unavailable)${profile.hasWebGPU ? ' + WebGPU' : ''}`
            }
            className="inline-flex items-center gap-1 text-[11px] font-mono-nums text-[var(--ink-muted)] whitespace-nowrap"
          >
            <Cpu className="w-3 h-3 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            {computeLabel}
          </span>
        </div>

        {mode === 'transcribe' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="engine-select"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Model
                </label>
                <select
                  id="engine-select"
                  value={engine}
                  onChange={(e) => setEngine(e.target.value as EngineChoice)}
                  className="w-full bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded-md px-2.5 py-2 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                >
                  <option value="voz">Voz (Fast · 25 EU languages)</option>
                  <option value="whisper">Whisper (99+ languages)</option>
                  <option value="phonon">Phonon-2.5 (ONNX · 25 EU)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="timestamp-granularity"
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Timestamps
                </label>
                <select
                  id="timestamp-granularity"
                  value={timestampGranularity}
                  onChange={(e) => setTimestampGranularity(e.target.value as TimestampGranularity)}
                  className="w-full bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded-md px-2.5 py-2 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                >
                  <option value="segment">Balanced phrases (Fast)</option>
                  <option value="word">Word-synced (Precise)</option>
                </select>
              </div>

              {engine === 'whisper' && (
                <>
                  <div className="space-y-1">
                    <label
                      htmlFor="whisper-lang"
                      className="block text-xs font-medium text-[var(--ink-secondary)]"
                    >
                      Spoken Language
                    </label>
                    <select
                      id="whisper-lang"
                      value={whisperLanguage}
                      onChange={(e) => setWhisperLanguage(e.target.value)}
                      className="w-full bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded-md px-2.5 py-2 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                    >
                      {WHISPER_LANGUAGE_OPTIONS.map((opt) => (
                        <option key={opt.code} value={opt.code}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="whisper-size"
                      className="block text-xs font-medium text-[var(--ink-secondary)]"
                    >
                      Whisper Variant
                    </label>
                    <select
                      id="whisper-size"
                      value={whisperSize}
                      onChange={(e) => setWhisperSize(e.target.value as WhisperSize)}
                      className="w-full bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded-md px-2.5 py-2 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                    >
                      <option value="tiny">Tiny (Fastest · ~40 MB)</option>
                      <option value="base">Base (Balanced · ~75 MB)</option>
                      <option value="small">Small (Accurate · ~240 MB)</option>
                      <option value="turbo">Large v3 Turbo (~540 MB)</option>
                    </select>
                  </div>
                </>
              )}
            </div>

            <div className="pt-3 border-t border-[var(--border)] space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="workflow-preset"
                  className="text-xs font-medium text-[var(--ink-muted)] whitespace-nowrap shrink-0"
                >
                  Workflow
                </label>
                <select
                  id="workflow-preset"
                  aria-label="Workflow preset"
                  disabled={isRunning}
                  value={selectedPresetId ?? ''}
                  onChange={(e) => setSelectedPresetId(e.target.value || null)}
                  className="flex-1 min-w-0 bg-[var(--surface-muted)] border border-[var(--border)] hover:border-[var(--border-strong)] rounded-md px-2.5 py-1.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-40"
                >
                  <option value="">Single step (Direct transcribe)</option>
                  {WORKFLOW_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>

              {activePreset && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[var(--surface-muted)] border border-[var(--border)] text-[11px] text-[var(--ink-secondary)]">
                  <div
                    className="flex flex-wrap items-center gap-1 min-w-0"
                    title={activePreset.description}
                  >
                    {activePreset.steps.map((step, idx) => (
                      <React.Fragment key={step}>
                        {idx > 0 && (
                          <ArrowRight
                            className="w-2.5 h-2.5 text-[var(--ink-muted)] shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="inline-flex items-center gap-1 whitespace-nowrap">
                          {step !== 'transcribe' && (
                            <ModelIcon mode={step} className="w-3.5 h-2.5 text-[var(--ink)]" />
                          )}
                          <span>{WORKFLOW_STEP_LABELS[step]}</span>
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setSelectedPresetId(null)}
                    className="text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0 disabled:opacity-40"
                  >
                    Reset
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {mode === 'clear' && (
          <div className="space-y-1.5">
            <label
              htmlFor="lufs-select"
              className="block text-xs font-medium text-[var(--ink-secondary)]"
            >
              Loudness Target
            </label>
            <select
              id="lufs-select"
              value={lufsPreset}
              onChange={(e) => setLufsPreset(e.target.value as LufsPreset)}
              className="w-full bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded-md px-3 py-2 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="spotify">Spotify (-14 LUFS)</option>
              <option value="applePodcasts">Apple Podcasts (-19 LUFS)</option>
              <option value="youtube">YouTube (-14 LUFS)</option>
              <option value="broadcast">Broadcast EBU R128 (-23 LUFS)</option>
            </select>
          </div>
        )}

        {mode === 'uhm' && (
          <div className="space-y-1.5">
            <label
              htmlFor="uhm-bias"
              className="block text-xs font-medium text-[var(--ink-secondary)]"
            >
              Detection Sensitivity
            </label>
            <select
              id="uhm-bias"
              value={uhmBias}
              onChange={(e) => setUhmBias(e.target.value as UhmBias)}
              className="w-full bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded-md px-3 py-2 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="precision">Precision (fewer false positives)</option>
              <option value="balanced">Balanced (default)</option>
              <option value="recall">Recall (catch more fillers)</option>
            </select>
          </div>
        )}

        {mode === 'who' && (
          <div className="space-y-1.5">
            <label
              htmlFor="speaker-share"
              className="block text-xs font-medium text-[var(--ink-secondary)]"
            >
              Minimum Speaker Share:{' '}
              <span className="font-mono-nums text-[var(--ink)]">
                {Math.round(minSpeakerShare * 100)}%
              </span>
            </label>
            <input
              id="speaker-share"
              type="range"
              min={0}
              max={0.25}
              step={0.05}
              value={minSpeakerShare}
              onChange={(e) => setMinSpeakerShare(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
          </div>
        )}

        <div
          role="note"
          aria-label="About this model"
          className="rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2.5 space-y-1 text-xs leading-relaxed"
        >
          <p className="text-[var(--ink)]">
            <span className="font-semibold">Best for:</span> {modelNote.bestFor}
          </p>
          <p className="text-[var(--ink-muted)]">{modelNote.keepInMind}</p>
        </div>

        {/* Primary Action CTA + Status */}
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canStart}
              onClick={onRun}
              className="swiss-btn flex-1 py-2.5 px-4 text-sm font-medium text-[var(--accent-ink)] bg-[var(--accent-btn)] hover:bg-[var(--accent-btn-hover)] disabled:bg-[var(--surface-hover)] disabled:text-[var(--ink-muted)] disabled:border disabled:border-[var(--border)] disabled:cursor-not-allowed rounded cursor-pointer whitespace-nowrap"
            >
              {primaryCtaLabel}
            </button>

            {isRunning && (
              <button
                type="button"
                onClick={onCancel}
                className="swiss-btn py-2.5 px-3.5 text-sm font-medium text-[var(--ink)] bg-transparent hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          {statusText && (
            <p
              role="status"
              title={statusText}
              className="text-xs text-[var(--ink-secondary)] font-mono-nums truncate"
            >
              {statusText}
            </p>
          )}

          {isRunning && progressPct !== null && (
            <div
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              className="swiss-progress-track w-full h-[3px] bg-[var(--border)] rounded-full"
            >
              <div
                className="swiss-progress-fill h-full bg-[var(--accent)]"
                style={{width: `${Math.max(4, Math.min(100, progressPct))}%`}}
              />
            </div>
          )}

          {errorText && (
            <p
              role="alert"
              className="text-xs text-[var(--danger)] border border-[var(--danger-border)] bg-[var(--danger-soft)] rounded-md px-3 py-2"
            >
              {errorText}
            </p>
          )}
        </div>

        {mode === 'transcribe' && !hideEnhanceTip && (
          <div
            role="note"
            className="pt-4 border-t border-[var(--border)] flex items-start justify-between gap-2 text-[11px] text-[var(--ink-muted)]"
          >
            <div className="space-y-2 leading-relaxed">
              <span>Enhance before transcribing:</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {standaloneUtilities.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => onSelectTool(tool.id)}
                    className="swiss-btn model-mark-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--ink)] bg-transparent hover:bg-[var(--surface-hover)] border border-[var(--border-strong)] rounded whitespace-nowrap cursor-pointer"
                  >
                    <ModelIcon mode={tool.id} className="w-3.5 h-2.5 text-[var(--ink)]" />
                    <span>{CHAIN_LABELS[tool.id]}</span>
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={onDismissEnhanceTip}
              aria-label="Dismiss enhancement tip"
              className="swiss-btn p-1 text-[var(--ink-muted)] hover:text-[var(--ink)] rounded shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
