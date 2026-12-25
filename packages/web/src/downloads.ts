// "Download to this phone" (guide section 9): stores a course's files in Cache Storage,
// where the service worker serves them offline. Parsed courses already sync to every
// device; a download adds the original files (PDFs, Word layouts). Never automatic,
// except that a course already downloaded is brought up to date after a sync.
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import type { DownloadRecord, LyceumDb } from './db';
import { FILES_CACHE } from './files-cache';
import { appFetch } from './native';

export interface RemoteFile {
  name: string;
  size: number;
  modified: number;
  /** Word files: the formatted HTML version is stored too. */
  html: boolean;
}

export const fileKey = (f: RemoteFile) => `${f.size}:${f.modified}`;

export function fileUrl(courseId: string, name: string, html = false): string {
  return `/api/files/${encodeURIComponent(courseId)}/${encodeURIComponent(name)}${html ? '?format=html' : ''}`;
}

export function urlsFor(courseId: string, f: RemoteFile): string[] {
  return f.html ? [fileUrl(courseId, f.name), fileUrl(courseId, f.name, true)] : [fileUrl(courseId, f.name)];
}

/** Which files a stored download must fetch again, and which it must drop. */
export function planUpdate(stored: DownloadRecord['files'], remote: readonly RemoteFile[]): { fetch: RemoteFile[]; remove: string[] } {
  const names = new Set(remote.map((f) => f.name));
  return {
    fetch: remote.filter((f) => stored[f.name]?.key !== fileKey(f)),
    remove: Object.keys(stored).filter((n) => !names.has(n)),
  };
}

async function listFiles(courseId: string): Promise<{ version: string; files: RemoteFile[] } | null> {
  const res = await appFetch(`/api/courses/${encodeURIComponent(courseId)}/files`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The computer answered ${res.status}.`);
  return (await res.json()) as { version: string; files: RemoteFile[] };
}

async function store(cache: Cache, courseId: string, f: RemoteFile): Promise<void> {
  for (const url of urlsFor(courseId, f)) {
    const res = await appFetch(url, { headers: { 'x-lyceum-download': '1' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`Couldn't download ${f.name} (the computer answered ${res.status}).`);
    await cache.put(url, res);
  }
}

async function drop(cache: Cache, courseId: string, name: string) {
  await cache.delete(fileUrl(courseId, name));
  await cache.delete(fileUrl(courseId, name, true));
}

export function downloadsSupported(): boolean {
  return typeof caches !== 'undefined';
}

/** Ask the browser not to clear stored data when space runs low. Returns whether it agreed. */
export async function askToKeepData(): Promise<boolean> {
  try {
    return (await navigator.storage?.persisted?.()) || ((await navigator.storage?.persist?.()) ?? false);
  } catch {
    return false;
  }
}

/** Download (or bring up to date) every file of a course. */
export async function downloadCourse(db: LyceumDb, courseId: string, onProgress?: (done: number, total: number) => void): Promise<DownloadRecord> {
  const list = await listFiles(courseId);
  if (!list) throw new Error('This course is no longer on the computer.');
  const prev = (await db.downloads.get(courseId))?.files ?? {};
  const plan = planUpdate(prev, list.files);
  const cache = await caches.open(FILES_CACHE);
  const total = plan.fetch.reduce((n, f) => n + f.size, 0);
  let done = 0;
  onProgress?.(0, total);
  const files = { ...prev };
  for (const name of plan.remove) {
    await drop(cache, courseId, name);
    delete files[name];
  }
  for (const f of plan.fetch) {
    await store(cache, courseId, f);
    files[f.name] = { key: fileKey(f), size: f.size };
    done += f.size;
    onProgress?.(done, total);
  }
  const record: DownloadRecord = {
    courseId,
    version: list.version,
    files,
    bytes: Object.values(files).reduce((n, f) => n + f.size, 0),
    downloadedAt: new Date().toISOString(),
  };
  await db.downloads.put(record);
  return record;
}

/** After a sync: update downloaded courses that changed, and remove ones that are gone. */
export async function updateDownloads(db: LyceumDb, courseIds: readonly string[]): Promise<void> {
  if (!downloadsSupported()) return;
  for (const id of courseIds) {
    if (!(await db.downloads.get(id))) continue;
    if (!(await db.courses.get(id))) await removeDownload(db, id);
    else await downloadCourse(db, id);
  }
}

export async function removeDownload(db: LyceumDb, courseId: string): Promise<void> {
  const rec = await db.downloads.get(courseId);
  if (rec && downloadsSupported()) {
    const cache = await caches.open(FILES_CACHE);
    for (const name of Object.keys(rec.files)) await drop(cache, courseId, name);
  }
  await db.downloads.delete(courseId);
}

/** Size of the course's files on the computer, for the button. */
export async function courseSize(courseId: string): Promise<number | null> {
  try {
    const list = await listFiles(courseId);
    return list ? list.files.reduce((n, f) => n + f.size, 0) : null;
  } catch {
    return null;
  }
}

export function useDownload(db: LyceumDb, courseId: string): DownloadRecord | null | undefined {
  const [rec, setRec] = useState<DownloadRecord | null | undefined>(undefined);
  useEffect(() => {
    const sub = liveQuery(() => db.downloads.get(courseId)).subscribe({ next: (r) => setRec(r ?? null), error: (e: unknown) => console.error(e) });
    return () => sub.unsubscribe();
  }, [db, courseId]);
  return rec;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
