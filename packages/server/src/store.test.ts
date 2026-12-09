import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEvent, reduce, type LyceumEvent } from '@lyceum/core';
import { EventStore } from './store';

const NOW = '2026-12-07T12:00:00.000Z';

function events(n: number, prefix = 'e'): LyceumEvent[] {
  return Array.from({ length: n }, (_, i) =>
    makeEvent(
      i % 2 ? 'item_completed' : 'item_reopened',
      { id: `${prefix}${i}`, deviceId: 'desktop', courseId: 'intro-bayes', at: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString() },
      { itemId: `item-${i % 7}` },
    ),
  );
}

const stores: EventStore[] = [];
const dirs: string[] = [];
function open(path = ':memory:') {
  const s = new EventStore(path);
  stores.push(s);
  return s;
}
afterEach(() => {
  for (const s of stores.splice(0)) {
    try {
      s.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('EventStore', () => {
  it('ignores IDs already present, so repeating a sync is harmless', () => {
    const s = open();
    const batch = events(10);
    expect(s.insert(batch, NOW)).toEqual({ inserted: 10, duplicates: 0, rejected: [] });
    expect(s.insert(batch, NOW)).toEqual({ inserted: 0, duplicates: 10, rejected: [] });
    expect(s.insert([...events(12)], NOW)).toMatchObject({ inserted: 2, duplicates: 10 });
    expect(s.count()).toBe(12);
  });

  it('rejects invalid envelopes but keeps unknown event types', () => {
    const s = open();
    const r = s.insert(
      [
        { id: 'x', deviceId: 'd', courseId: 'c', at: 'yesterday', type: 'item_completed', payload: {} },
        { id: 'y', deviceId: 'd', courseId: 'c', at: NOW, type: 'from_a_newer_version', payload: { a: 1 } },
        'not an object',
      ],
      NOW,
    );
    expect(r.inserted).toBe(1);
    expect(r.rejected.map((x) => x.index)).toEqual([0, 2]);
    expect(s.since(0).events[0]).toMatchObject({ id: 'y', type: 'from_a_newer_version', payload: { a: 1 } });
  });

  it('pages events by cursor in batches of 500', () => {
    const s = open();
    s.insert(events(1200), NOW);
    const p1 = s.since(0);
    expect(p1.events).toHaveLength(500);
    expect(p1.more).toBe(true);
    const p2 = s.since(p1.cursor);
    expect(p2.events[0]!.id).toBe('e500');
    const p3 = s.since(p2.cursor);
    expect(p3.events).toHaveLength(200);
    expect(p3.more).toBe(false);
    const p4 = s.since(p3.cursor);
    expect(p4).toEqual({ events: [], cursor: p3.cursor, more: false });
  });

  it('numbers events in arrival order, not by their timestamps', () => {
    const s = open();
    const [a, b] = events(2);
    s.insert([b!], NOW);
    s.insert([a!], NOW);
    expect(s.since(0).events.map((e) => e.id)).toEqual(['e1', 'e0']);
  });

  it('returns events exactly as sent and persists across restarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lyceum-store-'));
    dirs.push(dir);
    const path = join(dir, 'data', 'progress.db');
    const sent = events(30);
    const s1 = open(path);
    s1.insert(sent, NOW);
    s1.close();
    const s2 = open(path);
    expect(s2.all()).toEqual(sent);
    expect(reduce(s2.all())).toEqual(reduce(sent));
  });
});

describe('devices', () => {
  it('records each device and its last sync', () => {
    const s = open();
    s.touchDevice('phone', 'Android · Chrome', '2026-12-09T08:00:00.000Z');
    s.touchDevice('desktop', 'Windows · Edge', '2026-12-09T09:00:00.000Z');
    s.touchDevice('phone', 'Android · Chrome', '2026-12-09T10:00:00.000Z');
    expect(s.devices()).toEqual([
      { id: 'phone', label: 'Android · Chrome', firstSeen: '2026-12-09T08:00:00.000Z', lastSync: '2026-12-09T10:00:00.000Z' },
      { id: 'desktop', label: 'Windows · Edge', firstSeen: '2026-12-09T09:00:00.000Z', lastSync: '2026-12-09T09:00:00.000Z' },
    ]);
  });

  it('upgrades a milestone 1 database without touching its events', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lyceum-store-'));
    dirs.push(dir);
    const path = join(dir, 'progress.db');
    const v1 = open(path);
    v1.insert(events(5), NOW);
    v1.db.exec('DROP TABLE devices');
    v1.db.pragma('user_version = 1');
    v1.close();
    const v2 = open(path);
    expect(v2.db.pragma('user_version', { simple: true })).toBe(2);
    expect(v2.all()).toEqual(events(5));
    v2.touchDevice('phone', 'Android · Chrome', NOW);
    expect(v2.devices()).toHaveLength(1);
  });
});
