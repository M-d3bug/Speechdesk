import {SlidersHorizontal} from 'lucide-react';
import type {PipelineResult} from '../types';
import {AppBrandIcon} from './AppBrandIcon';
import {EarlierRow} from './HistoryScreen';
import {FilePicker, IconButton} from './ui';
import {IDLE_PEAKS, Waveform} from './Waveform';

interface HomeScreenProps {
  history: PipelineResult[];
  isRunning: boolean;
  strip: React.ReactNode;
  onPick: (files: File[]) => void;
  onSample: () => void;
  onOpen: (item: PipelineResult) => void;
  onSeeAll: () => void;
  onSettings: () => void;
  /** Undefined once the app is installed. */
  onInstall?: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  history,
  isRunning,
  strip,
  onPick,
  onSample,
  onOpen,
  onSeeAll,
  onSettings,
  onInstall,
}) => (
  <main className="flex-1 min-h-0 overflow-y-auto flex flex-col">
    <header className="lg:hidden flex items-center justify-between pl-5 pr-2.5 pt-[max(12px,env(safe-area-inset-top))] pb-2">
      <div className="flex items-center gap-2.5 text-lg font-semibold">
        <AppBrandIcon />
        Speechdesk
      </div>
      <IconButton icon={SlidersHorizontal} label="Settings" onClick={onSettings} />
    </header>
    {strip}

    <div className="flex flex-col lg:my-auto lg:gap-11 lg:py-10">
      <div className="mt-5 lg:mt-0 lg:hidden">
        <Waveform peaks={IDLE_PEAKS} progress={0.38} height={112} />
      </div>
      <div className="hidden lg:block">
        <Waveform peaks={IDLE_PEAKS} progress={0.38} height={170} />
      </div>

      <div className="flex flex-col gap-3 px-5 pt-7 lg:items-start lg:gap-3.5 lg:px-16 lg:pt-0">
        <h1 className="text-[34px] lg:text-5xl font-semibold leading-[1.12] tracking-[-0.018em]">
          <span className="lg:hidden">Turn recordings into text</span>
          <span className="hidden lg:inline">Drop your recordings here</span>
        </h1>
        <p className="text-sub lg:text-lg text-pretty">
          Pick one, or a whole batch. Audio or video. Everything stays on this device.
        </p>
        <div className="mt-2 flex flex-col items-center gap-1 lg:flex-row lg:gap-6">
          <FilePicker
            onPick={onPick}
            disabled={isRunning}
            className="btn btn-primary w-full min-h-[54px] text-[17px] lg:w-auto lg:px-[26px]"
          >
            Choose recordings
          </FilePicker>
          <button type="button" disabled={isRunning} onClick={onSample} className="btn-text">
            Try a 2-second sample
          </button>
          {onInstall && (
            <button type="button" onClick={onInstall} className="btn-text">
              Install the app
            </button>
          )}
        </div>
        {isRunning && (
          <p className="text-center text-[15px] text-sub">You can add more when the current work is done.</p>
        )}
      </div>
    </div>

    {history.length > 0 && (
      <section className="mt-auto px-5 pt-8 pb-[max(18px,env(safe-area-inset-bottom))] lg:hidden">
        <div className="flex items-center justify-between border-b border-mute">
          <h2 className="text-[15px] font-semibold">Earlier</h2>
          <button type="button" onClick={onSeeAll} className="btn-text text-[15px]">
            See all
          </button>
        </div>
        <div className="rows">
          {history.slice(0, 3).map((item) => (
            <EarlierRow key={item.id} item={item} onOpen={onOpen} />
          ))}
        </div>
      </section>
    )}
  </main>
);
