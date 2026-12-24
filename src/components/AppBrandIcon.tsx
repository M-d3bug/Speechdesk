import React from 'react';

interface AppBrandIconProps {
  className?: string;
}

/**
 * Brand app icon faithful to the user's speech-bubble waveform mark.
 * Automatically switches between dark carbon (Dark mode) and crisp white (Light mode).
 */
export const AppBrandIcon: React.FC<AppBrandIconProps> = ({className = 'w-8 h-8'}) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.04] ${className}`}
  >
    <rect
      x="2.5"
      y="2.5"
      width="59"
      height="59"
      rx="15"
      className="fill-[#FFFFFF] stroke-[#DCDCDA] dark:fill-[#161614] dark:stroke-[#32322D]"
      strokeWidth="1.5"
    />
    <path
      d="M21.5 18.5h21c4.4 0 8 3.6 8 8v9.5c0 4.4-3.6 8-8 8H32l-7.2 5.6V44h-3.3c-4.4 0-8-3.6-8-8v-9.5c0-4.4 3.6-8 8-8z"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="stroke-[#141413] dark:stroke-[#F2F2EE]"
    />
    <rect x="20.2" y="29" width="2.9" height="4.5" rx="1.45" className="fill-[#141413] dark:fill-[#F2F2EE]" />
    <rect x="25.4" y="25.7" width="2.9" height="11.1" rx="1.45" className="fill-[#141413] dark:fill-[#F2F2EE]" />
    <rect x="30.55" y="23.1" width="2.9" height="16.3" rx="1.45" className="fill-[#141413] dark:fill-[#F2F2EE]" />
    <rect x="35.7" y="25.7" width="2.9" height="11.1" rx="1.45" className="fill-[#141413] dark:fill-[#F2F2EE]" />
    <rect x="40.9" y="29" width="2.9" height="4.5" rx="1.45" className="fill-[#141413] dark:fill-[#F2F2EE]" />
  </svg>
);
