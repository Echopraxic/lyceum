import { liveQuery } from 'dexie';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { reduce, type Course, type State } from '@lyceum/core';
import { openDb } from './db';
import { appFetch, isNative } from './native';
import { SyncClient, type SyncStatus } from './sync';
import { updateDownloads } from './downloads';


/** How often to check for changed course folders while the app is open. The phone checks less often, to save battery. */
const POLL_MS = isNative() ? 30_000 : 3000;

interface AppData {
  client: SyncClient;
  status: SyncStatus;
  /** undefined while loading from the device. */
  state: State | undefined;
  courses: Course[] | undefined;
}

const Ctx = createContext<AppData | null>(null);

function useLive<T>(query: () => Promise<T>, client: SyncClient): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setValue, error: (e: unknown) => console.error(e) });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  return value;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const client = useMemo(() => {
    const c = new SyncClient(openDb(), appFetch);
    // Courses downloaded to this device follow changes on the computer.
    c.onCoursesChanged = (ids) => updateDownloads(c.db, ids);
    return c;
  }, []);
  const [status, setStatus] = useState<SyncStatus>(client.getStatus());
  const events = useLive(() => client.db.events.toArray(), client);
  const stored = useLive(() => client.db.courses.toArray(), client);

  useEffect(() => {
    const unsub = client.subscribe(setStatus);
    void client.refreshPending();
    void client.sync();
    // Sync on open, on return to the foreground, on reconnect, after each event
    // (SyncClient.record), and on a short timer so new course folders appear.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void client.sync();
    };
    const onOnline = () => void client.sync();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void client.sync();
    }, POLL_MS);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [client]);

  const state = useMemo(() => (events ? reduce(events) : undefined), [events]);
  const courses = useMemo(
    () => stored?.map((s) => s.course).sort((a, b) => a.title.localeCompare(b.title)),
    [stored],
  );

  return <Ctx.Provider value={{ client, status, state, courses }}>{children}</Ctx.Provider>;
}

export function useApp(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}
