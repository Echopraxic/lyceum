import { appFetch } from './native';

// Small helpers for the import and review endpoints. These need the server, so
// they work on the computer (and later the phone while connected), not offline.

export class ApiError extends Error {}

export async function api<T>(url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await appFetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e) {
    if (!(e instanceof TypeError)) throw new ApiError(e instanceof Error ? e.message : String(e));
    throw new ApiError('Your computer isn’t reachable. This needs Lyceum running on the computer (npm start) and this device on the same network.');
  }
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(json.error ?? `The server answered ${res.status}.`);
  return json;
}

/** Copy text; returns false when the browser blocks it (e.g. plain http on the phone). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export type SourceStatus = 'found' | 'mismatch' | 'not-found' | 'not-checked';

export const SOURCE_LABELS: Record<SourceStatus, string> = {
  found: 'Found',
  mismatch: 'Title doesn’t match',
  'not-found': 'Not found',
  'not-checked': 'Not checked',
};
