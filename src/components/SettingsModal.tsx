import {Settings, X} from 'lucide-react';
import React, {useEffect} from 'react';
import type {SubtitleWrapOptions} from '../types';
import {TRANSCRIPT_FORMAT_META} from '../utils/audioMath';
import {WHISPER_LANGUAGE_OPTIONS} from '../utils/routing';
import type {AppSettings} from '../utils/settings';
import {SubtitleWrapFields} from './SubtitleWrapFields';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  subtitleWrap: SubtitleWrapOptions;
  onChange: (patch: Partial<AppSettings>) => void;
  onChangeSubtitleWrap: (wrap: SubtitleWrapOptions) => void;
  onClose: () => void;
}

const Section: React.FC<{title: string; hint?: string; children: React.ReactNode}> = ({
  title,
  hint,
  children,
}) => (
  <section className="py-4 first:pt-0 last:pb-0 space-y-3">
    <div>
      <h3 className="text-xs font-semibold text-[var(--ink)]">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-[var(--ink-muted)]">{hint}</p>}
    </div>
    {children}
  </section>
);

function SelectRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <label className="block space-y-1">
      <span className="block text-xs font-medium text-[var(--ink-secondary)]">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="w-full bg-[var(--surface-muted)] border border-[var(--border-strong)] rounded-md px-2.5 py-2 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
      >
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

const ToggleRow: React.FC<{
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({label, hint, checked, onChange}) => (
  <label className="flex items-start justify-between gap-4 cursor-pointer">
    <span className="min-w-0">
      <span className="block text-xs font-medium text-[var(--ink)]">{label}</span>
      <span className="block mt-0.5 text-xs text-[var(--ink-muted)]">{hint}</span>
    </span>
    <span className="relative shrink-0 mt-0.5 w-9 h-5">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      />
      <span
        aria-hidden="true"
        className="block w-9 h-5 rounded-full bg-[var(--border-strong)] peer-checked:bg-[var(--accent)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--accent)] transition-colors"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4"
      />
    </span>
  </label>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  subtitleWrap,
  onChange,
  onChangeSubtitleWrap,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4"
    >
      <div className="swiss-modal w-full max-w-lg max-h-full flex flex-col bg-[var(--surface)] border border-[var(--border-strong)] rounded-lg shadow-xl overflow-hidden">
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-2.5">
            <Settings className="w-4 h-4 text-[var(--ink-secondary)]" strokeWidth={1.6} aria-hidden="true" />
            <h2 id="settings-title" className="text-sm font-semibold text-[var(--ink)]">
              Settings
            </h2>
          </div>
          <button
            type="button"
            autoFocus
            aria-label="Close settings"
            onClick={onClose}
            className="swiss-btn p-1.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-4 overflow-y-auto overscroll-contain divide-y divide-[var(--border)]">
          <Section title="Defaults" hint="Used each time you open Speechdesk.">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <SelectRow
                label="Model"
                value={settings.engine}
                options={[
                  ['auto', 'Automatic (Voz when supported)'],
                  ['voz', 'Voz'],
                  ['whisper', 'Whisper'],
                  ['phonon', 'Phonon-2.5'],
                ]}
                onChange={(engine) => onChange({engine})}
              />
              <SelectRow
                label="Timestamps"
                value={settings.timestampGranularity}
                options={[
                  ['segment', 'Balanced phrases (Fast)'],
                  ['word', 'Word-synced (Precise)'],
                ]}
                onChange={(timestampGranularity) => onChange({timestampGranularity})}
              />
              <SelectRow
                label="Whisper language"
                value={settings.whisperLanguage}
                options={WHISPER_LANGUAGE_OPTIONS.map((o) => [o.code, o.label] as const)}
                onChange={(whisperLanguage) => onChange({whisperLanguage})}
              />
              <SelectRow
                label="Whisper variant"
                value={settings.whisperSize}
                options={[
                  ['tiny', 'Tiny'],
                  ['base', 'Base'],
                  ['small', 'Small'],
                  ['turbo', 'Large v3 Turbo'],
                ]}
                onChange={(whisperSize) => onChange({whisperSize})}
              />
            </div>
          </Section>

          <Section title="Performance">
            <ToggleRow
              label="Keep model loaded"
              hint="Repeat runs start faster, but the memory stays in use (about 1.2 GB for Voz)."
              checked={settings.keepModelLoaded}
              onChange={(keepModelLoaded) => onChange({keepModelLoaded})}
            />
            <ToggleRow
              label="Battery saver"
              hint="Uses at most 2 processor threads. Runs cooler, but may take longer."
              checked={settings.batterySaver}
              onChange={(batterySaver) => onChange({batterySaver})}
            />
          </Section>

          <Section title="Screen and background" hint="Changes apply from the next run.">
            <ToggleRow
              label="Keep screen on while processing"
              hint="The screen can turn off again when the job ends."
              checked={settings.keepScreenOn}
              onChange={(keepScreenOn) => onChange({keepScreenOn})}
            />
            <ToggleRow
              label="Keep working with the screen off"
              hint="Phones only. Plays near-silent audio, which can pause your music. Your phone may still stop the job."
              checked={settings.runWithScreenOff}
              onChange={(runWithScreenOff) => onChange({runWithScreenOff})}
            />
          </Section>

          <Section title="Export">
            <SelectRow
              label="Preferred format (highlighted, and used by Ctrl/⌘+E)"
              value={settings.exportFormat}
              options={TRANSCRIPT_FORMAT_META.map((f) => [f.id, `${f.label} · ${f.description}`] as const)}
              onChange={(exportFormat) => onChange({exportFormat})}
            />
            <div className="space-y-1">
              <p className="text-xs font-medium text-[var(--ink-secondary)]">Subtitle wrapping</p>
              <SubtitleWrapFields value={subtitleWrap} onChange={onChangeSubtitleWrap} />
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
};
