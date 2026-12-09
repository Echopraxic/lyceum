import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { EventEnvelope } from '@lyceum/core';

export const SYNC_BATCH = 500;
const SCHEMA_VERSION = 2;

export interface InsertResult {
  inserted: number;
  duplicates: number;
  /** Events rejected because their envelope is invalid. */
  rejected: Array<{ index: number; reason: string }>;
}

export interface EventPage {
  events: EventEnvelope[];
  /** Highest sequence number included; pass it back as the next cursor. */
  cursor: number;
  /** True when more events are waiting past this page. */
  more: boolean;
}

export interface DeviceRow {
  id: string;
  label: string;
  firstSeen: string;
  lastSync: string;
}

/**
 * Append-only event store. The server numbers events in the order it receives
 * them; inserting an event whose ID is already present does nothing.
 */
export class EventStore {
  readonly db: Database.Database;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  private migrate() {
    const version = this.db.pragma('user_version', { simple: true }) as number;
    if (version < 1) {
      this.db.exec(`
        CREATE TABLE events (
          seq         INTEGER PRIMARY KEY AUTOINCREMENT,
          id          TEXT NOT NULL UNIQUE,
          device_id   TEXT NOT NULL,
          course_id   TEXT NOT NULL,
          at          TEXT NOT NULL,
          type        TEXT NOT NULL,
          payload     TEXT NOT NULL,
          received_at TEXT NOT NULL
        );
        CREATE INDEX events_course ON events(course_id);
      `);
    }
    if (version < 2) {
      // Which devices sync, and when they last did. Not progress: nothing is reduced from it.
      this.db.exec(`
        CREATE TABLE devices (
          id         TEXT PRIMARY KEY,
          label      TEXT NOT NULL,
          first_seen TEXT NOT NULL,
          last_sync  TEXT NOT NULL
        );
      `);
    }
    this.db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }

  /** Insert events, ignoring IDs already stored. Runs in one transaction. */
  insert(events: unknown[], receivedAt: string): InsertResult {
    const result: InsertResult = { inserted: 0, duplicates: 0, rejected: [] };
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO events (id, device_id, course_id, at, type, payload, received_at)
       VALUES (@id, @deviceId, @courseId, @at, @type, @payload, @receivedAt)`,
    );
    const run = this.db.transaction(() => {
      events.forEach((raw, index) => {
        const parsed = EventEnvelope.safeParse(raw);
        if (!parsed.success) {
          result.rejected.push({ index, reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
          return;
        }
        const e = parsed.data;
        const info = stmt.run({ ...e, payload: JSON.stringify(e.payload ?? null), receivedAt });
        if (info.changes === 1) result.inserted++;
        else result.duplicates++;
      });
    });
    run();
    return result;
  }

  /** Events numbered after `cursor`, oldest first, at most `limit`. */
  since(cursor: number, limit = SYNC_BATCH): EventPage {
    const rows = this.db
      .prepare(`SELECT seq, id, device_id, course_id, at, type, payload FROM events WHERE seq > ? ORDER BY seq LIMIT ?`)
      .all(cursor, limit + 1) as Array<{ seq: number; id: string; device_id: string; course_id: string; at: string; type: string; payload: string }>;
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    return {
      events: page.map((r) => ({ id: r.id, deviceId: r.device_id, courseId: r.course_id, at: r.at, type: r.type, payload: JSON.parse(r.payload) as unknown })),
      cursor: page.length ? page[page.length - 1]!.seq : cursor,
      more,
    };
  }

  /** Every stored event, oldest first (for reducing and export). */
  all(): EventEnvelope[] {
    const out: EventEnvelope[] = [];
    let cursor = 0;
    for (;;) {
      const page = this.since(cursor, 5000);
      out.push(...page.events);
      cursor = page.cursor;
      if (!page.more) return out;
    }
  }

  /** Note that a device synced. */
  touchDevice(id: string, label: string, at: string) {
    this.db
      .prepare(
        `INSERT INTO devices (id, label, first_seen, last_sync) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET label = excluded.label, last_sync = excluded.last_sync`,
      )
      .run(id, label, at, at);
  }

  devices(): DeviceRow[] {
    return (this.db.prepare('SELECT id, label, first_seen, last_sync FROM devices ORDER BY last_sync DESC').all() as Array<{ id: string; label: string; first_seen: string; last_sync: string }>).map(
      (r) => ({ id: r.id, label: r.label, firstSeen: r.first_seen, lastSync: r.last_sync }),
    );
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n;
  }

  close() {
    this.db.close();
  }
}
