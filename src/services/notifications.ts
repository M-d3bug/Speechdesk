import type {CompletionNotificationPayload} from '../utils/notifications';

export type BrowserNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

const NOTIFICATION_TAG = 'speechdesk-job-complete';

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
  } catch (err) {
    console.warn('[Speechdesk] Notification permission request failed:', err);
    return Notification.permission;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(undefined);
    }, ms);
    promise
      .then((value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(undefined);
      });
  });
}

export async function showDesktopNotification(
  payload: CompletionNotificationPayload,
): Promise<boolean> {
  if (getNotificationPermission() !== 'granted') return false;

  const icon = new URL(`${import.meta.env.BASE_URL}pwa-192x192.png`, window.location.origin).href;
  const options: NotificationOptions & {renotify?: boolean} = {
    body: payload.body,
    icon,
    badge: icon,
    tag: NOTIFICATION_TAG,
    renotify: true,
    silent: false,
  };

  // Prefer ServiceWorkerRegistration.showNotification so notifications work on SW-controlled pages and installed PWAs.
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await withTimeout(navigator.serviceWorker.getRegistration(), 1500);
      const activeReg = reg?.active
        ? reg
        : reg
          ? await withTimeout(navigator.serviceWorker.ready, 1500)
          : undefined;
      if (activeReg && typeof activeReg.showNotification === 'function') {
        await activeReg.showNotification(payload.title, options);
        return true;
      }
    } catch (err) {
      console.warn('[Speechdesk] Service worker notification failed, falling back:', err);
    }
  }

  try {
    const n = new Notification(payload.title, options);
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus restriction
      }
      n.close();
    };
    return true;
  } catch (err) {
    console.warn('[Speechdesk] Desktop notification failed:', err);
    return false;
  }
}
