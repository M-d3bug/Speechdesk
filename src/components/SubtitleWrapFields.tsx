import React, {useEffect, useState} from 'react';
import type {SubtitleWrapOptions} from '../types';

const NumberField: React.FC<{
  label: string;
  ariaLabel: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}> = ({label, ariaLabel, min, max, value, onChange}) => {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  return (
    <label className="space-y-1">
      <span className="block text-sm text-sub">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        aria-label={ariaLabel}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          // Apply in-range values right away; anything else waits for blur so typing "60" is not cut off at "6".
          const n = Number(e.target.value);
          if (Number.isInteger(n) && n >= min && n <= max) onChange(n);
        }}
        onBlur={() => {
          const n = draft.trim() ? Math.round(Number(draft)) : NaN;
          const next = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : value;
          setDraft(String(next));
          onChange(next);
        }}
        inputMode="numeric"
        className="field"
      />
    </label>
  );
};

export const SubtitleWrapFields: React.FC<{
  value: SubtitleWrapOptions;
  onChange: (wrap: SubtitleWrapOptions) => void;
}> = ({value, onChange}) => (
  <div className="grid grid-cols-2 gap-3">
    <NumberField
      label="Letters in a line"
      ariaLabel="Max characters per subtitle line"
      min={16}
      max={120}
      value={value.maxCharsPerLine}
      onChange={(maxCharsPerLine) => onChange({...value, maxCharsPerLine})}
    />
    <NumberField
      label="Lines at once"
      ariaLabel="Max subtitle lines"
      min={1}
      max={4}
      value={value.maxLines}
      onChange={(maxLines) => onChange({...value, maxLines})}
    />
  </div>
);
