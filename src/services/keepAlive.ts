import {encodeWavBlob} from '../utils/audioMath';
import {isMobileDevice} from './device';

/** Loops a 40 Hz tone at -60 dBFS: inaudible on phones, but enough for the browser to treat the page as playing media. */
function startBackgroundAudio(): () => void {
  const rate = 8000;
  const tone = new Float32Array(rate * 10);
  for (let i = 0; i < tone.length; i++) tone[i] = 0.001 * Math.sin((2 * Math.PI * 40 * i) / rate);
  const url = URL.createObjectURL(encodeWavBlob(tone, rate));
  const audio = new Audio(url);
  audio.loop = true;
  audio.play().catch(() => {});
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({title: 'Processing audio', artist: 'Speechdesk'});
  }
  return () => {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
  };
}

/**
 * Keep the screen on while a job runs and, on phones, ask the OS to keep the page running if the screen is
 * turned off anyway. Call synchronously from the click that starts the job, or browsers block the audio.
 * Background execution is best effort: the OS can still suspend the page. Returns a stop function.
 */
export function startKeepAlive({screen, background}: {screen: boolean; background: boolean}): () => void {
  let stopped = false;
  let pending = false;
  let sentinel: WakeLockSentinel | null = null;

  const acquire = async () => {
    if (!screen || stopped || pending || document.visibilityState !== 'visible') return;
    if (sentinel && !sentinel.released) return;
    pending = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (stopped) void lock.release();
      else sentinel = lock;
    } catch {
      // Unsupported browser or battery saver
    } finally {
      pending = false;
    }
  };

  // The browser drops the lock whenever the page is hidden, so take it again on return.
  document.addEventListener('visibilitychange', acquire);
  void acquire();
  const stopAudio = background && isMobileDevice() ? startBackgroundAudio() : null;

  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', acquire);
    void sentinel?.release().catch(() => {});
    stopAudio?.();
  };
}
