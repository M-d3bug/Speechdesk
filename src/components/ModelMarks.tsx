import React from 'react';
import type {AppMode} from '../types';

interface MarkProps {
  className?: string;
}

/**
 * Minimalist black-and-white animated icons inspired by the 4 reference videos:
 * - Clear: organic single-stroke loop draws smoothly around clean space
 * - Uhm: three slightly tilted strikethrough strokes slash sequentially across
 * - Who: clean bold mark paired with a fine-stroke question mark draw & pop
 * - Ear: jagged horizontal audio waveform traces sharply left-to-right
 */
export const ClearMark: React.FC<MarkProps> = ({className = 'w-6 h-5'}) => (
  <svg
    viewBox="0 0 36 24"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path
      pathLength={1}
      className="anim-clear-loop"
      d="M5.5 7.5C7 3.8 12.2 2.4 18.8 2.8C24.5 3.1 30.8 4.4 32.4 8.2C33.8 11.4 32.9 16.5 29.2 18.8C25.3 21.1 19.6 21.3 13.8 20.6C8.1 19.9 3.6 17.6 3.2 13.2C3 11 4.1 9.5 5.5 7.5Z"
      strokeWidth="1.9"
    />
    <path pathLength={1} className="anim-clear-line" d="M12.5 12H23.5" strokeWidth="1.9" />
  </svg>
);

export const UhmMark: React.FC<MarkProps> = ({className = 'w-6 h-5'}) => (
  <svg
    viewBox="0 0 36 24"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path d="M9.5 6V15.5C9.5 17.7 11.1 19 13.2 19C15.3 19 16.9 17.7 16.9 15.5V6" strokeWidth="1.9" />
    <path d="M21 19V6" strokeWidth="1.9" />
    <path d="M21 12H26.5V19" strokeWidth="1.9" />
    <path
      pathLength={1}
      className="anim-uhm-slash anim-uhm-slash-1"
      d="M4.5 9.8L31.5 10.6"
      strokeWidth="1.5"
    />
    <path
      pathLength={1}
      className="anim-uhm-slash anim-uhm-slash-2"
      d="M5.2 13.4L30.8 12.6"
      strokeWidth="1.5"
    />
    <path
      pathLength={1}
      className="anim-uhm-slash anim-uhm-slash-3"
      d="M4.8 16.6L31.2 15.4"
      strokeWidth="1.5"
    />
  </svg>
);

export const WhoMark: React.FC<MarkProps> = ({className = 'w-6 h-5'}) => (
  <svg
    viewBox="0 0 36 24"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path d="M4.5 6.5L7.6 17.5L11.2 8.8L14.8 17.5L17.9 6.5" strokeWidth="2.2" />
    <path
      pathLength={1}
      className="anim-who-q"
      d="M23.5 8.8C23.5 6.1 25.6 4.4 28.2 4.4C30.7 4.4 32.5 5.9 32.5 8.2C32.5 10.6 30.2 11.3 29 12.5C28.4 13.1 28.2 13.8 28.2 14.9"
      strokeWidth="1.5"
    />
    <circle
      className="anim-who-dot"
      cx="28.2"
      cy="18.3"
      r="1.1"
      fill="currentColor"
      stroke="none"
    />
  </svg>
);

export const EarMark: React.FC<MarkProps> = ({className = 'w-6 h-5'}) => (
  <svg
    viewBox="0 0 36 24"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path
      pathLength={1}
      className="anim-ear-wave"
      d="M2.5 13L5.6 11.5L7.9 15.8L11.4 6.2L14.6 18.2L17.8 9.2L20.8 17.6L23.9 5.5L26.8 16.5L29.6 10.6L31.7 13.4L33.8 12"
      strokeWidth="1.9"
    />
  </svg>
);

export const TranscribeMark: React.FC<MarkProps> = ({className = 'w-6 h-5'}) => (
  <svg
    viewBox="0 0 36 24"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path d="M5 7H31" strokeWidth="2" />
    <path d="M5 12H24" strokeWidth="2" />
    <path d="M5 17H28" strokeWidth="2" />
  </svg>
);

export const ModelIcon: React.FC<{mode: AppMode; className?: string}> = ({mode, className}) => {
  switch (mode) {
    case 'clear':
      return <ClearMark className={className} />;
    case 'uhm':
      return <UhmMark className={className} />;
    case 'who':
      return <WhoMark className={className} />;
    case 'ear':
      return <EarMark className={className} />;
    default:
      return <TranscribeMark className={className} />;
  }
};

/**
 * Larger minimalist monochrome animated wordmarks echoing each reference video.
 * Re-keyed on mode so each switch plays the crisp entrance stroke cleanly.
 */
export const ModelHeaderWordmark: React.FC<{mode: Exclude<AppMode, 'transcribe'>}> = ({mode}) => {
  if (mode === 'clear') {
    return (
      <svg
        key="wordmark-clear"
        viewBox="0 0 112 42"
        className="model-wordmark h-9 w-auto text-[var(--ink)] shrink-0"
        role="img"
        aria-label="Clear"
      >
        <path
          pathLength={1}
          className="anim-clear-loop"
          d="M12 10.5C15.5 4.2 33 2.5 57.5 3.1C80 3.6 99 5.5 104 12.2C108.5 18.2 106.5 29.8 97.5 34.4C87.2 39.6 64 40 41 38.6C18.5 37.2 6.8 33.2 5.4 23.2C4.6 17.5 8.5 13.8 12 10.5Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text
          x="56"
          y="27"
          textAnchor="middle"
          fill="currentColor"
          fontFamily="Outfit, Public Sans, sans-serif"
          fontSize="22"
          fontWeight="700"
          letterSpacing="-0.03em"
        >
          Clear
        </text>
      </svg>
    );
  }

  if (mode === 'uhm') {
    return (
      <svg
        key="wordmark-uhm"
        viewBox="0 0 100 40"
        className="model-wordmark h-9 w-auto text-[var(--ink)] shrink-0"
        role="img"
        aria-label="Uhm"
      >
        <text
          x="50"
          y="28"
          textAnchor="middle"
          fill="currentColor"
          fontFamily="Outfit, Public Sans, sans-serif"
          fontSize="26"
          fontWeight="700"
          letterSpacing="-0.03em"
        >
          Uhm
        </text>
        <path
          pathLength={1}
          className="anim-uhm-slash anim-uhm-slash-1"
          d="M12 16.5L88 18.8"
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
        />
        <path
          pathLength={1}
          className="anim-uhm-slash anim-uhm-slash-2"
          d="M14 21.8L86 19.9"
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
        />
        <path
          pathLength={1}
          className="anim-uhm-slash anim-uhm-slash-3"
          d="M11 26.2L89 23.6"
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (mode === 'who') {
    return (
      <svg
        key="wordmark-who"
        viewBox="0 0 112 40"
        className="model-wordmark h-9 w-auto text-[var(--ink)] shrink-0"
        role="img"
        aria-label="Who?"
      >
        <text
          x="44"
          y="29"
          textAnchor="middle"
          fill="currentColor"
          fontFamily="Outfit, Public Sans, sans-serif"
          fontSize="28"
          fontWeight="700"
          letterSpacing="-0.03em"
        >
          Who
        </text>
        <path
          pathLength={1}
          className="anim-who-q"
          d="M84.5 14C84.5 9.6 87.9 6.8 92.2 6.8C96.4 6.8 99.6 9.3 99.6 13.1C99.6 17.1 95.6 18.4 93.4 20.4C92.4 21.4 92 22.5 92 24.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        <circle className="anim-who-dot" cx="92" cy="29.5" r="1.6" fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg
      key="wordmark-ear"
      viewBox="0 0 92 48"
      className="model-wordmark h-10 w-auto text-[var(--ink)] shrink-0"
      role="img"
      aria-label="Ear"
    >
      <text
        x="46"
        y="23"
        textAnchor="middle"
        fill="currentColor"
        fontFamily="Outfit, Public Sans, sans-serif"
        fontSize="26"
        fontWeight="700"
        letterSpacing="-0.03em"
      >
        Ear
      </text>
      <path
        pathLength={1}
        className="anim-ear-wave"
        d="M8 38.5L15 36.8L20 42.2L27 33.4L33 43.2L40 35.2L46 42.6L53 32.6L59 41.6L66 35.8L72 39.8L78 37L84 38.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
