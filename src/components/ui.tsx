import {ChevronDown, ChevronLeft, ChevronRight, House, X, type LucideIcon} from 'lucide-react';
import React, {createContext, useContext, useEffect, useId, useRef, useState} from 'react';

export const IconButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {icon: LucideIcon; label: string}
> = ({icon: Icon, label, className = '', ...rest}) => (
  <button type="button" aria-label={label} title={label} className={`icon-btn ${className}`} {...rest}>
    <Icon className="w-[21px] h-[21px]" strokeWidth={1.8} aria-hidden="true" />
  </button>
);

export const GoHome = createContext<() => void>(() => {});

/** Phones only: on a computer the sidebar does this job. */
export const BackButton: React.FC<{onClick: () => void}> = ({onClick}) => (
  <div className="flex shrink-0 lg:hidden">
    <IconButton icon={ChevronLeft} label="Back" onClick={onClick} />
    <IconButton icon={House} label="Home" onClick={useContext(GoHome)} />
  </div>
);

export const ScreenHeader: React.FC<{title: string; onBack: () => void; children?: React.ReactNode}> = ({
  title,
  onBack,
  children,
}) => (
  <header className="shrink-0 flex items-center min-h-[52px] px-2 pt-[env(safe-area-inset-top)] lg:hidden">
    <BackButton onClick={onBack} />
    <div className="flex-1 min-w-0 truncate pl-1 font-semibold">{title}</div>
    {children}
  </header>
);

/** Buttons fixed to the bottom of a screen on phones; plain content at the end of the page on a computer. */
export const Footer: React.FC<{children: React.ReactNode; raised?: boolean}> = ({children, raised = false}) => (
  <footer
    className={`shrink-0 flex flex-col items-center gap-1.5 px-5 pt-3 pb-3.5 last:pb-[max(14px,env(safe-area-inset-bottom))] ${
      raised ? 'border-t border-line bg-surface' : ''
    }`}
  >
    {children}
  </footer>
);

export const SectionTitle: React.FC<{children: React.ReactNode; ruled?: boolean}> = ({children, ruled = false}) => (
  <h2 className={`text-[15px] font-semibold leading-snug ${ruled ? 'pb-2 border-b border-mute' : 'pb-1.5'}`}>
    {children}
  </h2>
);

const RowIcon: React.FC<{icon?: LucideIcon}> = ({icon: Icon}) =>
  Icon ? <Icon className="h-5 w-5 shrink-0 text-sub" strokeWidth={1.7} aria-hidden="true" /> : null;

const RowText: React.FC<{label: React.ReactNode; hint?: React.ReactNode}> = ({label, hint}) => (
  <span className="flex-1 min-w-0">
    <span className="block font-medium break-words">{label}</span>
    {hint && <span className="block text-sm text-sub text-pretty">{hint}</span>}
  </span>
);

export const ActionRow: React.FC<{
  icon?: LucideIcon;
  label: React.ReactNode;
  hint?: React.ReactNode;
  value?: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}> = ({icon, label, hint, value, disabled, onClick}) => (
  <button type="button" onClick={onClick} disabled={disabled} className="row row-press disabled:opacity-45">
    <RowIcon icon={icon} />
    <RowText label={label} hint={hint} />
    {value !== undefined && (
      <span className="flex items-center gap-0.5 text-[15px] text-sub whitespace-nowrap">
        {value}
        <ChevronRight className="w-4 h-4" aria-hidden="true" />
      </span>
    )}
  </button>
);

export const SwitchRow: React.FC<{
  icon?: LucideIcon;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}> = ({icon, label, hint, checked, disabled, onChange}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className="row row-press disabled:opacity-45"
  >
    <RowIcon icon={icon} />
    <RowText label={label} hint={hint} />
    <span aria-hidden="true" className={`text-[15px] ${checked ? 'text-action font-semibold' : 'text-sub'}`}>
      {checked ? 'On' : 'Off'}
    </span>
  </button>
);

export const ChoiceRow: React.FC<{
  type: 'checkbox' | 'radio';
  name?: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}> = ({type, name, label, hint, checked, disabled, onChange}) => (
  <label className={`row row-press ${disabled ? 'opacity-45' : 'cursor-pointer'}`}>
    <input
      type={type}
      name={name}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      className={type === 'radio' ? 'radio' : 'check'}
    />
    <RowText label={label} hint={hint} />
  </label>
);

export function SelectRow<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="row row-press relative has-focus-visible:outline-2 has-focus-visible:outline-action">
      <RowText label={label} hint={hint} />
      <span aria-hidden="true" className="flex max-w-[58%] items-center gap-1.5 text-sub">
        <span className="min-w-0 truncate">{options.find(([id]) => id === value)?.[1]}</span>
        <ChevronDown className="w-4 h-4 shrink-0" />
      </span>
      {/* Lies over the whole row, so that a click anywhere in it opens the choices */}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 [&>option]:bg-surface [&>option]:text-ink"
      >
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Asks once more before it deletes something. */
export const DeleteButton: React.FC<{label: string; disabled?: boolean; onDelete: () => Promise<unknown>}> = ({
  label,
  disabled,
  onDelete,
}) => {
  const [step, setStep] = useState<'idle' | 'asking' | 'busy'>('idle');
  if (step === 'idle') {
    return (
      <button type="button" disabled={disabled} onClick={() => setStep('asking')} className="btn-text text-[15px]">
        {label}
      </button>
    );
  }
  const busy = step === 'busy';
  return (
    <span className="flex gap-5">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setStep('busy');
          void onDelete().finally(() => setStep('idle'));
        }}
        className="btn-text text-[15px] text-error"
      >
        {busy ? 'Deleting' : 'Yes, delete'}
      </button>
      <button type="button" disabled={busy} onClick={() => setStep('idle')} className="btn-text text-[15px]">
        Keep
      </button>
    </span>
  );
};

/** A native dialog, so focus, Escape and the Android back button work without extra code. */
export const Sheet: React.FC<{title: string; onClose: () => void; children: React.ReactNode}> = ({
  title,
  onClose,
  children,
}) => {
  const ref = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={onClose}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="sheet"
    >
      <div className="flex max-h-[88dvh] flex-col">
        <div className="shrink-0 flex items-center justify-between gap-3 pl-5 pr-2 pt-3 pb-1">
          <h2 id={titleId} className="text-[21px] font-semibold leading-tight tracking-[-0.018em]">
            {title}
          </h2>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pt-1 pb-[max(20px,env(safe-area-inset-bottom))]">
          {children}
        </div>
      </div>
    </dialog>
  );
};

/** A label that opens the file picker, styled by the caller as a button or a link. */
export const FilePicker: React.FC<{
  onPick: (files: File[]) => void;
  disabled?: boolean;
  className: string;
  children: React.ReactNode;
}> = ({onPick, disabled, className, children}) => (
  <label
    className={`relative ${className} has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-action ${
      disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
    }`}
  >
    {children}
    <input
      type="file"
      multiple
      accept="audio/*,video/*"
      disabled={disabled}
      className="sr-only"
      onChange={(e) => {
        const picked = Array.from(e.target.files ?? []);
        if (picked.length > 0) onPick(picked);
        e.currentTarget.value = '';
      }}
    />
  </label>
);
