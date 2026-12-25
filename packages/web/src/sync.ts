import type { CourseVersion } from './types';
import type { EventEnvelope, EventType, Payload } from '@lyceum/core';
import { getMeta, setMeta, type LyceumDb, type StoredCourse, type StoredEvent } from './db';

export const BATCH = 500;

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error';

export interface SyncStatus {
  state: SyncState;
  /** Events recorded on this device that the server doesn't have yet. */
  pending: number;
  /** ISO time of the last successful sync, or null. */
  lastSynced: string | null;
  error: string | null;
}

type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface SyncResponse {
  events: EventEnvelope[];
  cursor: number;
  more: boolean;
  courses: CourseVersion[];
}

function uuid(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * One path on every device: write the event locally, update the screen, then sync.
 * Syncing sends unsynced events in batches and pulls everything the server
 * numbered after this device's cursor. Repeating a sync is harmless.
 */
export class SyncClient {
  private status: SyncStatus = { state: 'idle', pending: 0, lastSynced: null, error: null };
  private listeners = new Set<(s: SyncStatus) => void>();
  private running: Promise<void> | null = null;
  private again = false;
  private deviceIdValue: string | null = null;

  constructor(
    readonly db: LyceumDb,
    private readonly fetchFn: FetchLike,
    private readonly baseUrl = '',
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Called after a sync with the IDs of courses whose parsed copy changed (downloads update their files). */
  onCoursesChanged: ((ids: string[]) => Promise<void>) | null = null;

  /**
   * Add events from a progress file (Settings > Import). Events already on this device
   * are skipped, so importing a file twice changes nothing. Returns how many were new.
   */
  async importEvents(events: readonly EventEnvelope[]): Promise<number> {
    let added = 0;
    await this.db.transaction('rw', this.db.events, async () => {
      const existing = await this.db.events.bulkGet(events.map((e) => e.id));
      const fresh = events.filter((_, i) => !existing[i]).map((e): StoredEvent => ({ ...e, synced: 0 }));
      added = fresh.length;
      if (fresh.length) await this.db.events.bulkAdd(fresh);
    });
    await this.refreshPending();
    if (added) void this.sync();
    return added;
  }

  async deviceId(): Promise<string> {
    if (this.deviceIdValue) return this.deviceIdValue;
    let id = await getMeta<string>(this.db, 'deviceId');
    if (!id) {
      id = uuid();
      await setMeta(this.db, 'deviceId', id);
    }
    this.deviceIdValue = id;
    return id;
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  subscribe(fn: (s: SyncStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private setStatus(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const fn of this.listeners) fn(this.status);
  }

  async refreshPending(): Promise<void> {
    this.setStatus({ pending: await this.db.events.where('synced').equals(0).count() });
  }

  /**
   * Start over with a newly paired computer: send every event again and ask for all of
   * its events. Both sides skip what they already have, so nothing is lost or doubled.
   */
  async resetForNewComputer(): Promise<void> {
    await this.db.transaction('rw', this.db.events, this.db.meta, async () => {
      await this.db.events.toCollection().modify({ synced: 0 });
      await setMeta(this.db, 'cursor', 0);
    });
    await this.refreshPending();
  }

  /** Record an event on this device, then sync in the background. */
  async record<T extends EventType>(courseId: string, type: T, payload: Payload<T>): Promise<EventEnvelope> {
    const event: EventEnvelope = { id: uuid(), deviceId: await this.deviceId(), courseId, at: this.now().toISOString(), type, payload };
    await this.db.events.add({ ...event, synced: 0 });
    await this.refreshPending();
    void this.sync();
    return event;
  }

  /** Sync now. Concurrent calls share one run, and a call during a run triggers one more. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.runOnce();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async runOnce(): Promise<void> {
    this.setStatus({ state: 'syncing' });
    try {
      let versions: CourseVersion[] = [];
      for (;;) {
        const pending = await this.db.events.where('synced').equals(0).limit(BATCH).toArray();
        const cursor = (await getMeta<number>(this.db, 'cursor')) ?? 0;
        const res = await this.post({ events: pending.map(stripLocal), cursor, deviceId: await this.deviceId() });
        await this.db.transaction('rw', this.db.events, this.db.meta, async () => {
          if (pending.length) await this.db.events.bulkUpdate(pending.map((e) => ({ key: e.id, changes: { synced: 1 as const } })));
          const incomingIds = res.events.map((e) => e.id);
          const existing = await this.db.events.bulkGet(incomingIds);
          const fresh = res.events.filter((_, i) => !existing[i]).map((e): StoredEvent => ({ ...e, synced: 1 }));
          if (fresh.length) await this.db.events.bulkAdd(fresh);
          await setMeta(this.db, 'cursor', res.cursor);
        });
        versions = res.courses;
        const stillPending = await this.db.events.where('synced').equals(0).count();
        if (!res.more && (stillPending === 0 || pending.length === 0)) break;
      }
      const changed = await this.refreshCourses(versions);
      await this.refreshPending();
      if (changed.length && this.onCoursesChanged) await this.onCoursesChanged(changed).catch((e: unknown) => console.error(e));
      this.setStatus({ state: 'idle', lastSynced: this.now().toISOString(), error: null });
    } catch (e) {
      await this.refreshPending();
      const offline = e instanceof TypeError || (e instanceof Error && e.name === 'NetworkError');
      this.setStatus({ state: offline ? 'offline' : 'error', error: e instanceof Error ? e.message : String(e) });
    }
  }

  private async post(body: { events: EventEnvelope[]; cursor: number; deviceId: string }): Promise<SyncResponse> {
    const res = await this.fetchFn(`${this.baseUrl}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`The server answered ${res.status}.`);
    return (await res.json()) as SyncResponse;
  }

  /** Fetch courses whose version changed and drop ones whose folder is gone. */
  private async refreshCourses(remote: CourseVersion[]): Promise<string[]> {
    const local = await this.db.courses.toArray();
    const localVersion = new Map(local.map((c) => [c.id, c.version]));
    const remoteIds = new Set(remote.map((c) => c.id));
    const changed: string[] = [];
    for (const r of remote) {
      if (localVersion.get(r.id) === r.version) continue;
      const res = await this.fetchFn(`${this.baseUrl}/api/courses/${encodeURIComponent(r.id)}`);
      if (!res.ok) continue;
      await this.db.courses.put((await res.json()) as StoredCourse);
      if (localVersion.has(r.id)) changed.push(r.id);
    }
    const gone = local.filter((c) => !remoteIds.has(c.id)).map((c) => c.id);
    if (gone.length) await this.db.courses.bulkDelete(gone);
    return [...changed, ...gone];
  }
}

function stripLocal(e: StoredEvent): EventEnvelope {
  const { synced: _synced, ...rest } = e;
  return rest;
}
