import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEvent } from '@lyceum/core';
import { buildApp } from './app';
import { backupIfDue, KEEP_BACKUPS } from './backup';
import { CourseLibrary } from './library';
import { EventStore } from './store';

const SAMPLE = resolve(__dirname, '../../../fixtures/sample-course/intro-bayes');
const PORT = 8420;
const HOST = { host: `localhost:${PORT}` };

let dir: string;
let store: EventStore;
let library: CourseLibrary;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lyceum-app-'));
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

const app = () => buildApp({ store, library, port: PORT });
const ev = (id: string, deviceId: string, at: string) =>
  makeEvent('item_completed', { id, deviceId, courseId: 'intro-bayes', at }, { itemId: 'm1-reading' });

describe('sync', () => {
  it('stores events, returns everything after the cursor and the course versions', async () => {
    const a = app();
    const res = await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: [ev('e1', 'desktop', '2026-12-08T10:00:00.000Z')], cursor: 0 } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.events.map((e: { id: string }) => e.id)).toEqual(['e1']);
    expect(body.cursor).toBe(1);
    expect(body.courses).toEqual([{ id: 'intro-bayes', version: expect.any(String) }]);
  });

  it('repeating a sync changes nothing', async () => {
    const a = app();
    const payload = { events: [ev('e1', 'desktop', '2026-12-08T10:00:00.000Z'), ev('e2', 'desktop', '2026-12-08T10:01:00.000Z')], cursor: 0 };
    await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload });
    const again = await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload });
    expect(store.count()).toBe(2);
    expect(again.json().events).toHaveLength(2);
  });

  it('brings two devices to the same set of events', async () => {
    const a = app();
    const desk = await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: [ev('d1', 'desktop', '2026-12-08T10:00:00.000Z')], cursor: 0 } });
    const phone = await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: [ev('p1', 'phone', '2026-12-08T09:00:00.000Z')], cursor: 0 } });
    const desk2 = await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: [], cursor: desk.json().cursor } });
    expect(phone.json().events.map((e: { id: string }) => e.id).sort()).toEqual(['d1', 'p1']);
    expect(desk2.json().events.map((e: { id: string }) => e.id)).toEqual(['p1']);
  });

  it('rejects malformed requests and reports invalid envelopes', async () => {
    const a = app();
    expect((await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: 'x', cursor: 0 } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: [], cursor: -1 } })).statusCode).toBe(400);
    const res = await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: [{ id: 'bad' }], cursor: 0 } });
    expect(res.json().rejected).toHaveLength(1);
  });
});

describe('host and origin checks', () => {
  it('refuses unknown Host headers (DNS rebinding)', async () => {
    const res = await app().inject({ method: 'GET', url: '/api/courses', headers: { host: 'evil.example:8420' } });
    expect(res.statusCode).toBe(403);
  });

  it('refuses requests from other sites', async () => {
    const res = await app().inject({ method: 'POST', url: '/api/sync', headers: { ...HOST, origin: 'https://evil.example' }, payload: { events: [], cursor: 0 } });
    expect(res.statusCode).toBe(403);
  });

  it('accepts its own origin and a configured .ts.net host', async () => {
    const ok = await app().inject({ method: 'GET', url: '/api/courses', headers: { ...HOST, origin: `http://localhost:${PORT}` } });
    expect(ok.statusCode).toBe(200);
    const ts = buildApp({ store, library, port: PORT, extraHosts: ['desk.tail1234.ts.net'] });
    const res = await ts.inject({ method: 'GET', url: '/api/courses', headers: { host: 'desk.tail1234.ts.net', origin: 'https://desk.tail1234.ts.net' } });
    expect(res.statusCode).toBe(200);
  });
});

describe('courses and files', () => {
  it('serves a parsed course', async () => {
    const res = await app().inject({ method: 'GET', url: '/api/courses/intro-bayes', headers: HOST });
    expect(res.statusCode).toBe(200);
    expect(res.json().course.items.length).toBeGreaterThan(0);
    expect((await app().inject({ method: 'GET', url: '/api/courses/nope', headers: HOST })).statusCode).toBe(404);
  });

  it('serves original files by listed name only', async () => {
    const a = app();
    const ok = await a.inject({ method: 'GET', url: '/api/files/intro-bayes/m1-reading.txt', headers: HOST });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toContain('text/plain');
    for (const url of [
      '/api/files/intro-bayes/..%2F..%2Fsecret.txt',
      '/api/files/intro-bayes/%2E%2E%5Csecret.txt',
      '/api/files/..%2Fcourses/m1-reading.txt',
      '/api/files/intro-bayes/.hidden.txt',
    ]) {
      expect((await a.inject({ method: 'GET', url, headers: HOST })).statusCode, url).toBe(404);
    }
  });
});

describe('course library', () => {
  it('shows a course folder dropped in while running, without a restart', async () => {
    const watched = new CourseLibrary(join(dir, 'courses'), 50);
    await watched.start(true);
    try {
      const changed = new Promise<void>((r) => watched.onChange(r));
      cpSync(SAMPLE, join(dir, 'courses', 'second-course'), { recursive: true });
      await changed;
      await watched.settled();
      expect(watched.list().map((c) => c.id)).toEqual(['intro-bayes', 'second-course']);
    } finally {
      await watched.stop();
    }
  }, 15000);

  it('changes a course version when a file changes and drops removed folders', async () => {
    const before = library.list()[0]!.version;
    writeFileSync(join(dir, 'courses', 'intro-bayes', 'm1-reading.txt'), 'HEADING: Changed\nNew text.');
    await library.reload('intro-bayes');
    expect(library.list()[0]!.version).not.toBe(before);
    rmSync(join(dir, 'courses', 'intro-bayes'), { recursive: true });
    await library.reload('intro-bayes');
    expect(library.list()).toEqual([]);
  });
});

describe('backups', () => {
  it('backs up once per day and keeps the newest 14', async () => {
    const backups = join(dir, 'backups');
    store.insert([ev('e1', 'desktop', '2026-12-08T10:00:00.000Z')], '2026-12-08T10:00:00.000Z');
    for (let d = 1; d <= 20; d++) await backupIfDue(store, backups, new Date(2026, 10, d, 12));
    expect(await backupIfDue(store, backups, new Date(2026, 10, 20, 18))).toBeNull();
    const names = readdirSync(backups).sort();
    expect(names).toHaveLength(KEEP_BACKUPS);
    expect(names[0]).toBe('progress-2026-11-07.db');
    const copy = new EventStore(join(backups, names.at(-1)!));
    expect(copy.count()).toBe(1);
    copy.close();
  });
});

describe('phone support', () => {
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';

  it('records which devices sync, with a coarse label', async () => {
    const a = app();
    await a.inject({ method: 'POST', url: '/api/sync', headers: { ...HOST, 'user-agent': ANDROID }, payload: { events: [], cursor: 0, deviceId: 'phone-1' } });
    await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: [], cursor: 0 } });
    await a.inject({ method: 'POST', url: '/api/sync', headers: HOST, payload: { events: [], cursor: 0, deviceId: '../bad id' } });
    const res = await a.inject({ method: 'GET', url: '/api/devices', headers: HOST });
    expect(res.json().devices).toEqual([{ id: 'phone-1', label: 'Android · Chrome', firstSeen: expect.any(String), lastSync: expect.any(String) }]);
  });

  it('allows the detected Tailscale address, and looks again for an unknown one', async () => {
    let name: string | null = null;
    let calls = 0;
    const a = buildApp({ store, library, port: PORT, detectHost: async () => (calls++, name) });
    const ts = { host: 'study-pc.tail1a2b.ts.net', origin: 'https://study-pc.tail1a2b.ts.net' };
    const first = await a.inject({ method: 'GET', url: '/api/courses', headers: ts });
    expect(first.statusCode).toBe(403);
    const info = (await a.inject({ method: 'GET', url: '/api/phone', headers: HOST })).json();
    expect(info.lastRejected).toMatchObject({ host: 'study-pc.tail1a2b.ts.net', reason: 'unknown address' });
    // Tailscale is installed now; Settings asks again.
    name = 'study-pc.tail1a2b.ts.net';
    const again = (await a.inject({ method: 'POST', url: '/api/phone/detect', headers: HOST })).json();
    expect(again).toMatchObject({ tailscaleName: name, url: `https://${name}` });
    expect((await a.inject({ method: 'GET', url: '/api/courses', headers: ts })).statusCode).toBe(200);
    // Another site's origin is still refused, and so is any other .ts.net name.
    expect((await a.inject({ method: 'GET', url: '/api/courses', headers: { ...ts, origin: 'https://evil.example' } })).statusCode).toBe(403);
    expect((await a.inject({ method: 'GET', url: '/api/courses', headers: { host: 'other.tail9.ts.net' } })).statusCode).toBe(403);
    expect(calls).toBeLessThanOrEqual(3);
  });

  it('lists a course\'s files for download', async () => {
    const res = await app().inject({ method: 'GET', url: '/api/courses/intro-bayes/files', headers: HOST });
    const body = res.json();
    expect(body.version).toEqual(expect.any(String));
    expect(body.files.map((f: { name: string }) => f.name)).toContain('m1-reading.txt');
    expect(body.files[0]).toMatchObject({ size: expect.any(Number), modified: expect.any(Number), html: false });
    expect((await app().inject({ method: 'GET', url: '/api/courses/..%2F/files', headers: HOST })).statusCode).toBe(404);
  });
});
