import {Pause, Play} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import type {FillerSpan} from '../types';
import {formatClock} from '../utils/format';
import {IconButton} from './ui';
import {Waveform, usePeaks} from './Waveform';

interface PlayerProps {
  source: Blob | null;
  mediaRef: React.RefObject<HTMLMediaElement | null>;
  currentTimeSec: number;
  durationSec: number;
  height: number;
  /** Cuts to highlight on the waveform. */
  cuts?: FillerSpan[];
  onSeek: (sec: number) => void;
}

/** Play button, draggable waveform and time. The media element itself lives in App. */
export const Player: React.FC<PlayerProps> = ({
  source,
  mediaRef,
  currentTimeSec,
  durationSec,
  height,
  cuts,
  onSeek,
}) => {
  const peaks = usePeaks(source);
  const [isPlaying, setIsPlaying] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    const sync = () => setIsPlaying(!el.paused);
    sync();
    for (const type of ['play', 'pause', 'ended']) el.addEventListener(type, sync);
    return () => {
      for (const type of ['play', 'pause', 'ended']) el.removeEventListener(type, sync);
    };
  }, [mediaRef, source]);

  const progress =
    dragRatio ?? (durationSec > 0 ? Math.min(1, Math.max(0, currentTimeSec) / durationSec) : 0);
  const shownSec = progress * durationSec;

  const marks = useMemo(
    () =>
      durationSec > 0
        ? cuts?.map((c) => ({from: c.start / durationSec, to: c.end / durationSec}))
        : undefined,
    [cuts, durationSec],
  );

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  };

  const ratioFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = mediaRef.current;
    if (!el || durationSec <= 0) return;
    const targets: Record<string, number> = {
      ArrowLeft: el.currentTime - 5,
      ArrowRight: el.currentTime + 5,
      Home: 0,
      End: durationSec,
    };
    if (!(e.key in targets)) return;
    e.preventDefault();
    el.currentTime = Math.max(0, Math.min(durationSec, targets[e.key]));
  };

  return (
    <div className="flex items-center gap-2 lg:gap-3">
      <IconButton icon={isPlaying ? Pause : Play} label={isPlaying ? 'Pause' : 'Play'} onClick={togglePlay} />
      <div
        role="slider"
        tabIndex={0}
        aria-label="Playback position"
        aria-valuemin={0}
        aria-valuemax={Math.round(durationSec)}
        aria-valuenow={Math.round(shownSec)}
        aria-valuetext={formatClock(shownSec)}
        onPointerDown={(e) => {
          if (durationSec <= 0 || !e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragRatio(ratioFromPointer(e));
        }}
        onPointerMove={(e) => {
          if (dragRatio !== null && e.isPrimary) setDragRatio(ratioFromPointer(e));
        }}
        // Seek once on release, so dragging stays smooth and does not decode at every position it passes
        onPointerUp={(e) => {
          if (dragRatio === null || !e.isPrimary) return;
          setDragRatio(null);
          onSeek(ratioFromPointer(e) * durationSec);
        }}
        onPointerCancel={() => setDragRatio(null)}
        onKeyDown={handleKeyDown}
        className={`relative flex-1 min-w-0 touch-pan-y select-none ${
          dragRatio !== null ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <Waveform peaks={peaks} progress={progress} height={height} marks={marks} />
        {durationSec > 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-action"
            style={{left: `${progress * 100}%`}}
          />
        )}
      </div>
      <span className="min-w-[38px] text-right text-sm text-sub whitespace-nowrap">
        {formatClock(shownSec)}
        {durationSec > 0 && <span className="hidden lg:inline"> of {formatClock(durationSec)}</span>}
      </span>
    </div>
  );
};
