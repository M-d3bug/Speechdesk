import {AudioLines, ChevronRight, Download, FileText, Gauge, HardDrive, ListTree, SunMoon, type LucideIcon} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import {deleteCachedModelEntry, listCachedModels} from '../services/cache';
import {isMobileDevice} from '../services/device';
import type {BrowserNotificationPermission} from '../services/notifications';
import type {CachedModelEntry, DeviceProfile, SubtitleWrapOptions} from '../types';
import {formatBytesCompact} from '../utils/cacheInfo';
import {plural} from '../utils/format';
import type {AppSettings, WorkSpeed} from '../utils/settings';
import {summaryService} from '../utils/summary';
import {FORMAT_OPTIONS, LANGUAGE_OPTIONS, TIMING_OPTIONS, WHISPER_SIZE_OPTIONS} from './sheets';
import {SummaryServiceFields, useSummarySetup} from './Summary';
import {SubtitleWrapFields} from './SubtitleWrapFields';
import {ActionRow, DeleteButton, ScreenHeader, SelectRow, SwitchRow} from './ui';

const SECTIONS = [
  {id: 'transcripts', icon: FileText, title: 'Transcripts'},
  {id: 'summaries', icon: ListTree, title: 'Summaries'},
  {id: 'export', icon: Download, title: 'Export'},
  {id: 'speed', icon: Gauge, title: 'Speed and battery'},
  {id: 'cleanup', icon: AudioLines, title: 'Clean-up'},
  {id: 'app', icon: SunMoon, title: 'App'},
  {id: 'storage', icon: HardDrive, title: 'Storage'},
] as const satisfies ReadonlyArray<{id: string; icon: LucideIcon; title: string}>;

export type SettingsSection = (typeof SECTIONS)[number]['id'];

const SPEED_HINTS: Record<WorkSpeed, string> = {
  full: 'Other apps can feel slow meanwhile',
  shared: 'A bit slower',
  saver: 'Slowest, but keeps the device cool',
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
            {SECTIONS.map(({id, icon: Icon, title}) => (
              <button
                key={id}
                type="button"
                aria-current={id === open ? 'true' : undefined}
                // Side by side on a computer, one after the other on a phone
                onClick={() => props.onOpenSection(id, window.matchMedia('(min-width: 1024px)').matches)}
                className="row row-press min-h-[54px] lg:min-h-[46px] lg:border-b-0 lg:aria-[current]:font-semibold lg:aria-[current]:text-action"
              >
                <Icon className="mx-1 h-[21px] w-[21px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span className="min-w-0 flex-1 max-lg:font-medium">{title}</span>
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
  switch (section) {
    case 'transcripts':
      return (
        <>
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
          {settings.engine !== 'voz' && settings.engine !== 'phonon' && (
            <>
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
            </>
          )}
          <SelectRow
            label="Timing"
            value={settings.timestampGranularity}
            options={TIMING_OPTIONS}
            onChange={(timestampGranularity) => onChange({timestampGranularity})}
          />
          <SwitchRow
            label="Follow along while playing"
            checked={settings.followPlayback}
            onChange={(followPlayback) => onChange({followPlayback})}
          />
        </>
      );
    case 'summaries':
      return <Summaries />;
    case 'export':
      return (
        <>
          <SelectRow
            label="Export as"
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
            hint={SPEED_HINTS[settings.workSpeed]}
            value={settings.workSpeed}
            options={[
              ['full', 'Full speed'],
              ['shared', 'Leave room for other apps'],
              ['saver', 'Battery saver'],
            ]}
            onChange={(workSpeed) => onChange({workSpeed})}
          />
          {p.profile.gpuVendor === 'intel' && !isMobileDevice() && navigator.userAgent.includes('Windows') && (
            <p className="row block text-sm text-sub text-pretty">
              To use an NVIDIA or AMD chip instead of Intel, set this browser to High performance in the Windows graphics
              settings.
            </p>
          )}
          <SwitchRow
            label="Keep the model ready"
            hint="Starts sooner, but keeps using memory"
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
            hint="Phones only. Can pause your music."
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
              hint="Works offline. On Android, you can also share recordings to it."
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
            Keyboard: Space plays and pauses, J and L skip 5 seconds. Ctrl or ⌘ with Z undoes, with E exports.
          </p>
        </>
      );
    default:
      return <Storage {...p} />;
  }
};

const Summaries: React.FC = () => {
  const [setup, change] = useSummarySetup();
  return (
    <>
      <SummaryServiceFields setup={setup} onChange={change} />
      <p className="py-3 text-sm text-sub text-pretty">
        Summaries are written online with your own key. Only the text is sent, never the recording.{' '}
        {summaryService(setup.service).note}
      </p>
    </>
  );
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
        <p className="row text-[15px] text-sub">No models on this device yet.</p>
      )}
      {historyCount > 0 && (
        <div className="row flex-wrap">
          <span className="min-w-[180px] flex-1">
            <span className="block font-medium">Saved recordings</span>
            <span className="block text-sm text-sub">{plural(historyCount, 'recording')}</span>
          </span>
          <DeleteButton label="Delete" disabled={busy !== null || isRunning} onDelete={onClearHistory} />
        </div>
      )}
      <div className="row flex-wrap">
        <span className="min-w-[180px] flex-1">
          <span className="block font-medium">Delete everything</span>
          <span className="block text-sm text-sub">
            All models, saved recordings and keys, {storageMB.toLocaleString('en')} MB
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
