import Dexie, { type DexieOptions, type EntityTable } from 'dexie';
import type { AnswerValue, Course, EventEnvelope } from '@lyceum/core';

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

/**
 * Answers to a test in progress. Kept on this device only (guide section 4) and written on
 * every change, so closing the browser mid-test loses nothing.
 */
export interface Draft {
  /** courseId + '/' + itemId */
  key: string;
  courseId: string;
  itemId: string;
  /** Made when the draft starts, so a repeated submit can only ever create one attempt. */
  attemptId: string;
  startedAt: string;
  updatedAt: string;
  answers: Record<string, AnswerValue>;
  /** questionHash of each question's text when it was answered. */
  hashes: Record<string, string>;
}

/** A course downloaded to this device: which files are stored, keyed by size and change time. */
export interface DownloadRecord {
  courseId: string;
  /** Course version when the files were last brought up to date. */
  version: string;
  files: Record<string, { key: string; size: number }>;
  bytes: number;
  downloadedAt: string;
}

export type LyceumDb = Dexie & {
  downloads: EntityTable<DownloadRecord, 'courseId'>;
  events: EntityTable<StoredEvent, 'id'>;
  courses: EntityTable<StoredCourse, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
  drafts: EntityTable<Draft, 'key'>;
};

export function openDb(name = 'lyceum', options?: DexieOptions): LyceumDb {
  const db = new Dexie(name, options) as LyceumDb;
  db.version(1).stores({
    events: 'id, synced, courseId',
    courses: 'id',
    meta: 'key',
  });
  db.version(2).stores({ drafts: 'key, courseId' });
  db.version(3).stores({ downloads: 'courseId' });
  return db;
}

export async function getMeta<T>(db: LyceumDb, key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(db: LyceumDb, key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
