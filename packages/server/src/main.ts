import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { scheduleBackups } from './backup';
import { SourceChecker } from './crossref';
import { detectTailscaleName } from './tailscale';
import { CourseLibrary } from './library';
import { EventStore } from './store';

// Built to packages/server/dist/main.js; the repo root is three levels up.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', '..');

const port = Number(process.env.LYCEUM_PORT ?? 8420);
const coursesDir = resolve(process.env.LYCEUM_COURSES ?? join(root, 'courses'));
const dataDir = resolve(process.env.LYCEUM_DATA ?? join(root, 'data'));
const webDir = resolve(process.env.LYCEUM_WEB ?? join(root, 'packages', 'web', 'dist'));
const extraHosts = (process.env.LYCEUM_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const extraOrigins = (process.env.LYCEUM_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const shouldOpen = process.argv.includes('--open');

function openBrowser(url: string) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => console.log(`Open ${url} in your browser.`)).unref();
}

async function main() {
  const store = new EventStore(join(dataDir, 'progress.db'));
  const library = new CourseLibrary(coursesDir);
  await library.start(true);
  const stopBackups = scheduleBackups(store, join(dataDir, 'backups'), (m) => console.log(m));
  const detectHost = process.env.LYCEUM_TAILSCALE === 'off' ? undefined : () => detectTailscaleName();
  const sourceChecker = new SourceChecker({ baseUrl: process.env.LYCEUM_CROSSREF || undefined });
  const coursePromptPath = join(root, 'COURSE_PROMPT.md');
  const app = buildApp({ store, library, webDir, port, extraHosts, extraOrigins, coursePromptPath, sourceChecker, detectHost });

  const shutdown = async () => {
    stopBackups();
    await app.close();
    await library.stop();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Listen on the loopback address only; the phone reaches it through Tailscale Serve (M6).
  await app.listen({ host: '127.0.0.1', port });
  const url = `http://localhost:${port}`;
  console.log(`Lyceum is running at ${url}`);
  console.log(`Courses folder: ${coursesDir}`);
  console.log('Press Ctrl+C to stop.');
  if (shouldOpen) openBrowser(url);
}

main().catch((e: unknown) => {
  const err = e as NodeJS.ErrnoException;
  if (err.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Is Lyceum already running? Open http://localhost:${port}.`);
  else console.error(e);
  process.exit(1);
});
