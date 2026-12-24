import React from 'react';

interface VideoCaptionPreviewProps {
  src: string;
  mediaRef: React.RefObject<HTMLMediaElement | null>;
  activeCaption: string | null;
  speakerLabel?: string | null;
  onLoadedMetadata: (durationSec: number) => void;
  onTimeUpdate: (currentTimeSec: number) => void;
  onSeeked: (currentTimeSec: number) => void;
}

export const VideoCaptionPreview: React.FC<VideoCaptionPreviewProps> = ({
  src,
  mediaRef,
  activeCaption,
  speakerLabel,
  onLoadedMetadata,
  onTimeUpdate,
  onSeeked,
}) => {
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
    <div className="relative rounded-lg overflow-hidden bg-black aspect-video border border-[var(--border)]">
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
      {activeCaption && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
          <p
            dir="auto"
            aria-live="off"
            className="max-w-[92%] px-3 py-1.5 rounded bg-black/82 text-[#F2F2EE] text-xs sm:text-[13px] font-medium leading-snug text-center backdrop-blur-[2px]"
          >
            {speakerLabel && (
              <span className="text-[#E4573B] font-semibold mr-1.5">{speakerLabel}:</span>
            )}
            {activeCaption}
          </p>
        </div>
      )}
    </div>
  );
};
