import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { scheduleBackups } from './backup';
import { SourceChecker } from './crossref';
import { CourseLibrary } from './library';
import { EventStore } from './store';
import { WifiAccess } from './wifi';

// Built to packages/server/dist/main.js; the repo root is three levels up.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', '..');

const port = Number(process.env.LYCEUM_PORT ?? 8420);
const coursesDir = resolve(process.env.LYCEUM_COURSES ?? join(root, 'courses'));
const dataDir = resolve(process.env.LYCEUM_DATA ?? join(root, 'data'));
const webDir = resolve(process.env.LYCEUM_WEB ?? join(root, 'packages', 'web', 'dist'));
const wifiPort = Number(process.env.LYCEUM_WIFI_PORT ?? port + 1);
const shouldOpen = process.argv.includes('--open');

function openBrowser(url: string) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => console.log(`Open ${url} in your browser.`)).unref();
}

async function main() {
  const store = new EventStore(join(dataDir, 'progress.db'));
  // A fresh copy of the project has no courses folder yet.
  mkdirSync(coursesDir, { recursive: true });
  const library = new CourseLibrary(coursesDir);
  await library.start(true);
  const stopBackups = scheduleBackups(store, join(dataDir, 'backups'), (m) => console.log(m));
  const wifi = new WifiAccess({ dir: dataDir, port: wifiPort, mainPort: port });
  const sourceChecker = new SourceChecker({ baseUrl: process.env.LYCEUM_CROSSREF || undefined });
  const coursePromptPath = join(root, 'COURSE_PROMPT.md');
  const app = buildApp({ store, library, webDir, port, coursePromptPath, sourceChecker, wifi });

  const shutdown = async () => {
    stopBackups();
    await wifi.close();
    await app.close();
    await library.stop();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // The app itself listens on the loopback address only. Paired phones use the separate
  // Wi-Fi listener (wifi.ts), which is off until it is turned on in Settings.
  await app.listen({ host: '127.0.0.1', port });
  await wifi.attach((req, res) => app.routing(req, res));
  const url = `http://localhost:${port}`;
  console.log(`Lyceum is running at ${url}`);
  console.log(`Courses folder: ${coursesDir}`);
  const w = wifi.status();
  if (w.running) console.log(`Wi-Fi access for paired phones is on (port ${w.port}).`);
  else if (w.error) console.error(`Wi-Fi access is not running: ${w.error}`);
  console.log('Press Ctrl+C to stop.');
  if (shouldOpen) openBrowser(url);
}

main().catch((e: unknown) => {
  const err = e as NodeJS.ErrnoException;
  if (err.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Is Lyceum already running? Open http://localhost:${port}.`);
  else console.error(e);
  process.exit(1);
});
