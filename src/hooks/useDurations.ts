import {useEffect, useReducer} from 'react';

const cache = new WeakMap<File, number>();

function readDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement('audio');
    const url = URL.createObjectURL(file);
    const finish = (sec: number) => {
      window.clearTimeout(timer);
      el.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(sec) ? sec : 0);
    };
    const timer = window.setTimeout(() => finish(0), 5000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => finish(el.duration);
    el.onerror = () => finish(0);
    el.src = url;
  });
}

/** Length of each file in seconds, read one file at a time. Undefined until read, 0 when the browser cannot tell. */
export function useDurations(files: File[]): (file: File) => number | undefined {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const missing = files.find((f) => !cache.has(f));

  useEffect(() => {
    if (!missing) return;
    let cancelled = false;
    void readDuration(missing).then((sec) => {
      cache.set(missing, sec);
      if (!cancelled) refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [missing]);

  return (file) => cache.get(file);
}
