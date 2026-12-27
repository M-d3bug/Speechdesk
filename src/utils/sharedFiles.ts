/** Where the service worker leaves files that were shared to the app, until the page picks them up. */
const SHARED_CACHE = 'speechdesk-shared-v1';

export type ShareOutcome = 'files' | 'empty' | 'failed';

/** In the service worker: keeps the shared files, and says how that went. */
export async function keepSharedFiles(request: Request): Promise<ShareOutcome> {
  try {
    const files = (await request.formData()).getAll('media').filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length === 0) return 'empty';
    await caches.delete(SHARED_CACHE);
    const cache = await caches.open(SHARED_CACHE);
    for (const [i, file] of files.entries()) {
      const headers = {
        'content-type': file.type || 'application/octet-stream',
        'x-name': encodeURIComponent(file.name || 'Shared recording'),
        'x-modified': String(file.lastModified),
      };
      await cache.put(`/shared/${i}`, new Response(file, {headers}));
    }
    return 'files';
  } catch {
    await caches.delete(SHARED_CACHE).catch(() => {});
    return 'failed';
  }
}

/** In the page: the files that were shared, which are then no longer kept. */
export async function takeSharedFiles(): Promise<File[]> {
  const cache = await caches.open(SHARED_CACHE);
  const files: File[] = [];
  for (const request of await cache.keys()) {
    const res = (await cache.match(request))!;
    files.push(
      new File([await res.blob()], decodeURIComponent(res.headers.get('x-name')!), {
        type: res.headers.get('content-type')!,
        lastModified: Number(res.headers.get('x-modified')),
      }),
    );
  }
  await caches.delete(SHARED_CACHE);
  return files;
}
