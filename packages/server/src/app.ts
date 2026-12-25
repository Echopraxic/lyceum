import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import mammoth from 'mammoth';
import { extensionOf } from '@lyceum/core';
import { SourceChecker } from './crossref';
import { deviceLabel } from './devices';
import { MAX_FILE_BYTES } from './files';
import { HttpError, planRequest, safeJoin, saveImport, type ImportRequest, type SaveRequest } from './importer';
import type { CourseLibrary } from './library';
import { loadReview, saveReview } from './review';
import { SYNC_BATCH, type EventStore } from './store';
import type { WifiAccess } from './wifi';

export interface AppOptions {
  store: EventStore;
  library: CourseLibrary;
  /** Built web app to serve; omitted in API-only tests. */
  webDir?: string;
  port: number;
  logger?: boolean;
  /** COURSE_PROMPT.md, served by the "Get course prompt" button. */
  coursePromptPath?: string;
  sourceChecker?: SourceChecker;
  /** The clock, for .replaced/ timestamps (tests fix it). */
  now?: () => Date;
  /** Access for paired phones over home Wi-Fi; omitted in tests that don't need it. */
  wifi?: WifiAccess;
}

const MAX_PASTE_CHARS = 5_000_000;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.map': 'application/json',
};

export function buildApp(opts: AppOptions): FastifyInstance {
  const { store, library, port } = opts;
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 20 * 1024 * 1024 });

  const localHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  const allowedOrigins = new Set([...localHosts].map((h) => `http://${h}`));

  // Each new kind of refused request is logged once, not on every repeat.
  let lastRejected: { host: string; origin: string | null } | null = null;
  const reject = (reply: FastifyReply, host: string, origin: string | null, reason: string, message: string) => {
    if (lastRejected?.host !== host || lastRejected.origin !== origin) app.log.warn(`Rejected a request: ${reason} (host ${host || 'none'}, origin ${origin ?? 'none'}).`);
    if (!opts.logger && (lastRejected?.host !== host || lastRejected.origin !== origin)) console.warn(`Lyceum rejected a request: ${reason} (host ${host || 'none'}, origin ${origin ?? 'none'}).`);
    lastRejected = { host, origin };
    return reply.code(403).send({ error: message });
  };

  // Other websites open in the browser must not be able to call the API
  // (DNS rebinding through Host, cross-site requests through Origin).
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').toLowerCase();
    const origin = req.headers.origin ?? null;
    if (!localHosts.has(host)) return reject(reply, host, origin, 'unknown address', 'This address is not allowed.');
    if (origin && !allowedOrigins.has(origin.toLowerCase())) return reject(reply, host, origin, 'request from another site', 'Requests from other sites are not allowed.');
  });

  app.post('/api/sync', async (req, reply) => {
    const body = req.body as { events?: unknown; cursor?: unknown; deviceId?: unknown } | null;
    const events = body?.events;
    const cursor = body?.cursor;
    if (!Array.isArray(events) || typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0) {
      return reply.code(400).send({ error: 'Expected { events: [], cursor: number }.' });
    }
    if (events.length > SYNC_BATCH) return reply.code(400).send({ error: `Send at most ${SYNC_BATCH} events at a time.` });
    const receivedAt = new Date().toISOString();
    const result = store.insert(events, receivedAt);
    if (typeof body?.deviceId === 'string' && /^[\w-]{1,100}$/.test(body.deviceId)) store.touchDevice(body.deviceId, deviceLabel(req.headers['user-agent']), receivedAt);
    const page = store.since(cursor);
    return { events: page.events, cursor: page.cursor, more: page.more, courses: library.list(), rejected: result.rejected };
  });

  app.get('/api/courses', async () => ({ courses: library.list() }));

  app.get('/api/info', async () => ({ coursesDir: resolve(library.dir) }));

  app.get('/api/devices', async () => ({ devices: store.devices() }));

  // Wi-Fi access for the phone app. Only the computer itself may see or change it.
  const wifi = (req: FastifyRequest): WifiAccess => {
    if (!opts.wifi) throw new HttpError(404, 'Wi-Fi access is not available.');
    if (opts.wifi.isFromWifi(req.raw)) throw new HttpError(403, 'Change this on the computer.');
    return opts.wifi;
  };
  app.get('/api/wifi', async (req) => wifi(req).status());
  app.post('/api/wifi', async (req) => {
    const access = wifi(req);
    const enabled = (req.body as { enabled?: unknown } | null)?.enabled;
    if (typeof enabled !== 'boolean') throw new HttpError(400, 'Expected { enabled: true or false }.');
    await access.setEnabled(enabled);
    return access.status();
  });
  app.post('/api/wifi/pair', async (req) => {
    const pairing = wifi(req).startPairing();
    if (!pairing) throw new HttpError(409, 'Turn on Wi-Fi access and connect this computer to your network first.');
    return pairing;
  });
  app.post('/api/wifi/phones/:id/remove', async (req) => {
    const access = wifi(req);
    if (!access.removePhone((req.params as { id: string }).id)) throw new HttpError(404, 'That phone is not in the list.');
    return access.status();
  });

  // The files a course download stores: each course file with its size and change time.
  app.get('/api/courses/:id/files', async (req, reply) => {
    const { id } = req.params as { id: string };
    const entry = library.get(id);
    if (!entry) return reply.code(404).send({ error: 'No course with that ID.' });
    const folder = library.folderOf(id);
    const files = [];
    for (const name of entry.files) {
      try {
        const st = statSync(safeJoin(folder, name));
        if (st.size <= MAX_FILE_BYTES) files.push({ name, size: st.size, modified: Math.round(st.mtimeMs), html: extensionOf(name) === '.docx' });
      } catch {
        // Gone since the course was loaded; the next reload drops it.
      }
    }
    return { id, version: entry.version, files };
  });

  app.get('/api/courses/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const entry = library.get(id);
    if (!entry) return reply.code(404).send({ error: 'No course with that ID.' });
    return { id: entry.id, version: entry.version, course: entry.course };
  });

  app.get('/api/files/:id/:name', async (req, reply) => {
    const { id, name } = req.params as { id: string; name: string };
    const { format } = req.query as { format?: string };
    const entry = library.get(id);
    // Only names the library listed in the course folder are served, so a name
    // can never point outside it.
    if (!entry || !entry.files.includes(name)) return reply.code(404).send({ error: 'File not found.' });
    const folder = resolve(library.folderOf(id));
    const path = resolve(folder, name);
    if (!path.startsWith(folder + sep) || !existsSync(path)) return reply.code(404).send({ error: 'File not found.' });
    const size = statSync(path).size;
    if (size > MAX_FILE_BYTES) return reply.code(413).send({ error: 'This file is over 50 MB.' });
    if (format === 'html') {
      if (extensionOf(name) !== '.docx') return reply.code(400).send({ error: 'Only Word files can be converted.' });
      const { value } = await mammoth.convertToHtml({ path });
      return { html: value };
    }
    reply.header('content-type', CONTENT_TYPES[extensionOf(name)] ?? 'application/octet-stream');
    reply.header('content-length', size);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('content-disposition', 'inline');
    return reply.send(createReadStream(path));
  });

  const checker = opts.sourceChecker ?? new SourceChecker();
  const now = opts.now ?? (() => new Date());

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ error: (err as Error).message });
    app.log.error(err);
    return reply.code(500).send({ error: 'Something went wrong on the server.' });
  });

  const pasteBody = (body: unknown): ImportRequest & Partial<SaveRequest> => {
    const b = (body ?? {}) as Record<string, unknown>;
    if (typeof b.text !== 'string') throw new HttpError(400, 'Expected { text }.');
    if (b.text.length > MAX_PASTE_CHARS) throw new HttpError(413, 'The pasted text is too long.');
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    return { text: b.text, courseId: str(b.courseId), folderName: str(b.folderName), version: str(b.version) ?? '', confirmReplace: b.confirmReplace === true };
  };

  app.post('/api/import/preview', async (req) => {
    const plan = await planRequest(library, pasteBody(req.body));
    const p = plan.preview;
    const targets = new Set(p.files.map((f) => f.target).filter(Boolean));
    const sources = (p.course?.items ?? [])
      .filter((it) => it.fileName && targets.has(it.fileName) && it.reading)
      .flatMap((it) => it.reading!.sources.map((s) => ({ file: it.fileName!, title: s.title, authors: s.authors, year: s.year, link: s.link })));
    const results = await checker.check(sources);
    return {
      files: p.files.map(({ text: _t, ...f }) => f),
      courseTitle: p.courseTitle,
      suggestedId: p.suggestedId,
      courseId: plan.courseId,
      isNew: plan.isNew,
      folderProblem: plan.folderProblem,
      needsCourse: p.needsCourse,
      problems: p.problems,
      version: plan.version,
      itemCount: p.course?.items.length ?? 0,
      sources: sources.map((s, i) => ({ ...s, ...results[i] })),
    };
  });

  app.post('/api/import/save', async (req) => {
    const body = pasteBody(req.body);
    return saveImport(library, { ...body, version: body.version ?? '' }, now());
  });

  app.post('/api/sources/check', async (req) => {
    const list = (req.body as { sources?: unknown } | null)?.sources;
    if (!Array.isArray(list)) throw new HttpError(400, 'Expected { sources: [] }.');
    const sources = list.map((s) => ({ title: String((s as { title?: unknown })?.title ?? ''), link: String((s as { link?: unknown })?.link ?? '') }));
    return { results: await checker.check(sources) };
  });

  app.get('/api/review/:id/:item', async (req) => {
    const { id, item } = req.params as { id: string; item: string };
    return loadReview(library, id, item);
  });

  app.post('/api/review/:id/:item', async (req) => {
    const { id, item } = req.params as { id: string; item: string };
    return saveReview(library, id, item, (req.body as { text?: unknown } | null)?.text, now());
  });

  app.get('/api/course-prompt', async (_req, reply) => {
    if (!opts.coursePromptPath || !existsSync(opts.coursePromptPath)) return reply.code(404).send({ error: 'COURSE_PROMPT.md was not found.' });
    const raw = (await readFile(opts.coursePromptPath, 'utf8')).replace(/\r\n?/g, '\n');
    // Only the part below the first "---" line is meant to be pasted into a chat.
    const at = raw.search(/^---\s*$/m);
    const text = at >= 0 ? raw.slice(at).replace(/^---\s*\n/, '') : raw;
    return { text: text.trim() + '\n' };
  });

  app.all('/api/*', async (_req, reply) => reply.code(404).send({ error: 'Unknown API route.' }));

  const webDir = opts.webDir ? resolve(opts.webDir) : null;
  if (webDir && existsSync(join(webDir, 'index.html'))) {
    app.get('/*', async (req, reply) => {
      const urlPath = decodeURIComponent((req.url.split('?')[0] ?? '/').replace(/^\/+/, ''));
      const candidate = resolve(webDir, urlPath);
      const inside = candidate === webDir || candidate.startsWith(webDir + sep);
      if (inside && urlPath && existsSync(candidate) && statSync(candidate).isFile()) {
        const ext = extname(candidate).toLowerCase();
        reply.header('content-type', CONTENT_TYPES[ext] ?? 'application/octet-stream');
        reply.header('cache-control', urlPath.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
        return reply.send(createReadStream(candidate));
      }
      // Single-page app: every other path is a client-side route.
      reply.header('content-type', CONTENT_TYPES['.html']);
      reply.header('cache-control', 'no-cache');
      return reply.send(await readFile(join(webDir, 'index.html')));
    });
  }

  return app;
}
