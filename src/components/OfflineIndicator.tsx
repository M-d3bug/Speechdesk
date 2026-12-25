import {useOnlineStatus} from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <p
      role="status"
      className="shrink-0 border-b border-line bg-surface px-5 pt-[max(8px,env(safe-area-inset-top))] pb-2 text-center text-sm text-sub"
    >
      You are offline. Models already on this device still work.
    </p>
  );
}
