import {Eye, X} from 'lucide-react';
import {useEffect, useState} from 'react';

const MOCKUPS = [
  {
    id: 'a',
    title: 'Option A — Single Page Scroll + Sticky Toolbar',
    description:
      'Removes the inner transcript scrollbar so the whole app uses one natural browser scrollbar. Keeps Phrases/Words, exports, Search, Replace, and Edit pinned below the tabs as you scroll.',
    src: `${import.meta.env.BASE_URL}mockups/option-a.jpg`,
  },
  {
    id: 'c',
    title: 'Option C — Single Scroll + Reader Mode Toggle',
    description:
      'Same single scrollbar plus a Reader Mode toggle that collapses tabs, controls, and waveform into a slim top bar and mini bottom playback bar so ~90% of the screen is pure transcript.',
    src: `${import.meta.env.BASE_URL}mockups/option-c.jpg`,
  },
];

export function MockupPreview() {
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="swiss-btn fixed bottom-4 right-4 z-40 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[var(--accent-border)] bg-[var(--surface)] text-[var(--ink)] shadow-lg hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <Eye className="w-3.5 h-3.5 text-[var(--accent)]" strokeWidth={1.6} />
        View mockups (A &amp; C)
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Scrollbar layout mockups A and C"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="swiss-modal w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--border)] bg-[var(--surface)]">
              <div>
                <h2 className="text-sm font-semibold">Transcript Scrollbar Mockups (A &amp; C)</h2>
                <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                  Temporary preview — tell me A or C and I&apos;ll implement it and remove these mockups.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close mockups"
                className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.6} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 p-5">
              {MOCKUPS.map((m) => (
                <figure key={m.id} className="space-y-2.5">
                  <div className="rounded-md overflow-hidden border border-[var(--border)] bg-[#121211]">
                    <img
                      src={m.src}
                      alt={m.title}
                      className="w-full h-auto block"
                    />
                  </div>
                  <figcaption className="space-y-1">
                    <div className="text-sm font-semibold text-[var(--ink)]">{m.title}</div>
                    <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                      {m.description}
                    </p>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
