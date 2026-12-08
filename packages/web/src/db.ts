import Dexie, { type DexieOptions, type EntityTable } from 'dexie';
import type { Course, EventEnvelope } from '@lyceum/core';

/** An event as stored on the device. `synced` is 0 until the server has it (Dexie can't index booleans). */
export type StoredEvent = EventEnvelope & { synced: 0 | 1 };

export interface StoredCourse {
  id: string;
  version: string;
  course: Course;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export type LyceumDb = Dexie & {
  events: EntityTable<StoredEvent, 'id'>;
  courses: EntityTable<StoredCourse, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
};

export function openDb(name = 'lyceum', options?: DexieOptions): LyceumDb {
  const db = new Dexie(name, options) as LyceumDb;
  db.version(1).stores({
    events: 'id, synced, courseId',
    courses: 'id',
    meta: 'key',
  });
  return db;
}

export async function getMeta<T>(db: LyceumDb, key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(db: LyceumDb, key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
