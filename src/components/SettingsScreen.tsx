import React, {useCallback, useEffect, useState} from 'react';
import {deleteCachedModelEntry, listCachedModels} from '../services/cache';
import type {BrowserNotificationPermission} from '../services/notifications';
import type {CachedModelEntry, SubtitleWrapOptions} from '../types';
import {formatBytesCompact} from '../utils/cacheInfo';
import type {AppSettings} from '../utils/settings';
import {FORMAT_OPTIONS, LANGUAGE_OPTIONS, TIMING_OPTIONS, WHISPER_SIZE_OPTIONS} from './sheets';
import {SubtitleWrapFields} from './SubtitleWrapFields';
import {ActionRow, ScreenHeader, SectionTitle, SelectRow, SwitchRow} from './ui';

const Group: React.FC<{title: string; children: React.ReactNode}> = ({title, children}) => (
  <section>
    <SectionTitle ruled>{title}</SectionTitle>
    <div className="rows">{children}</div>
  </section>
);

interface SettingsScreenProps {
  settings: AppSettings;
  onChange: (patch: Partial<AppSettings>) => void;
  subtitleWrap: SubtitleWrapOptions;
  onChangeSubtitleWrap: (wrap: SubtitleWrapOptions) => void;
  theme: 'light' | 'dark';
  onChangeTheme: (theme: 'light' | 'dark') => void;
  notifyOn: boolean;
  notifyPermission: BrowserNotificationPermission;
  onToggleNotify: () => void;
  /** Undefined once the app is installed. */
  onInstall?: () => void;
  isRunning: boolean;
  storageMB: number;
  onStorageChanged: () => Promise<void>;
  onDeleteEverything: () => Promise<void>;
  onBack: () => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  settings,
  onChange,
  subtitleWrap,
  onChangeSubtitleWrap,
  theme,
  onChangeTheme,
  notifyOn,
  notifyPermission,
  onToggleNotify,
  onInstall,
  onBack,
  ...storage
}) => (
  <>
    <ScreenHeader title="Settings" onBack={onBack} />
    <main className="flex-1 min-h-0 overflow-y-auto px-5 pt-3 pb-[max(32px,env(safe-area-inset-bottom))] lg:px-12 lg:pt-11">
      <div className="flex max-w-[640px] flex-col gap-8">
        <h1 className="hidden lg:block text-[34px] font-semibold tracking-[-0.018em]">Settings</h1>

        <Group title="New transcripts">
          <SelectRow
            label="Model"
            value={settings.engine}
            options={[
              ['auto', 'Automatic'],
              ['voz', 'Voz'],
              ['whisper', 'Whisper'],
              ['phonon', 'Phonon'],
            ]}
            onChange={(engine) => onChange({engine})}
          />
          <SelectRow
            label="Timing"
            value={settings.timestampGranularity}
            options={TIMING_OPTIONS}
            onChange={(timestampGranularity) => onChange({timestampGranularity})}
          />
          <SelectRow
            label="Whisper size"
            value={settings.whisperSize}
            options={WHISPER_SIZE_OPTIONS}
            onChange={(whisperSize) => onChange({whisperSize})}
          />
          <SelectRow
            label="Whisper language"
            value={settings.whisperLanguage}
            options={LANGUAGE_OPTIONS}
            onChange={(whisperLanguage) => onChange({whisperLanguage})}
          />
          <SelectRow
            label="Export as"
            hint="Also what Ctrl or ⌘ and E saves"
            value={settings.exportFormat}
            options={FORMAT_OPTIONS}
            onChange={(exportFormat) => onChange({exportFormat})}
          />
          <div className="py-3">
            <SubtitleWrapFields value={subtitleWrap} onChange={onChangeSubtitleWrap} />
          </div>
        </Group>

        <Group title="While it works">
          <SwitchRow
            label="Keep the screen on"
            checked={settings.keepScreenOn}
            onChange={(keepScreenOn) => onChange({keepScreenOn})}
          />
          <SwitchRow
            label="Continue when the screen is off"
            hint="Phones only. It can pause your music, and some phones still stop the work."
            checked={settings.runWithScreenOff}
            onChange={(runWithScreenOff) => onChange({runWithScreenOff})}
          />
          {notifyPermission !== 'unsupported' && (
            <SwitchRow
              label="Tell me when it is done"
              hint={notifyPermission === 'denied' ? 'Notifications are blocked in your browser settings' : undefined}
              checked={notifyOn}
              disabled={notifyPermission === 'denied'}
              onChange={onToggleNotify}
            />
          )}
          <SwitchRow
            label="Battery saver"
            hint="Slower, but the device stays cooler"
            checked={settings.batterySaver}
            onChange={(batterySaver) => onChange({batterySaver})}
          />
          <SwitchRow
            label="Keep the model ready"
            hint="Starts sooner next time, but keeps using memory (about 1.2 GB for Voz)"
            checked={settings.keepModelLoaded}
            onChange={(keepModelLoaded) => onChange({keepModelLoaded})}
          />
        </Group>

        <Group title="Clean-up">
          <SelectRow
            label="Loudness after cleaning"
            value={settings.lufsPreset}
            options={[
              ['spotify', 'Spotify, −14 LUFS'],
              ['applePodcasts', 'Apple Podcasts, −19 LUFS'],
              ['youtube', 'YouTube, −14 LUFS'],
              ['broadcast', 'Broadcast, −23 LUFS'],
            ]}
            onChange={(lufsPreset) => onChange({lufsPreset})}
          />
          <SelectRow
            label="Ums to catch"
            value={settings.uhmBias}
            options={[
              ['precision', 'Only clear ones'],
              ['balanced', 'Balanced'],
              ['recall', 'As many as possible'],
            ]}
            onChange={(uhmBias) => onChange({uhmBias})}
          />
          <SelectRow
            label="Ignore voices under"
            hint="Of all the talking"
            value={String(settings.minSpeakerShare)}
            options={[0, 0.05, 0.1, 0.15, 0.2, 0.25].map((v) => [String(v), `${Math.round(v * 100)}%`] as const)}
            onChange={(v) => onChange({minSpeakerShare: Number(v)})}
          />
        </Group>

        <Group title="App">
          <SelectRow
            label="Appearance"
            value={theme}
            options={[
              ['light', 'Light'],
              ['dark', 'Dark'],
            ]}
            onChange={onChangeTheme}
          />
          {onInstall && (
            <ActionRow
              label="Install on this device"
              hint="Opens in its own window, and works offline"
              onClick={onInstall}
            />
          )}
        </Group>

        <Storage {...storage} />

        <p className="hidden lg:block text-sm text-sub">
          Keyboard: Space plays and pauses, J and L skip 5 seconds, Ctrl or ⌘ and Z undoes.
        </p>
      </div>
    </main>
  </>
);

const Storage: React.FC<
  Pick<SettingsScreenProps, 'isRunning' | 'storageMB' | 'onStorageChanged' | 'onDeleteEverything'>
> = ({isRunning, storageMB, onStorageChanged, onDeleteEverything}) => {
  const [entries, setEntries] = useState<CachedModelEntry[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const refresh = useCallback(async () => setEntries(await listCachedModels()), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await work();
      await refresh();
      await onStorageChanged();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Group title="Storage">
      {entries?.map((entry) => (
        <div key={entry.id} className="row">
          <span className="min-w-0 flex-1">
            <span className="block break-words font-medium">{entry.label}</span>
            <span className="block text-sm text-sub">{formatBytesCompact(entry.bytes)}</span>
          </span>
          <button
            type="button"
            disabled={busy !== null || isRunning}
            aria-label={`Remove ${entry.label}`}
            onClick={() => run(entry.id, () => deleteCachedModelEntry(entry))}
            className="btn-text text-[15px]"
          >
            {busy === entry.id ? 'Removing' : 'Remove'}
          </button>
        </div>
      ))}
      {entries?.length === 0 && (
        <p className="row text-[15px] text-sub">No models on this device yet. Each one downloads the first time you use it.</p>
      )}
      <div className="row flex-wrap">
        <span className="min-w-[180px] flex-1">
          <span className="block font-medium">Delete everything</span>
          <span className="block text-sm text-sub">
            All models and saved recordings, {storageMB.toLocaleString('en')} MB
          </span>
        </span>
        {confirming ? (
          <span className="flex gap-5">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => run('all', onDeleteEverything).then(() => setConfirming(false))}
              className="btn-text text-[15px] text-error"
            >
              {busy === 'all' ? 'Deleting' : 'Yes, delete'}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setConfirming(false)}
              className="btn-text text-[15px]"
            >
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            disabled={busy !== null || isRunning}
            onClick={() => setConfirming(true)}
            className="btn-text text-[15px]"
          >
            Delete
          </button>
        )}
      </div>
    </Group>
  );
};
