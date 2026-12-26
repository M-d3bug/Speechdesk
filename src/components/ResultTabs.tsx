import {Plus} from 'lucide-react';
import React, {useEffect, useRef} from 'react';
import type {ResultTab} from '../utils/recordings';

/** Everything made from one recording, side by side, and the way to add more. */
export const ResultTabs: React.FC<{
  tabs: ResultTab[];
  openId: string;
  onOpen: (id: string) => void;
  /** Undefined when nothing more can be made from it. */
  onAdd?: () => void;
  addDisabled: boolean;
}> = ({tabs, openId, onOpen, onAdd, addDisabled}) => {
  const openRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    openRef.current?.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }, [openId, tabs.length]);

  return (
    <nav
      aria-label="Results for this recording"
      className="shrink-0 flex border-b border-line pl-2.5 pr-2 lg:pl-9 lg:pr-6"
    >
      <div className="flex min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-width:none]">
        {tabs.map(({id, label}) => (
          <button
            key={id}
            ref={id === openId ? openRef : undefined}
            type="button"
            aria-current={id === openId ? 'page' : undefined}
            onClick={() => id !== openId && onOpen(id)}
            className="min-h-[46px] shrink-0 border-b-2 border-transparent px-2.5 text-[15px] text-sub whitespace-nowrap aria-[current]:border-action aria-[current]:font-semibold aria-[current]:text-ink lg:px-3"
          >
            {label}
          </button>
        ))}
      </div>
      {onAdd && (
        <button
          type="button"
          disabled={addDisabled}
          onClick={onAdd}
          className="flex min-h-[46px] shrink-0 items-center gap-1 px-2.5 text-[15px] font-semibold text-action disabled:opacity-45 lg:px-3"
        >
          <Plus className="h-[17px] w-[17px]" strokeWidth={2} aria-hidden="true" />
          Add
        </button>
      )}
    </nav>
  );
};
