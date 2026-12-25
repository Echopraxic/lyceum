import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { X509Certificate, createHash } from 'node:crypto';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TLSSocket } from 'node:tls';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { fingerprint, makeCertificate } from './certificate';
import { CourseLibrary } from './library';
import { EventStore } from './store';
import { computerProof, deriveKey, phoneProof } from './typed-code';
import { PAIRING_MS, WifiAccess, homeAddresses } from './wifi';

const SAMPLE = resolve(__dirname, '../../../fixtures/sample-course/intro-bayes');
const PORT = 8420;
const LOCAL = { host: `localhost:${PORT}` };

let dir: string;
let store: EventStore;
let library: CourseLibrary;
let wifi: WifiAccess;
let app: FastifyInstance;
let wifiPort: number;
let clock: Date;

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as { port: number };
  await new Promise((r) => s.close(r));
  return port;
}

const makeWifi = () => new WifiAccess({ dir: join(dir, 'data'), port: wifiPort, mainPort: PORT, now: () => clock, addresses: () => ['127.0.0.1'] });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lyceum-wifi-'));
  mkdirSync(join(dir, 'courses'));
  cpSync(SAMPLE, join(dir, 'courses', 'intro-bayes'), { recursive: true });
  store = new EventStore(':memory:');
  library = new CourseLibrary(join(dir, 'courses'), 50);
  await library.start(false);
  clock = new Date('2026-12-24T12:00:00Z');
  wifiPort = await freePort();
  wifi = makeWifi();
  app = buildApp({ store, library, port: PORT, wifi });
  await app.ready();
  await wifi.attach((req, res) => app.routing(req, res));
});

afterEach(async () => {
  await wifi.close();
  await app.close();
  await library.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Answer {
  status: number;
  json: Record<string, unknown>;
  fingerprint: string;
}

function call(method: string, path: string, opts: { key?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Answer> {
  return new Promise((done, fail) => {
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    let print = '';
    const req = request(
      {
        host: '127.0.0.1',
        port: wifiPort,
        method,
        path,
        rejectUnauthorized: false,
        agent: false,
        headers: { ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}), ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}), ...opts.headers },
      },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => done({ status: res.statusCode!, json: text.startsWith('{') ? JSON.parse(text) : { text }, fingerprint: print }));
      },
    );
    req.on('socket', (s) => s.on('secureConnect', () => (print = createHash('sha256').update((s as TLSSocket).getPeerCertificate().raw).digest('base64url'))));
    req.on('error', fail);
    req.end(body);
  });
}

const local = (method: 'GET' | 'POST', url: string, payload?: object) => app.inject({ method, url, headers: LOCAL, payload });
async function turnOn() {
  expect((await local('POST', '/api/wifi', { enabled: true })).json()).toMatchObject({ enabled: true, running: true, error: null });
}
async function pairLink() {
  const res = await local('POST', '/api/wifi/pair', {});
  expect(res.statusCode).toBe(200);
  return new URL((res.json() as { link: string }).link).searchParams;
}
async function pairPhone(name = 'Pixel 9'): Promise<string> {
  const res = await call('POST', '/pair', { body: { code: (await pairLink()).get('c'), name } });
  expect(res.status).toBe(200);
  return res.json.key as string;
}

describe('certificate', () => {
  it('is valid, signed by its own key, and different each time', () => {
    const now = new Date('2026-12-24T12:00:00Z');
    const a = makeCertificate(now);
    const cert = new X509Certificate(a.cert);
    expect(cert.subject).toBe('CN=Lyceum');
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(new Date(cert.validFrom) < now && new Date(cert.validTo).getUTCFullYear()).toBe(2056);
    expect(fingerprint(makeCertificate(now).cert)).not.toBe(fingerprint(a.cert));
  });
});

describe('Wi-Fi access', () => {
  it('is off until turned on, and nothing listens', async () => {
    expect((await local('GET', '/api/wifi')).json()).toMatchObject({ enabled: false, running: false, phones: [] });
    await expect(call('GET', '/api/courses')).rejects.toThrow(/ECONNREFUSED/);
    expect((await local('POST', '/api/wifi/pair', {})).statusCode).toBe(409);
  });

  it('answers only a paired phone, over the certificate in the pairing code', async () => {
    await turnOn();
    const refused = await call('GET', '/api/courses');
    expect(refused.status).toBe(401);
    expect((await call('GET', '/api/courses', { key: 'x'.repeat(43) })).status).toBe(401);
    const link = await pairLink();
    expect(link.get('f')).toBe(refused.fingerprint);
    expect(link.get('h')).toBe('127.0.0.1');
    const { json } = await call('POST', '/pair', { body: { code: link.get('c'), name: 'Pixel 9' } });
    const ok = await call('GET', '/api/courses', { key: json.key as string });
    expect(ok.status).toBe(200);
    expect(ok.json.courses).toHaveLength(1);
  });

  it('syncs a phone through the same routes as the computer', async () => {
    await turnOn();
    const key = await pairPhone();
    const event = { id: 'e1', deviceId: 'phone-1', courseId: 'intro-bayes', at: '2026-12-24T12:00:00.000Z', type: 'item_completed', payload: { itemId: 'm1-reading' } };
    const res = await call('POST', '/api/sync', { key, body: { events: [event], cursor: 0, deviceId: 'phone-1' } });
    expect(res.status).toBe(200);
    expect(store.count()).toBe(1);
    expect((await call('GET', '/api/files/intro-bayes/m1-reading.txt', { key })).json.text).toContain('HEADING');
  });

  it('uses a pairing code once, and not after ten minutes', async () => {
    await turnOn();
    const code = (await pairLink()).get('c');
    expect((await call('POST', '/pair', { body: { code: 'wrong' } })).status).toBe(403);
    expect((await call('POST', '/pair', { body: { code } })).status).toBe(200);
    expect((await call('POST', '/pair', { body: { code } })).status).toBe(403);
    const late = (await pairLink()).get('c');
    clock = new Date(clock.getTime() + PAIRING_MS + 1);
    expect((await call('POST', '/pair', { body: { code: late } })).status).toBe(403);
    expect((await call('POST', '/pair', { body: { code: 'x'.repeat(5000) } })).status).toBe(413);
  });

  describe('a typed code', () => {
    const SALT = Buffer.alloc(16, 7);
    const typed = async () => ((await local('POST', '/api/wifi/pair', {})).json() as { typed: string }).typed.replace('-', '').slice(0, 8);
    const prove = async (secret: string, print: string) => {
      const derived = await deriveKey(secret, SALT);
      return { derived, body: { salt: SALT.toString('base64url'), proof: phoneProof(derived, print), name: 'Typed' } };
    };

    it('pairs once, and the computer proves it knows the code too', async () => {
      await turnOn();
      const print = (await call('GET', '/pair')).fingerprint;
      const { derived, body } = await prove(await typed(), print);
      const { status, json } = await call('POST', '/pair', { body });
      expect(status).toBe(200);
      expect(json.proof).toBe(computerProof(derived, print, json.key as string));
      expect((await call('GET', '/api/courses', { key: json.key as string })).status).toBe(200);
      expect((await call('POST', '/pair', { body })).status).toBe(403);
    });

    it('is refused when the phone saw another certificate, and when it is late', async () => {
      await turnOn();
      const secret = await typed();
      expect((await call('POST', '/pair', { body: (await prove(secret, 'x'.repeat(43))).body })).status).toBe(403);
      const print = (await call('GET', '/pair')).fingerprint;
      clock = new Date(clock.getTime() + PAIRING_MS + 1);
      expect((await call('POST', '/pair', { body: (await prove(secret, print)).body })).status).toBe(403);
    });

    it('stops working after five wrong tries, even sent together; scanning still works', async () => {
      await turnOn();
      const print = (await call('GET', '/pair')).fingerprint;
      const link = await local('POST', '/api/wifi/pair', {}).then((r) => r.json() as { link: string; typed: string });
      const right = await prove(link.typed.replace('-', '').slice(0, 8), print);
      const wrong = await Promise.all(Array.from({ length: 6 }, () => call('POST', '/pair', { body: { ...right.body, proof: 'A'.repeat(43) } })));
      expect(wrong.map((r) => r.status)).toEqual(Array(6).fill(403));
      expect((await call('POST', '/pair', { body: right.body })).status).toBe(403);
      expect((await call('POST', '/pair', { body: { code: new URL(link.link).searchParams.get('c') } })).status).toBe(200);
    });
  });

  it('never lets a phone see or change Wi-Fi settings, however the path is written', async () => {
    await turnOn();
    const key = await pairPhone();
    for (const path of ['/api/wifi', '/api/%77ifi']) expect((await call('GET', path, { key })).status, path).toBe(403);
    expect((await call('POST', '/api/wifi/pair', { key, body: {} })).status).toBe(403);
    expect((await call('POST', '/api/wifi', { key, body: { enabled: false } })).status).toBe(403);
    expect(wifi.status().running).toBe(true);
  });

  it('does not serve the web app over Wi-Fi', async () => {
    await turnOn();
    const key = await pairPhone();
    expect((await call('GET', '/', { key })).status).toBe(404);
  });

  it('stops answering a phone once it is removed', async () => {
    await turnOn();
    const key = await pairPhone('My <b>phone</b>');
    const { phones } = wifi.status();
    expect(phones).toEqual([{ id: expect.any(String), name: 'My bphoneb', pairedAt: clock.toISOString() }]);
    await local('POST', `/api/wifi/phones/${phones[0]!.id}/remove`, {});
    expect((await call('GET', '/api/courses', { key })).status).toBe(401);
  });

  it('keeps pairings and the certificate over a restart, and stores no usable key', async () => {
    await turnOn();
    const key = await pairPhone();
    const before = (await call('GET', '/api/courses', { key })).fingerprint;
    expect(readFileSync(join(dir, 'data', 'wifi.json'), 'utf8')).not.toContain(key);
    await wifi.close();
    wifi = makeWifi();
    await wifi.attach((req, res) => app.routing(req, res));
    const after = await call('GET', '/api/courses', { key });
    expect(after).toMatchObject({ status: 200, fingerprint: before });
  });

  it('says so when its port is taken, and stays off when its settings are damaged', async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(wifiPort, '0.0.0.0', r));
    await wifi.setEnabled(true);
    expect(wifi.status()).toMatchObject({ running: false, error: expect.stringContaining('already in use') });
    await new Promise((r) => blocker.close(r));
    writeFileSync(join(dir, 'data', 'wifi.json'), '{broken');
    expect(makeWifi().status()).toMatchObject({ enabled: false, error: expect.any(String) });
  });
});

describe('homeAddresses', () => {
  const v4 = (address: string, internal = false) => [{ address, family: 'IPv4' as const, internal, netmask: '255.255.255.0', mac: '', cidr: null }];
  it('prefers the real network over virtual machines and VPNs', () => {
    expect(homeAddresses({ Loopback: v4('127.0.0.1', true), 'vEthernet (WSL)': v4('172.20.0.1'), 'VMware Network Adapter VMnet8': v4('192.168.80.1'), 'outline-tap0': v4('10.0.85.5'), 'Wi-Fi': v4('192.168.1.20') })).toEqual(['192.168.1.20']);
    expect(homeAddresses({ 'Wi-Fi': v4('8.8.8.8') })).toEqual([]);
    expect(homeAddresses({ 'vEthernet (WSL)': v4('172.20.0.1') })).toEqual(['172.20.0.1']);
  });
});
