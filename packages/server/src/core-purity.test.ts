// Guards CLAUDE.md rule 1: packages/core has no file, network, DOM or clock access.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CORE = resolve(__dirname, '../../core/src');
const FORBIDDEN: Array<[RegExp, string]> = [
  [/from\s+['"]node:/, 'Node built-in import'],
  [/from\s+['"](fs|path|os|http|https|child_process|crypto)['"]/, 'Node built-in import'],
  [/\bDate\.now\s*\(/, 'clock access (Date.now)'],
  [/new\s+Date\s*\(\s*\)/, 'clock access (new Date())'],
  [/\bperformance\.now\s*\(/, 'clock access (performance.now)'],
  [/\bMath\.random\s*\(/, 'randomness (pass IDs in instead)'],
  [/\b(fetch|XMLHttpRequest|WebSocket)\s*\(/, 'network access'],
  [/\b(document|window|localStorage|indexedDB|navigator)\./, 'DOM or browser storage access'],
];

describe('core purity', () => {
  const files = readdirSync(CORE).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

  it('has source files to check', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  for (const f of files) {
    it(`${f} uses no file, network, DOM or clock access`, () => {
      const src = readFileSync(join(CORE, f), 'utf8');
      const hits = FORBIDDEN.filter(([re]) => re.test(src)).map(([, why]) => why);
      expect(hits).toEqual([]);
    });
  }
});
