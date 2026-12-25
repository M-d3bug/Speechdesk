import {Pause, Play} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {SAMPLED_PEAKS_MIN_BYTES, computeSampledPeaks} from '../services/waveformPeaks';
import type {FillerSpan} from '../types';
import {formatClockShort} from '../utils/audioMath';

interface WaveformPlayerProps {
  src: string;
  currentTimeSec: number;
  durationSec?: number;
  audioRef: React.RefObject<HTMLMediaElement | null>;
  fillers?: FillerSpan[];
  excludedFillerIndices?: number[];
  onSeek: (sec: number) => void;
}

const BAR_COUNT = 64;

export const WaveformPlayer: React.FC<WaveformPlayerProps> = ({
  src,
  currentTimeSec,
  durationSec = 0,
  audioRef,
  fillers = [],
  excludedFillerIndices = [],
  onSeek,
}) => {
  const [peaks, setPeaks] = useState<number[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [localDuration, setLocalDuration] = useState(durationSec);
  const [dragRatio, setDragRatio] = useState<number | null>(null);

  useEffect(() => {
    setLocalDuration(durationSec);
  }, [durationSec]);

  // Small files are decoded whole; larger ones are sampled so a long recording never sits decoded in memory
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setPeaks([]);
    const OfflineCtx =
      window.OfflineAudioContext ||
      (window as unknown as {webkitOfflineAudioContext?: typeof OfflineAudioContext})
        .webkitOfflineAudioContext;
    if (!OfflineCtx || !src) return;

    const MAX_PREVIEW_BYTES = 80 * 1024 * 1024;
    const fallbackPeaks = () =>
      Array.from({length: BAR_COUNT}, (_, i) => 0.18 + Math.abs(Math.sin(i * 0.42)) * 0.48);

    const decode = async () => {
      try {
        const res = await fetch(src, {signal: controller.signal});
        const blob = await res.blob();
        if (cancelled) return;
        if (blob.size > SAMPLED_PEAKS_MIN_BYTES) {
          try {
            const sampled = await computeSampledPeaks(blob, BAR_COUNT, () => cancelled);
            if (cancelled) return;
            setLocalDuration(sampled.durationSec);
            const loudest = Math.max(0.001, ...sampled.peaks);
            setPeaks(sampled.peaks.map((p) => Math.max(0.12, p / loudest)));
            return;
          } catch {
            // Format cannot be sampled in this browser: decode it whole below
          }
          if (cancelled) return;
        }
        if (blob.size > MAX_PREVIEW_BYTES) {
          setPeaks(fallbackPeaks());
          return;
        }
        const buf = await blob.arrayBuffer();
        if (cancelled) return;
        const ctx = new OfflineCtx(1, 1, 16000);
        const decoded = await ctx.decodeAudioData(buf);
        if (cancelled) return;
        setLocalDuration(decoded.duration);
        const channel = decoded.getChannelData(0);
        const blockSize = Math.max(1, Math.floor(channel.length / BAR_COUNT));
        const nextPeaks: number[] = [];
        let max = 0.001;
        for (let i = 0; i < BAR_COUNT; i++) {
          const start = i * blockSize;
          const end = Math.min(channel.length, start + blockSize);
          let peak = 0;
          const step = Math.max(1, Math.floor((end - start) / 64));
          for (let j = start; j < end; j += step) {
            const v = Math.abs(channel[j]);
            if (v > peak) peak = v;
          }
          nextPeaks.push(peak);
          if (peak > max) max = peak;
        }
        setPeaks(nextPeaks.map((p) => Math.max(0.12, p / max)));
      } catch {
        // Fallback smoothly to calm neutral bars if aborted or browser cannot decode preview buffer
        if (!cancelled) {
          setPeaks(fallbackPeaks());
        }
      }
    };

    decode();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [src]);

  // Keep play/pause button icon synchronized with native <audio>
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setLocalDuration(el.duration);
      }
    };
    setIsPlaying(!el.paused);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onPause);
    el.addEventListener('loadedmetadata', onMeta);
    return () => {
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onPause);
      el.removeEventListener('loadedmetadata', onMeta);
    };
  }, [audioRef, src]);

  const excludedSet = useMemo(() => new Set(excludedFillerIndices), [excludedFillerIndices]);
  const effectiveDuration = localDuration > 0 ? localDuration : durationSec;
  const safeCurrent = Math.max(0, currentTimeSec);
  const progressRatio =
    dragRatio ?? (effectiveDuration > 0 ? Math.min(1, safeCurrent / effectiveDuration) : 0);
  const shownSec = dragRatio !== null ? dragRatio * effectiveDuration : safeCurrent;

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const ratioFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (effectiveDuration <= 0 || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragRatio(ratioFromPointer(e));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRatio !== null && e.isPrimary) setDragRatio(ratioFromPointer(e));
  };

  // Seek once on release, so dragging stays smooth and does not decode at every position it passes
  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRatio === null || !e.isPrimary) return;
    setDragRatio(null);
    onSeek(ratioFromPointer(e) * effectiveDuration);
  };

  const handleSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = audioRef.current;
    if (!el || effectiveDuration <= 0) return;
    const targets: Record<string, number> = {
      ArrowLeft: el.currentTime - 5,
      ArrowRight: el.currentTime + 5,
      Home: 0,
      End: effectiveDuration,
    };
    if (!(e.key in targets)) return;
    e.preventDefault();
    el.currentTime = Math.max(0, Math.min(effectiveDuration, targets[e.key]));
  };

  const displayPeaks =
    peaks.length === BAR_COUNT
      ? peaks
      : Array.from({length: BAR_COUNT}, (_, i) => 0.16 + Math.abs(Math.sin(i * 0.35)) * 0.32);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          className="swiss-btn w-9 h-9 rounded-md bg-[var(--accent-btn)] text-[var(--accent-ink)] hover:bg-[var(--accent-btn-hover)] flex items-center justify-center shrink-0 cursor-pointer"
        >
          {isPlaying ? (
            <Pause className="w-4 h-4 fill-current" aria-hidden="true" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" aria-hidden="true" />
          )}
        </button>

        <div
          role="slider"
          tabIndex={0}
          aria-label="Playback position"
          aria-valuemin={0}
          aria-valuemax={Math.round(effectiveDuration)}
          aria-valuenow={Math.round(shownSec)}
          aria-valuetext={formatClockShort(shownSec)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setDragRatio(null)}
          onKeyDown={handleSliderKeyDown}
          className={`relative flex-1 h-12 flex items-center gap-px sm:gap-[2px] min-w-0 touch-pan-y select-none rounded-sm focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
            dragRatio !== null ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {displayPeaks.map((amp, idx) => {
            const barRatio = (idx + 0.5) / BAR_COUNT;
            const isPast = barRatio <= progressRatio;
            const isHead =
              progressRatio > 0 &&
              Math.abs(barRatio - progressRatio) <= 1 / BAR_COUNT;
            const barSec = effectiveDuration > 0 ? barRatio * effectiveDuration : -1;
            const fillerIdx =
              barSec >= 0 && fillers.length > 0
                ? fillers.findIndex((f) => barSec >= f.start && barSec <= f.end)
                : -1;
            const isCutFiller = fillerIdx !== -1 && !excludedSet.has(fillerIdx);

            let barColor = isHead
              ? 'bg-[var(--accent)]'
              : isPast
                ? 'bg-[var(--ink)]'
                : 'bg-[var(--border-strong)]';
            if (isCutFiller) {
              barColor = isPast ? 'bg-[var(--warn)]' : 'bg-[var(--warn)]/50';
            }

            return (
              <span
                key={idx}
                className={`flex-1 min-w-[1px] rounded-[1px] ${barColor}`}
                style={{height: `${Math.round(amp * 100)}%`}}
              />
            );
          })}
          {effectiveDuration > 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-[var(--accent)]"
              style={{left: `${progressRatio * 100}%`}}
            >
              <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[var(--accent)]" />
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono-nums text-[var(--ink-muted)] px-0.5">
        <span>{formatClockShort(shownSec)}</span>
        <span className="hidden sm:inline">Drag to seek · Space play/pause · J / L ±5s · Ctrl/⌘+E export</span>
        <span>{effectiveDuration > 0 ? formatClockShort(effectiveDuration) : '—'}</span>
      </div>
    </div>
  );
};
