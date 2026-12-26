import React, {useState} from 'react';
import {TRANSLATION_LANGUAGES, languageName, translationSteps} from '../utils/translation';
import {SelectRow, Sheet} from './ui';

export const TranslateSheet: React.FC<{
  from: string;
  to: string;
  /** Megabytes to download for each step, such as "en>fr". */
  sizes: Record<string, number>;
  /** Languages this transcript already has a translation in. */
  existing: string[];
  onTranslate: (from: string, to: string) => void;
  onClose: () => void;
}> = ({sizes, existing, onTranslate, onClose, ...initial}) => {
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  return (
    <Sheet title="Translate" onClose={onClose}>
      <div className="rows">
        <SelectRow label="From" value={from} options={TRANSLATION_LANGUAGES} onChange={setFrom} />
        <SelectRow label="To" value={to} options={TRANSLATION_LANGUAGES} onChange={setTo} />
      </div>
      <p className="py-3 text-sm text-sub">
        {existing.includes(to)
          ? `Replaces the ${languageName(to)} translation you have.`
          : from !== to && `Downloads ${Math.round(translationSteps(from, to).reduce((sum, step) => sum + sizes[step], 0))} MB the first time.`}
      </p>
      <button
        type="button"
        disabled={from === to}
        onClick={() => onTranslate(from, to)}
        className="btn btn-primary w-full"
      >
        Translate to {languageName(to)}
      </button>
    </Sheet>
  );
};
