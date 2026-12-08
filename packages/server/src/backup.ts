import { mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { EventStore } from './store';

export const KEEP_BACKUPS = 14;
const NAME = /^progress-(\d{4}-\d{2}-\d{2})\.db$/;

function localDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Back up the database once per local day using SQLite's online backup, keeping
 * the newest 14. Returns the path written, or null if today's backup exists.
 */
export async function backupIfDue(store: EventStore, dir: string, now = new Date()): Promise<string | null> {
  mkdirSync(dir, { recursive: true });
  const name = `progress-${localDate(now)}.db`;
  const existing = readdirSync(dir).filter((n) => NAME.test(n)).sort();
  if (existing.includes(name)) return null;
  const path = join(dir, name);
  await store.db.backup(path);
  const all = [...existing, name].sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) unlinkSync(join(dir, old));
  return path;
}

/** Check hourly whether today's backup is due. */
export function scheduleBackups(store: EventStore, dir: string, log: (msg: string) => void): () => void {
  const run = () =>
    backupIfDue(store, dir).then(
      (p) => p && log(`Backed up progress to ${p}`),
      (e: unknown) => log(`Backup failed: ${e instanceof Error ? e.message : String(e)}`),
    );
  void run();
  const t = setInterval(run, 60 * 60 * 1000);
  t.unref();
  return () => clearInterval(t);
}
