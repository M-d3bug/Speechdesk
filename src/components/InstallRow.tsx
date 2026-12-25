import {useState} from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {ActionRow, Sheet} from './ui';

export function InstallRow() {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  if (isInstalled) return null;

  const steps = isIOS
    ? ['Tap Share in Safari.', 'Choose Add to Home Screen.', 'Tap Add.']
    : [
        'Open this page in its own tab in Chrome, Edge or Brave.',
        'Click the install icon in the address bar, or open the menu and choose Install Speechdesk.',
      ];

  return (
    <>
      <ActionRow
        label="Install on this device"
        hint="Opens in its own window, and works offline"
        onClick={() => {
          if (isInstallable) void install();
          else setShowGuide(true);
        }}
      />
      {showGuide && (
        <Sheet title="Install Speechdesk" onClose={() => setShowGuide(false)}>
          <ol className="list-decimal space-y-2 pl-5 pb-4">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="pb-5 text-[15px] text-sub text-pretty">
            Use each model once while you are online. After that it works without a connection.
          </p>
          <button type="button" onClick={() => setShowGuide(false)} className="btn btn-primary w-full">
            Got it
          </button>
        </Sheet>
      )}
    </>
  );
}
