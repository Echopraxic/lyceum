// Starts Vitest with a working directory whose Windows drive letter is uppercase.
// From a lowercase one (c:\..., as VS Code terminals open it) Vitest loads two
// copies of itself and every suite fails with "failed to find the current suite"
// or "Cannot read properties of undefined (reading 'config')".
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const upper = (p) => p.replace(/^([a-z]):/, (_m, d) => `${d.toUpperCase()}:`);
const root = upper(join(dirname(fileURLToPath(import.meta.url)), '..'));
// vitest/package.json is exported; the CLI file sits next to it.
const bin = join(dirname(createRequire(join(root, 'package.json')).resolve('vitest/package.json')), 'vitest.mjs');
const r = spawnSync(process.execPath, [upper(bin), ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
