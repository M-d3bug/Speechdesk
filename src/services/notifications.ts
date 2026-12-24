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

export function playCompletionChime(ok: boolean): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext || (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = ok ? [523.25, 659.25] : [349.23, 277.18];

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.26);
    });

    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore autoplay/audio device restrictions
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
