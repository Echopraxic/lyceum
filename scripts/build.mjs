// Build the web app (Vite) and bundle the server (esbuild) so plain Node can run it.
// Usage: node scripts/build.mjs [web|server]   (no argument builds both)
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const which = process.argv[2];

export async function buildServer() {
  await build({
    entryPoints: [join(root, 'packages/server/src/main.ts')],
    outfile: join(root, 'packages/server/dist/main.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: true,
    // Native and heavy dependencies stay in node_modules; core is bundled in.
    external: ['fastify', 'chokidar', 'better-sqlite3', 'mammoth', 'jszip', 'zod'],
    logLevel: 'warning',
  });
}

export function buildWeb() {
  const r = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], {
    cwd: join(root, 'packages/web'),
    stdio: 'inherit',
  });
  if (r.status !== 0) throw new Error('The web build failed.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!which || which === 'server') await buildServer();
  if (!which || which === 'web') buildWeb();
  console.log('Built.');
}
