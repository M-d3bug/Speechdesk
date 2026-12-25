import React, {useEffect, useId, useMemo, useRef, useState} from 'react';
import {loadPeaks} from '../services/waveformPeaks';

const BAR_STEP_PX = 4;

/** Drawn pattern for the home screen, where there is no recording yet. */
export const IDLE_PEAKS = Array.from({length: 256}, (_, i) => {
  const swell = Math.abs(Math.sin(i * 0.19 + 3)) * 0.65 + 0.25;
  const noise = Math.abs(Math.sin(i * 12.9898 + 3) * 43758.5) % 1;
  return i % 23 > 19 ? 0.12 : swell * (0.45 + 0.55 * noise);
});

/** Real loudness of a recording. Null while it loads, or when the browser cannot read the file. */
export function usePeaks(source: Blob | null): number[] | null {
  const [loaded, setLoaded] = useState<{source: Blob; peaks: number[] | null} | null>(null);
  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    void loadPeaks(source, () => cancelled).then((peaks) => {
      if (!cancelled) setLoaded({source, peaks});
    });
    return () => {
      cancelled = true;
    };
  }, [source]);
  return loaded?.source === source ? loaded.peaks : null;
}

function resample(peaks: number[], bars: number): number[] {
  const ratio = peaks.length / bars;
  return Array.from({length: bars}, (_, i) => {
    if (ratio <= 1) return peaks[Math.min(peaks.length - 1, Math.floor(i * ratio))];
    return Math.max(...peaks.slice(Math.floor(i * ratio), Math.max(1, Math.floor((i + 1) * ratio))));
  });
}

interface WaveformProps {
  peaks: number[] | null;
  /** 0 to 1: the part drawn in the action colour. */
  progress?: number;
  height: number;
  /** Parts to highlight behind the bars, as fractions of the whole. */
  marks?: Array<{from: number; to: number}>;
}

export const Waveform = React.memo<WaveformProps>(({peaks, progress = 0, height, marks = []}) => {
  const ref = useRef<SVGSVGElement | null>(null);
  const [width, setWidth] = useState(0);
  const clipId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const path = useMemo(() => {
    const bars = Math.floor(width / BAR_STEP_PX);
    if (bars < 1) return '';
    const heights = peaks ? resample(peaks, bars) : new Array<number>(bars).fill(0);
    return heights
      .map((h, i) => {
        const half = Math.max(1.5, (h * (height - 2)) / 2);
        const x = i * BAR_STEP_PX + BAR_STEP_PX / 2;
        return `M${x} ${(height / 2 - half).toFixed(1)}V${(height / 2 + half).toFixed(1)}`;
      })
      .join('');
  }, [peaks, width, height]);

  return (
    <svg ref={ref} aria-hidden="true" className="block w-full" style={{height}}>
      <clipPath id={clipId}>
        <rect x="0" y="0" width={Math.max(0, Math.min(1, progress)) * width} height={height} />
      </clipPath>
      {marks.map((m) => (
        <rect
          key={m.from}
          x={m.from * width}
          width={Math.max(3, (m.to - m.from) * width)}
          height={height}
          className="fill-mark"
        />
      ))}
      <path d={path} strokeWidth="1.7" className="stroke-mute" />
      <path d={path} strokeWidth="1.7" className="stroke-action" clipPath={`url(#${clipId})`} />
    </svg>
  );
});
