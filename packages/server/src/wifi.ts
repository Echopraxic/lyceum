// Access for the phone app over home Wi-Fi. Off until the learner turns it on in Settings.
//
// The main server stays on 127.0.0.1. This is a second listener, HTTPS only, that:
//  - answers nothing but pairing until a request carries a paired phone's key;
//  - then passes /api/ requests on to the same routes the computer uses;
//  - never serves the web app, and never lets a phone change these settings.
// A pairing code works once, for ten minutes. Only a hash of each phone's key is stored.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fingerprint, makeCertificate, type KeyAndCert } from './certificate';
import { TYPED_TRIES, computerProof, deriveKey, makeTypedCode, phoneProof, sameProof } from './typed-code';

export const PAIRING_MS = 10 * 60 * 1000;
const MAX_PAIR_BODY = 2000;

interface StoredPhone {
  id: string;
  name: string;
  keyHash: string;
  pairedAt: string;
}

interface Saved {
  enabled: boolean;
  phones: StoredPhone[];
}

export interface WifiStatus {
  enabled: boolean;
  running: boolean;
  error: string | null;
  port: number;
  addresses: string[];
  phones: Array<{ id: string; name: string; pairedAt: string }>;
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
type Interfaces = ReturnType<typeof networkInterfaces>;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const VIRTUAL = /vethernet|vmware|virtualbox|vbox|wsl|docker|hyper-v|outline|tailscale|\btap|\btun|^utun|^br-|^veth/i;

/** This computer's home-network addresses, leaving out virtual machines and VPNs when there is a real one. */
export function homeAddresses(all: Interfaces = networkInterfaces()): string[] {
  const found = Object.entries(all).flatMap(([name, list]) =>
    (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && PRIVATE.test(a.address)).map((a) => ({ address: a.address, virtual: VIRTUAL.test(name) })),
  );
  const real = found.filter((a) => !a.virtual);
  return (real.length ? real : found).map((a) => a.address).slice(0, 4);
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

export interface WifiOptions {
  /** Where the setting, the paired phones and the certificate are kept (data/). */
  dir: string;
  port: number;
  /** Port of the main server, whose address forwarded requests are given. */
  mainPort: number;
  now?: () => Date;
  addresses?: () => string[];
}

export class WifiAccess {
  private saved: Saved = { enabled: false, phones: [] };
  private server: Server | null = null;
  private error: string | null = null;
  /** One pairing at a time: scanned (hash) or typed. Using either ends both. */
  private code: { hash: string; typed: string; triesLeft: number; expires: number } | null = null;
  private forward: Handler | null = null;
  private readonly fromWifi = new WeakSet<IncomingMessage>();
  private readonly now: () => Date;

  constructor(private readonly opts: WifiOptions) {
    this.now = opts.now ?? (() => new Date());
    const path = this.path('wifi.json');
    if (existsSync(path)) {
      try {
        const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<Saved>;
        this.saved = { enabled: raw.enabled === true, phones: Array.isArray(raw.phones) ? raw.phones : [] };
      } catch {
        // Unreadable: stay off with no phones, rather than guess.
        this.error = 'The saved Wi-Fi settings could not be read, so Wi-Fi access is off. Pair the phone again.';
      }
    }
  }

  private path(name: string) {
    return join(this.opts.dir, name);
  }

  private write(name: string, text: string) {
    mkdirSync(this.opts.dir, { recursive: true });
    writeFileSync(this.path(`${name}.tmp`), text, { mode: 0o600 });
    renameSync(this.path(`${name}.tmp`), this.path(name));
  }

  private save() {
    this.write('wifi.json', JSON.stringify(this.saved, null, 2));
  }

  private keyAndCert(): KeyAndCert {
    const path = this.path('wifi-certificate.json');
    if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as KeyAndCert;
    const made = makeCertificate(this.now());
    this.write('wifi-certificate.json', JSON.stringify(made, null, 2));
    return made;
  }

  /** Give the listener the main server's request handler, and start it if it was left on. */
  async attach(forward: Handler): Promise<void> {
    this.forward = forward;
    if (this.saved.enabled) await this.listen();
  }

  /** True for a request that came from a phone. Such requests may not change these settings. */
  isFromWifi(req: IncomingMessage): boolean {
    return this.fromWifi.has(req);
  }

  async setEnabled(on: boolean): Promise<void> {
    this.saved.enabled = on;
    this.save();
    if (on) await this.listen();
    else await this.close();
  }

  private async listen(): Promise<void> {
    if (this.server) return;
    this.error = null;
    try {
      const server = createServer({ ...this.keyAndCert(), minVersion: 'TLSv1.2' }, (req, res) => void this.handle(req, res));
      // Failed handshakes (a scanner, a phone paired with an older certificate) are not our problem.
      server.on('tlsClientError', () => {});
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(this.opts.port, '0.0.0.0', () => {
          server.off('error', reject);
          resolve();
        });
      });
      server.on('error', (e) => console.error(e));
      this.server = server;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      this.error = code === 'EADDRINUSE' ? `Port ${this.opts.port} is already in use by another program.` : e instanceof Error ? e.message : String(e);
    }
  }

  async close(): Promise<void> {
    this.code = null;
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  status(): WifiStatus {
    return {
      enabled: this.saved.enabled,
      running: !!this.server,
      error: this.error,
      port: this.opts.port,
      addresses: (this.opts.addresses ?? homeAddresses)(),
      phones: this.saved.phones.map(({ id, name, pairedAt }) => ({ id, name, pairedAt })),
    };
  }

  /** A new pairing code. It replaces any earlier one. */
  startPairing(): { link: string; typed: string; expiresAt: string } | null {
    const { addresses } = this.status();
    if (!this.server || !addresses.length) return null;
    const code = randomBytes(24).toString('base64url');
    const expires = this.now().getTime() + PAIRING_MS;
    const typed = makeTypedCode(addresses[0]!, this.opts.port);
    this.code = { hash: sha256(code), typed: typed.secret, triesLeft: TYPED_TRIES, expires };
    const q = new URLSearchParams({ v: '1', h: addresses.join(','), p: String(this.opts.port), f: fingerprint(this.keyAndCert().cert), c: code });
    return { link: `lyceum://pair?${q.toString()}`, typed: typed.text, expiresAt: new Date(expires).toISOString() };
  }

  removePhone(id: string): boolean {
    const kept = this.saved.phones.filter((p) => p.id !== id);
    if (kept.length === this.saved.phones.length) return false;
    this.saved.phones = kept;
    this.save();
    return true;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (req.method === 'POST' && req.url === '/pair') return await this.pair(req, res);
      const key = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
      const hash = key ? sha256(key) : '';
      if (!this.saved.phones.some((p) => same(p.keyHash, hash))) return send(res, 401, { error: 'This phone is not paired with this computer.' });
      if (!req.url?.startsWith('/api/') || !this.forward) return send(res, 404, { error: 'Not found.' });
      // The main server only answers its own address. This request has proved who it is instead.
      req.headers.host = `localhost:${this.opts.mainPort}`;
      delete req.headers.origin;
      delete req.headers.authorization;
      this.fromWifi.add(req);
      this.forward(req, res);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: 'Something went wrong on the server.' });
      else res.destroy();
    }
  }

  private async pair(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let text = '';
    for await (const chunk of req) {
      text += String(chunk);
      if (text.length > MAX_PAIR_BODY) return send(res, 413, { error: 'Too long.' });
    }
    let body = null as { code?: unknown; salt?: unknown; proof?: unknown; name?: unknown } | null;
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      // Handled below as a wrong code.
    }
    const refuse = () => send(res, 403, { error: 'This pairing code is wrong, has expired or was already used. Check it, or make a new one on the computer.' });
    const current = this.code;
    if (!current || this.now().getTime() > current.expires) return refuse();
    const key = randomBytes(32).toString('base64url');
    let proof: string | undefined;
    if (typeof body?.proof === 'string' && typeof body.salt === 'string' && /^[\w-]{22}$/.test(body.salt)) {
      // Counted before the slow part, so tries sent at the same moment all count.
      if (current.triesLeft-- <= 0) return refuse();
      const derived = await deriveKey(current.typed, Buffer.from(body.salt, 'base64url'));
      const print = fingerprint(this.keyAndCert().cert);
      if (this.code !== current || !sameProof(phoneProof(derived, print), body.proof)) return refuse();
      proof = computerProof(derived, print, key);
    } else if (!same(current.hash, sha256(typeof body?.code === 'string' ? body.code : ''))) return refuse();
    this.code = null;
    const name = (typeof body?.name === 'string' ? body.name : '').replace(/[^\p{L}\p{N} .,_()'-]/gu, '').trim().slice(0, 60) || 'Android phone';
    this.saved.phones.push({ id: randomUUID(), name, keyHash: sha256(key), pairedAt: this.now().toISOString() });
    this.save();
    send(res, 200, { key, proof });
  }
}
