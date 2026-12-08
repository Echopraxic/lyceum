import Fastify, { type FastifyInstance } from 'fastify';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import mammoth from 'mammoth';
import { extensionOf } from '@lyceum/core';
import { MAX_FILE_BYTES } from './files';
import type { CourseLibrary } from './library';
import { SYNC_BATCH, type EventStore } from './store';

export interface AppOptions {
  store: EventStore;
  library: CourseLibrary;
  /** Built web app to serve; omitted in API-only tests. */
  webDir?: string;
  port: number;
  /** Extra host names allowed in Host/Origin, e.g. the computer's .ts.net name (M6). */
  extraHosts?: string[];
  /** Extra full origins allowed, e.g. the Vite dev server. */
  extraOrigins?: string[];
  logger?: boolean;
}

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

/** "host" or "host:port" -> lowercase host name without port. */
function hostName(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0] ?? '';
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const { store, library, port } = opts;
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 20 * 1024 * 1024 });

  const localHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  const extraHosts = new Set((opts.extraHosts ?? []).map((h) => h.toLowerCase()));
  const allowedOrigins = new Set([
    ...[...localHosts].map((h) => `http://${h}`),
    ...[...extraHosts].map((h) => `https://${h}`),
    ...(opts.extraOrigins ?? []),
  ]);

  // Other websites open in the browser must not be able to call the API
  // (DNS rebinding through Host, cross-site requests through Origin).
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').toLowerCase();
    if (!localHosts.has(host) && !extraHosts.has(hostName(host))) {
      return reply.code(403).send({ error: 'This address is not allowed.' });
    }
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin.toLowerCase())) {
      return reply.code(403).send({ error: 'Requests from other sites are not allowed.' });
    }
  });

  app.post('/api/sync', async (req, reply) => {
    const body = req.body as { events?: unknown; cursor?: unknown } | null;
    const events = body?.events;
    const cursor = body?.cursor;
    if (!Array.isArray(events) || typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0) {
      return reply.code(400).send({ error: 'Expected { events: [], cursor: number }.' });
    }
    if (events.length > SYNC_BATCH) return reply.code(400).send({ error: `Send at most ${SYNC_BATCH} events at a time.` });
    const result = store.insert(events, new Date().toISOString());
    const page = store.since(cursor);
    return { events: page.events, cursor: page.cursor, more: page.more, courses: library.list(), rejected: result.rejected };
  });

  app.get('/api/courses', async () => ({ courses: library.list() }));

  app.get('/api/info', async () => ({ coursesDir: resolve(library.dir) }));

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
