// npm start: rebuild what is out of date, then run the server and open the browser.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildServer, buildWeb } from './build.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function newest(dir) {
  let t = 0;
  if (!existsSync(dir)) return t;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0);
const core = newest(join(root, 'packages/core/src'));

const serverOut = join(root, 'packages/server/dist/main.js');
if (mtime(serverOut) < Math.max(core, newest(join(root, 'packages/server/src')))) {
  console.log('Building the server…');
  await buildServer();
}
const webOut = join(root, 'packages/web/dist/index.html');
if (mtime(webOut) < Math.max(core, newest(join(root, 'packages/web')))) {
  console.log('Building the web app…');
  buildWeb();
}

const args = [serverOut, ...(process.argv.includes('--no-open') ? [] : ['--open'])];
const child = spawn(process.execPath, args, { stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
