import {RotateCcw} from 'lucide-react';
import React, {useState} from 'react';
import {findModels, loadSummarySetup, saveSummarySetup} from '../services/summarizer';
import type {PipelineResult} from '../types';
import {displayName} from '../utils/format';
import {ON_DEVICE, SUMMARY_SERVICES, type SummarySetup, summaryService, summaryToText} from '../utils/summary';
import {TRANSLATION_LANGUAGES} from '../utils/translation';
import {Footer, IconButton, ScreenHeader, SelectRow, Sheet} from './ui';

const SERVICE_OPTIONS = [...SUMMARY_SERVICES.map((s) => [s.id, s.label] as const), [ON_DEVICE, 'On this device'] as const];
const LANGUAGE_CHOICES = [['', 'Same as the recording'] as const, ...TRANSLATION_LANGUAGES];

export function useSummarySetup() {
  const [setup, setSetup] = useState(loadSummarySetup);
  return [
    setup,
    (next: SummarySetup) => {
      setSetup(next);
      saveSummarySetup(next);
    },
  ] as const;
}

/** What happens to the text, in a sentence or two. */
export function privacyNote(id: SummarySetup['service']): string {
  if (id === ON_DEVICE) {
    return 'Nothing leaves this device. Downloads 219 MB the first time. The model is small, so check names and numbers.';
  }
  const {company, note = ''} = summaryService(id);
  return `Sends the text to ${company}, not the recording. ${note}`;
}

/** Which service writes the summaries, and the person's own key for it. */
export const SummaryServiceFields: React.FC<{setup: SummarySetup; onChange: (setup: SummarySetup) => void}> = ({
  setup,
  onChange,
}) => {
  const [key, setKey] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState('');

  const chooseService = (id: SummarySetup['service']) => {
    setKey('');
    setError('');
    onChange({...setup, service: id});
  };
  if (setup.service === ON_DEVICE) {
    return (
      <div className="rows">
        <SelectRow label="Service" value={setup.service} options={SERVICE_OPTIONS} onChange={chooseService} />
      </div>
    );
  }
  const service = summaryService(setup.service);
  const access = setup.connected[service.id];

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsChecking(true);
    setError('');
    try {
      const models = await findModels(service, key.trim());
      onChange({...setup, connected: {...setup.connected, [service.id]: {key: key.trim(), models, model: models[0]}}});
      setKey('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <>
      <fieldset disabled={isChecking} className="rows">
        <SelectRow label="Service" value={setup.service} options={SERVICE_OPTIONS} onChange={chooseService} />
        {access && (
          <>
            <SelectRow
              label="Model"
              value={access.model}
              options={access.models.map((id) => [id, id] as const)}
              onChange={(model) =>
                onChange({...setup, connected: {...setup.connected, [service.id]: {...access, model}}})
              }
            />
            <div className="row">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Your key</span>
                <span className="block text-sm text-sub">Ends in {access.key.slice(-4)}, saved on this device</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  const {[service.id]: _removed, ...connected} = setup.connected;
                  onChange({...setup, connected});
                }}
                className="btn-text text-[15px]"
              >
                Remove
              </button>
            </div>
          </>
        )}
      </fieldset>
      {!access && (
        <form onSubmit={connect} className="flex flex-col gap-2 pt-3">
          <label>
            <span className="block pb-1.5 font-medium">Your {service.name} key</span>
            <input
              type="password"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="done"
              required
              value={key}
              onChange={(e) => setKey(e.target.value)}
              className="field"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-error text-pretty">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <a href={service.keyUrl} target="_blank" rel="noopener noreferrer" className="btn-text text-[15px]">
              Get a key
            </a>
            <span className="text-sm text-sub">Saved on this device only</span>
          </div>
          <button type="submit" disabled={isChecking || !key.trim()} className="btn btn-primary w-full">
            {isChecking ? 'Checking the key' : 'Use this key'}
          </button>
        </form>
      )}
    </>
  );
};

export const SummarySheet: React.FC<{
  replaces: boolean;
  onSummarize: (setup: SummarySetup) => void;
  onClose: () => void;
}> = ({replaces, onSummarize, onClose}) => {
  const [setup, change] = useSummarySetup();
  const isReady = setup.service === ON_DEVICE || setup.connected[setup.service];
  return (
    <Sheet title="Summarize" onClose={onClose}>
      <SummaryServiceFields setup={setup} onChange={change} />
      {isReady && (
        <>
          <div className="rows border-t border-line">
            <SelectRow
              label="Write in"
              value={setup.language}
              options={LANGUAGE_CHOICES}
              onChange={(language) => change({...setup, language})}
            />
          </div>
          <p className="py-3 text-sm text-sub text-pretty">
            {privacyNote(setup.service)}
            {replaces && ' Replaces the summary you have.'}
          </p>
          <button type="button" onClick={() => onSummarize(setup)} className="btn btn-primary w-full">
            Summarize
          </button>
        </>
      )}
    </Sheet>
  );
};

export const SummaryScreen: React.FC<{
  result: PipelineResult;
  textSize: number;
  isRunning: boolean;
  onAgain: () => void;
  onSave: () => void;
  onBack: () => void;
  strip: React.ReactNode;
}> = ({result, textSize, isRunning, onAgain, onSave, onBack, strip}) => {
  const [copied, setCopied] = useState(false);
  const {text, points} = result.summary!;
  const copy = async () => {
    await navigator.clipboard.writeText(summaryToText(result.summary!));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <>
      <ScreenHeader title={displayName(result.fileName)} onBack={onBack}>
        <IconButton icon={RotateCcw} label="Summarize again" disabled={isRunning} onClick={onAgain} />
      </ScreenHeader>
      {strip}
      <main className="flex-1 min-h-0 overflow-y-auto px-5 pt-4 pb-6 lg:px-12 lg:pt-9">
        <div dir="auto" className="max-w-[640px] break-words leading-[1.58]" style={{fontSize: textSize}}>
          {text && <p className="whitespace-pre-line">{text}</p>}
          {points.length > 0 && (
            <>
              <h2 className="pb-1 pt-6 font-semibold">Key points</h2>
              <ul className="list-disc space-y-2 ps-5 marker:text-action">
                {points.map((point, i) => (
                  <li key={i}>{point}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      </main>
      <Footer raised>
        <div className="flex w-full gap-3 lg:px-7">
          <button type="button" onClick={copy} className="btn btn-primary flex-1 lg:flex-none">
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" onClick={onSave} className="btn btn-secondary min-h-[50px] flex-1 lg:flex-none">
            Save
          </button>
          <button
            type="button"
            disabled={isRunning}
            onClick={onAgain}
            className="btn-text ml-3 hidden lg:inline-flex"
          >
            Summarize again
          </button>
        </div>
      </Footer>
    </>
  );
};
