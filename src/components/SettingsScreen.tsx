import {AudioLines, ChevronRight, Download, FileText, Gauge, HardDrive, SunMoon, type LucideIcon} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import {deleteCachedModelEntry, listCachedModels} from '../services/cache';
import type {BrowserNotificationPermission} from '../services/notifications';
import type {CachedModelEntry, DeviceProfile, SubtitleWrapOptions} from '../types';
import {formatBytesCompact} from '../utils/cacheInfo';
import {plural} from '../utils/format';
import {runsOnDevice, whisperSizeFor} from '../utils/modelGuide';
import type {AppSettings, WorkSpeed} from '../utils/settings';
import {FORMAT_OPTIONS, LANGUAGE_OPTIONS, TIMING_OPTIONS, WHISPER_SIZE_OPTIONS} from './sheets';
import {SubtitleWrapFields} from './SubtitleWrapFields';
import {ActionRow, DeleteButton, ScreenHeader, SelectRow, SwitchRow} from './ui';

const SECTIONS = [
  {id: 'transcripts', icon: FileText, title: 'Transcripts', hint: 'Model, language and timing'},
  {id: 'export', icon: Download, title: 'Export', hint: 'File format and subtitle lines'},
  {id: 'speed', icon: Gauge, title: 'Speed and battery', hint: 'How much of this device it uses'},
  {id: 'cleanup', icon: AudioLines, title: 'Clean-up', hint: 'Loudness, ums and voices'},
  {id: 'app', icon: SunMoon, title: 'App', hint: 'Appearance and notifications'},
  {id: 'storage', icon: HardDrive, title: 'Storage', hint: 'Models and saved recordings'},
] as const satisfies ReadonlyArray<{id: string; icon: LucideIcon; title: string; hint: string}>;

export type SettingsSection = (typeof SECTIONS)[number]['id'];

const SPEED_HINTS: Record<WorkSpeed, string> = {
  full: 'Fastest, but other apps can feel slow meanwhile',
  shared: 'Phonon and Whisper leave the graphics chip free for part of the time',
  saver: 'Slowest. The device stays cooler.',
};

interface SettingsScreenProps {
  /** Undefined shows the list of sections on phones, and the first section on a computer. */
  section?: SettingsSection;
  onOpenSection: (section: SettingsSection, replace: boolean) => void;
  profile: DeviceProfile;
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
  historyCount: number;
  onStorageChanged: () => Promise<void>;
  onClearHistory: () => Promise<void>;
  onDeleteEverything: () => Promise<void>;
  onBack: () => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = (props) => {
  const open = props.section ?? 'transcripts';
  return (
    <>
      <ScreenHeader
        title={SECTIONS.find((s) => s.id === props.section)?.title ?? 'Settings'}
        onBack={props.onBack}
      />
      <main className="flex-1 min-h-0 overflow-y-auto px-5 pt-3 pb-[max(32px,env(safe-area-inset-bottom))] lg:px-12 lg:pt-11">
        <h1 className="hidden lg:block pb-6 text-[34px] font-semibold tracking-[-0.018em]">Settings</h1>
        <div className="lg:flex lg:gap-12">
          <nav aria-label="Settings" className={`rows lg:block lg:w-52 lg:shrink-0 ${props.section ? 'hidden' : ''}`}>
            {SECTIONS.map(({id, icon: Icon, title, hint}) => (
              <button
                key={id}
                type="button"
                aria-current={id === open ? 'true' : undefined}
                // Side by side on a computer, one after the other on a phone
                onClick={() => props.onOpenSection(id, window.matchMedia('(min-width: 1024px)').matches)}
                className="row row-press min-h-[62px] lg:min-h-[46px] lg:border-b-0 lg:aria-[current]:font-semibold lg:aria-[current]:text-action"
              >
                <Icon className="mx-1 h-[21px] w-[21px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block max-lg:font-medium">{title}</span>
                  <span className="block text-sm text-sub lg:hidden">{hint}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-sub lg:hidden" aria-hidden="true" />
              </button>
            ))}
          </nav>
          <section className={`min-w-0 max-w-[560px] flex-1 ${props.section ? '' : 'hidden lg:block'}`}>
            <h2 className="hidden lg:block border-b border-mute pb-2 font-semibold">
              {SECTIONS.find((s) => s.id === open)!.title}
            </h2>
            <div className="rows">
              <Section {...props} section={open} />
            </div>
          </section>
        </div>
      </main>
    </>
  );
};

const Section: React.FC<SettingsScreenProps> = ({section, settings, onChange, ...p}) => {
  // Leaving room holds back the graphics chip, which phones never use
  const workSpeed = p.profile.isMobile && settings.workSpeed === 'shared' ? 'full' : settings.workSpeed;
  switch (section) {
    case 'transcripts':
      return (
        <>
          <SelectRow
            label="Model"
            value={runsOnDevice(settings.engine, p.profile) ? settings.engine : 'auto'}
            options={(
              [
                ['auto', 'Automatic'],
                ['voz', 'Voz'],
                ['whisper', 'Whisper'],
                ['phonon', 'Phonon'],
              ] as const
            ).filter(([id]) => runsOnDevice(id, p.profile))}
            onChange={(engine) => onChange({engine})}
          />
          {(settings.engine === 'auto' || settings.engine === 'whisper' || !runsOnDevice(settings.engine, p.profile)) && (
            <>
              <SelectRow
                label="Whisper size"
                value={whisperSizeFor(settings.whisperSize, p.profile)}
                options={WHISPER_SIZE_OPTIONS.filter(([size]) => runsOnDevice(size, p.profile))}
                onChange={(whisperSize) => onChange({whisperSize})}
              />
              <SelectRow
                label="Whisper language"
                value={settings.whisperLanguage}
                options={LANGUAGE_OPTIONS}
                onChange={(whisperLanguage) => onChange({whisperLanguage})}
              />
            </>
          )}
          <SelectRow
            label="Timing"
            value={settings.timestampGranularity}
            options={TIMING_OPTIONS}
            onChange={(timestampGranularity) => onChange({timestampGranularity})}
          />
        </>
      );
    case 'export':
      return (
        <>
          <SelectRow
            label="Export as"
            hint="Also what Ctrl or ⌘ and E saves"
            value={settings.exportFormat}
            options={FORMAT_OPTIONS}
            onChange={(exportFormat) => onChange({exportFormat})}
          />
          <div className="py-3">
            <p className="pb-2 font-medium">Subtitles</p>
            <SubtitleWrapFields value={p.subtitleWrap} onChange={p.onChangeSubtitleWrap} />
          </div>
        </>
      );
    case 'speed':
      return (
        <>
          <SelectRow
            label="Speed"
            hint={SPEED_HINTS[workSpeed]}
            value={workSpeed}
            options={(
              [
                ['full', 'Full speed'],
                ['shared', 'Leave room for other apps'],
                ['saver', 'Battery saver'],
              ] as const
            ).filter(([id]) => !(p.profile.isMobile && id === 'shared'))}
            onChange={(speed) => onChange({workSpeed: speed})}
          />
          {p.profile.gpuVendor === 'intel' && !p.profile.isMobile && navigator.userAgent.includes('Windows') && (
            <p className="row block text-sm text-sub text-pretty">
              Models run on the Intel graphics chip, which usually draws the screen too. If this computer also has an
              NVIDIA or AMD chip, open Windows Settings, then System, Display, Graphics. Pick your browser there, choose
              High performance, and restart the browser.
            </p>
          )}
          <SwitchRow
            label="Keep the model ready"
            hint="Starts sooner next time, but keeps using memory (about 1.2 GB for Voz)"
            checked={settings.keepModelLoaded}
            onChange={(keepModelLoaded) => onChange({keepModelLoaded})}
          />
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
        </>
      );
    case 'cleanup':
      return (
        <>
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
        </>
      );
    case 'app':
      return (
        <>
          <SelectRow
            label="Appearance"
            value={p.theme}
            options={[
              ['light', 'Light'],
              ['dark', 'Dark'],
            ]}
            onChange={p.onChangeTheme}
          />
          {p.onInstall && (
            <ActionRow
              label="Install on this device"
              hint="Opens in its own window, and works offline"
              onClick={p.onInstall}
            />
          )}
          {p.notifyPermission !== 'unsupported' && (
            <SwitchRow
              label="Tell me when it is done"
              hint={p.notifyPermission === 'denied' ? 'Notifications are blocked in your browser settings' : undefined}
              checked={p.notifyOn}
              disabled={p.notifyPermission === 'denied'}
              onChange={p.onToggleNotify}
            />
          )}
          <p className="row hidden lg:block text-sm text-sub">
            Keyboard: Space plays and pauses, J and L skip 5 seconds, Ctrl or ⌘ and Z undoes.
          </p>
        </>
      );
    default:
      return <Storage {...p} />;
  }
};

const Storage: React.FC<
  Pick<
    SettingsScreenProps,
    'isRunning' | 'storageMB' | 'historyCount' | 'onStorageChanged' | 'onClearHistory' | 'onDeleteEverything'
  >
> = ({isRunning, storageMB, historyCount, onStorageChanged, onClearHistory, onDeleteEverything}) => {
  const [entries, setEntries] = useState<CachedModelEntry[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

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
    <>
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
      {historyCount > 0 && (
        <div className="row flex-wrap">
          <span className="min-w-[180px] flex-1">
            <span className="block font-medium">Saved recordings</span>
            <span className="block text-sm text-sub">{plural(historyCount, 'result')} under Earlier. Models stay.</span>
          </span>
          <DeleteButton label="Delete" disabled={busy !== null || isRunning} onDelete={onClearHistory} />
        </div>
      )}
      <div className="row flex-wrap">
        <span className="min-w-[180px] flex-1">
          <span className="block font-medium">Delete everything</span>
          <span className="block text-sm text-sub">
            All models and saved recordings, {storageMB.toLocaleString('en')} MB
          </span>
        </span>
        <DeleteButton
          label="Delete"
          disabled={busy !== null || isRunning}
          onDelete={() => run('all', onDeleteEverything)}
        />
      </div>
    </>
  );
};
