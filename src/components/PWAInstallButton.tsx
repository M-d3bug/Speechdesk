import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, X, Monitor, Zap } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    if (!showGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showGuide]);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Install app for offline use"
        title="Install app for offline use"
        className={`swiss-btn inline-flex h-9 shrink-0 items-center gap-1.5 rounded border px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
          isInstallable
            ? 'border-[var(--accent-btn)] bg-[var(--accent-btn)] text-[var(--accent-ink)] hover:bg-[var(--accent-btn-hover)]'
            : 'border-[var(--border-strong)] bg-transparent text-[var(--ink)] hover:bg-[var(--surface-hover)]'
        }`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
        <span className="hidden sm:inline">Install</span>
      </button>

      {showGuide &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
            onClick={() => setShowGuide(false)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-title"
          >
          <div
            className="swiss-modal w-full max-w-md rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-5 text-[var(--ink)] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="pwa-install-title" className="text-base font-semibold tracking-tight">
                  Install Speechdesk
                </h2>
                <p className="mt-1 text-xs text-[var(--ink-muted)]">
                  Run offline with cached AI models in a dedicated window.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="rounded-lg p-1 text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="mt-4 space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3.5 text-xs text-[var(--ink-secondary)]">
                <p className="flex items-center gap-2 font-medium text-[var(--ink)]">
                  <Share className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Install on iPhone or iPad
                </p>
                <ol className="list-decimal space-y-1.5 pl-4 leading-relaxed">
                  <li>Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</li>
                  <li>Scroll down and choose <strong>Add to Home Screen</strong>.</li>
                  <li>Tap <strong>Add</strong> to launch Speechdesk offline.</li>
                </ol>
              </div>
            ) : (
              <div className="mt-4 space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3.5 text-xs text-[var(--ink-secondary)]">
                <p className="flex items-center gap-2 font-medium text-[var(--ink)]">
                  <Monitor className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Install on Desktop or Android
                </p>
                <ol className="list-decimal space-y-1.5 pl-4 leading-relaxed">
                  <li>
                    Open this app in its own browser tab (if viewing inside an embedded preview).
                  </li>
                  <li>
                    In Chrome, Edge, or Brave, click the <strong>Install</strong> icon in the address bar
                    (or open the menu and select <strong>Install Speechdesk</strong>).
                  </li>
                  <li>
                    Once installed, download your preferred models once to transcribe completely offline.
                  </li>
                </ol>
              </div>
            )}

            <div className="mt-3.5 flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs text-[var(--ink-secondary)]">
              <Zap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <p className="leading-relaxed">
                Opening the standalone app in Chrome or Edge enables cached offline runtimes and
                multi-threaded CPU acceleration (<span className="font-mono">COOP/COEP</span>) alongside WebGPU.
              </p>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="swiss-btn h-9 rounded bg-[var(--accent-btn)] px-4 text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-btn-hover)] cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </>
  );
}
