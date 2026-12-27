import {useSyncExternalStore} from 'react';

let now = 0;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Playback time in seconds. It changes many times a second, so it is kept out of the app's state. */
export function setPlaybackTime(sec: number): void {
  if (sec === now) return;
  now = sec;
  listeners.forEach((listener) => listener());
}

/** Something that depends on the playback time. The component only renders again when the answer changes. */
export function usePlayback<T extends string | number | boolean>(select: (sec: number) => T): T {
  return useSyncExternalStore(subscribe, () => select(now));
}
