import {isMobileDevice} from '../services/device';
import {Sheet} from './ui';

/** Only for browsers that do not let a page open the install window itself, such as every browser on iPhone. */
export function InstallSheet({isIOS, onClose}: {isIOS: boolean; onClose: () => void}) {
  const steps = isIOS
    ? ['Tap the Share button of your browser.', 'Choose Add to Home Screen.', 'Tap Add.']
    : isMobileDevice()
      ? ['Open the menu of your browser.', 'Tap Install app or Add to Home screen.', 'Confirm with Install.']
      : ['Open this page in Chrome or Edge.', 'Click the install icon at the end of the address bar.'];

  return (
    <Sheet title="Install Speechdesk" onClose={onClose}>
      <p className="pb-3 text-[15px] text-sub text-pretty">
        {isIOS
          ? 'On iPhone and iPad, only you can add an app:'
          : 'Your browser did not offer to install it here. It may already be installed. If not:'}
      </p>
      <ol className="list-decimal space-y-2 pl-5 pb-5">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <button type="button" onClick={onClose} className="btn btn-primary w-full">
        Got it
      </button>
    </Sheet>
  );
}
