// The bridge to the Android app (android/). In a browser there is no bridge and every
// function here falls back to ordinary web behaviour.
//
// The app shows these same pages from its own copy. It answers GET requests itself by
// passing them to the paired computer, but Android does not show it the body of a POST,
// so POSTs go through the bridge. The phone's key never enters this page.

interface AndroidBridge {
  info(): string;
  post(id: string, path: string, body: string): void;
  pair(id: string, link: string): void;
  unpair(): void;
  openedLink(): string;
  theme(dark: boolean): void;
  saveFile(id: string, name: string, text: string): void;
}

interface Reply {
  status: number;
  body: string;
}

declare global {
  interface Window {
    LyceumAndroid?: AndroidBridge;
    lyceumReply?: (id: string, status: number, body: string) => void;
  }
}

const waiting = new Map<string, (r: Reply) => void>();

function ask(send: (bridge: AndroidBridge, id: string) => void): Promise<Reply> {
  const bridge = window.LyceumAndroid!;
  window.lyceumReply ??= (id, status, body) => {
    waiting.get(id)?.({ status, body });
    waiting.delete(id);
  };
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    send(bridge, id);
  });
}

/** True inside the Lyceum Android app. */
export function isNative(): boolean {
  return typeof window !== 'undefined' && !!window.LyceumAndroid;
}

export interface NativeInfo {
  paired: boolean;
  /** The computer's last working address, e.g. 192.168.1.20. */
  computer: string | null;
  version: string;
}

export function nativeInfo(): NativeInfo {
  return JSON.parse(window.LyceumAndroid!.info()) as NativeInfo;
}

/** Marks an answer the app made itself because the computer could not be reached. */
const OFFLINE_HEADER = 'x-lyceum-offline';
const NOT_PAIRED = 'This phone is no longer paired with your computer. Pair it again in Settings. Nothing on this phone is lost.';

/** fetch for the computer's API. As with fetch, a TypeError means the computer could not be reached. */
export async function appFetch(url: string, init?: RequestInit): Promise<Response> {
  if (!isNative()) return fetch(url, init);
  let res: Response;
  if (init?.method === 'POST') {
    const r = await ask((b, id) => b.post(id, url, typeof init.body === 'string' ? init.body : '{}'));
    if (r.status === 0) throw new TypeError('Failed to fetch');
    res = new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json' } });
  } else {
    res = await fetch(url, init);
    if (res.headers.has(OFFLINE_HEADER)) throw new TypeError('Failed to fetch');
  }
  if (res.status === 401) throw new Error(NOT_PAIRED);
  return res;
}

/** A pairing code opened from another app, such as the camera. Given once. */
export function openedLink(): string {
  return window.LyceumAndroid!.openedLink();
}

/** Pair with the computer from its code, scanned or typed. Returns null when it worked, otherwise what went wrong. */
export async function pairWithComputer(link: string): Promise<string | null> {
  const r = await ask((b, id) => b.pair(id, link.trim()));
  return r.status === 200 ? null : r.body;
}

export function unpairComputer(): void {
  window.LyceumAndroid!.unpair();
}

/** Ask where to save a text file. Returns false if it was cancelled or failed. */
export async function saveFile(name: string, text: string): Promise<boolean> {
  return (await ask((b, id) => b.saveFile(id, name, text))).status === 200;
}
