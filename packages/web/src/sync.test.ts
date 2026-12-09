import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeProgressExport, parseProgressFile, reduce } from '@lyceum/core';
import { buildApp } from '../../server/src/app';
import { CourseLibrary } from '../../server/src/library';
import { EventStore } from '../../server/src/store';
import { openDb } from './db';
import { BATCH, SyncClient } from './sync';

const SAMPLE = resolve(__dirname, '../../../fixtures/sample-course/intro-bayes');

let dir: string;
let store: EventStore;
let library: CourseLibrary;
let online = true;

function client(name: string, at = () => new Date('2026-12-08T10:00:00.000Z')) {
  const app = buildApp({ store, library, port: 8420 });
  const fetchFn = async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    if (!online) throw new TypeError('Failed to fetch');
    const res = await app.inject({ method: (init?.method ?? 'GET') as 'GET', url, headers: { host: 'localhost:8420', ...init?.headers }, payload: init?.body });
    return { ok: res.statusCode < 400, status: res.statusCode, json: async () => res.json() as unknown };
  };
  const db = openDb(name, { indexedDB: new IDBFactory(), IDBKeyRange });
  return new SyncClient(db, fetchFn, '', at);
}

beforeEach(async () => {
  online = true;
  dir = mkdtempSync(join(tmpdir(), 'lyceum-sync-'));
  mkdirSync(join(dir, 'courses'));
  cpSync(SAMPLE, join(dir, 'courses', 'intro-bayes'), { recursive: true });
  store = new EventStore(':memory:');
  library = new CourseLibrary(join(dir, 'courses'), 50);
  await library.start(false);
});

afterEach(async () => {
  await library.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

async function stateOf(c: SyncClient) {
  return reduce(await c.db.events.toArray());
}

describe('SyncClient', () => {
  it('records locally, sends to the server and fetches courses', async () => {
    const desk = client('desk');
    await desk.record('intro-bayes', 'item_completed', { itemId: 'm1-reading' });
    await desk.sync();
    expect(store.count()).toBe(1);
    expect(desk.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
    expect((await desk.db.courses.toArray()).map((c) => c.id)).toEqual(['intro-bayes']);
  });

  it('keeps working offline and catches up after reconnecting', async () => {
    const desk = client('desk');
    online = false;
    await desk.record('intro-bayes', 'item_completed', { itemId: 'm1-reading' });
    await desk.sync();
    expect(desk.getStatus()).toMatchObject({ state: 'offline', pending: 1 });
    expect((await stateOf(desk)).courses['intro-bayes']!.completed['m1-reading']).toBe(true);
    online = true;
    await desk.sync();
    expect(desk.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
    expect(store.count()).toBe(1);
  });

  it('brings two devices to identical state, and repeating a sync changes nothing', async () => {
    const desk = client('desk', () => new Date('2026-12-08T10:00:00.000Z'));
    const phone = client('phone', () => new Date('2026-12-08T11:00:00.000Z'));
    online = false;
    await desk.record('intro-bayes', 'item_completed', { itemId: 'm1-reading' });
    await desk.record('intro-bayes', 'reading_position', { itemId: 'm2-reading', fraction: 0.25 });
    await phone.record('intro-bayes', 'reading_position', { itemId: 'm2-reading', fraction: 0.8, anchor: 'Later' });
    await phone.record('intro-bayes', 'item_reopened', { itemId: 'm1-reading' });
    online = true;
    await desk.sync();
    await phone.sync();
    await desk.sync();
    const a = await stateOf(desk);
    const b = await stateOf(phone);
    expect(a).toEqual(b);
    expect(a.courses['intro-bayes']!.positions['m2-reading']!.fraction).toBe(0.8);
    expect(a.courses['intro-bayes']!.completed['m1-reading']).toBe(false);
    const count = store.count();
    await desk.sync();
    await phone.sync();
    expect(store.count()).toBe(count);
    expect(await desk.db.events.count()).toBe(4);
  });

  it('sends and receives more than one batch', async () => {
    const desk = client('desk');
    online = false;
    for (let i = 0; i < BATCH + 20; i++) await desk.db.events.add({ id: `e${i}`, deviceId: 'd', courseId: 'intro-bayes', at: '2026-12-08T10:00:00.000Z', type: 'item_completed', payload: { itemId: 'm1-reading' }, synced: 0 });
    online = true;
    await desk.sync();
    expect(store.count()).toBe(BATCH + 20);
    const phone = client('phone');
    await phone.sync();
    expect(await phone.db.events.count()).toBe(BATCH + 20);
  });

  it('drops courses whose folder was removed', async () => {
    const desk = client('desk');
    await desk.sync();
    rmSync(join(dir, 'courses', 'intro-bayes'), { recursive: true });
    await library.reload('intro-bayes');
    await desk.sync();
    expect(await desk.db.courses.count()).toBe(0);
  });

  it('tells the server which device synced', async () => {
    const phone = client('phone');
    await phone.sync();
    expect(store.devices().map((d) => d.id)).toEqual([await phone.deviceId()]);
  });

  it('reports courses whose parsed copy changed, so downloads can update', async () => {
    const phone = client('phone');
    const seen: string[][] = [];
    phone.onCoursesChanged = async (ids) => void seen.push(ids);
    await phone.sync();
    expect(seen).toEqual([]);
    writeFileSync(join(dir, 'courses', 'intro-bayes', 'm1-reading.txt'), ['HEADING: Changed', 'New text.'].join(String.fromCharCode(10)));
    await library.reload('intro-bayes');
    await phone.sync();
    await phone.sync();
    expect(seen).toEqual([['intro-bayes']]);
  });

  it('imports a progress file: new events sync, and importing it again changes nothing', async () => {
    const desk = client('desk');
    await desk.record('intro-bayes', 'item_completed', { itemId: 'm1-reading' });
    await desk.record('intro-bayes', 'item_completed', { itemId: 'm1-homework' });
    const file = JSON.stringify(makeProgressExport((await desk.db.events.toArray()).map(({ synced: _s, ...e }) => e), '2026-12-09T10:00:00.000Z'));
    online = false;
    const phone = client('phone');
    const parsed = parseProgressFile(file);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(await phone.importEvents(parsed.events)).toBe(2);
    expect(await phone.importEvents(parsed.events)).toBe(0);
    expect(reduce(await phone.db.events.toArray())).toEqual(await stateOf(desk));
    online = true;
    await phone.sync();
    expect(store.count()).toBe(2);
  });
});
