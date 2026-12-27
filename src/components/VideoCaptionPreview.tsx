import React from 'react';
import type {TranscriptLine} from '../utils/audioMath';
import {usePlayback} from '../utils/playbackClock';
import {formatSpeakerLabel} from '../utils/transcriptEdit';

interface VideoCaptionPreviewProps {
  src: string;
  mediaRef: React.RefObject<HTMLMediaElement | null>;
  lines: TranscriptLine[];
  speakerNames?: Record<number, string>;
  /** From the time of the video to the time in the transcript. */
  toTextTime: (sec: number) => number;
  onLoadedMetadata: (durationSec: number) => void;
  onTimeUpdate: (currentTimeSec: number) => void;
  onSeeked: (currentTimeSec: number) => void;
}

export const VideoCaptionPreview: React.FC<VideoCaptionPreviewProps> = ({
  src,
  mediaRef,
  lines,
  speakerNames,
  toTextTime,
  onLoadedMetadata,
  onTimeUpdate,
  onSeeked,
}) => {
  const caption =
    lines[
      usePlayback((sec) => {
        const time = toTextTime(sec);
        return lines.findIndex((l) => time >= l.start && time < Math.max(l.start + 0.15, l.end + 0.2));
      })
    ];

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  return (
    <div className="relative shrink-0 overflow-hidden bg-black aspect-video max-h-[42dvh] w-full">
      <video
        ref={mediaRef as React.RefObject<HTMLVideoElement | null>}
        src={src}
        preload="metadata"
        playsInline
        onClick={togglePlay}
        onLoadedMetadata={(e) => {
          const dur = e.currentTarget.duration;
          if (Number.isFinite(dur) && dur > 0) onLoadedMetadata(dur);
        }}
        onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
        onSeeked={(e) => onSeeked(e.currentTarget.currentTime)}
        className="w-full h-full object-contain cursor-pointer"
      />
      {caption && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
          <p
            dir="auto"
            aria-live="off"
            className="max-w-[92%] px-3 py-1.5 rounded bg-black/85 text-white text-[15px] lg:text-[17px] font-medium leading-snug text-center"
          >
            {caption.speaker !== undefined && (
              <span className="font-semibold mr-1.5">{formatSpeakerLabel(caption.speaker, speakerNames)}:</span>
            )}
            {caption.text}
          </p>
        </div>
      )}
    </div>
  );
};
