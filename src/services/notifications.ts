import type {CompletionNotificationPayload} from '../utils/notifications';

export type BrowserNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function getNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showDesktopNotification(payload: CompletionNotificationPayload): void {
  if (getNotificationPermission() !== 'granted') return;
  try {
    const icon = `${import.meta.env.BASE_URL}pwa-192x192.png`;
    const n = new Notification(payload.title, {
      body: payload.body,
      icon,
      tag: 'speechdesk-job-complete',
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus restriction
      }
      n.close();
    };
  } catch {
    // Ignore OS notification failures (e.g. sandboxed iframe)
  }
}
