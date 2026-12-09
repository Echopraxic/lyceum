import { describe, expect, it } from 'vitest';
import { fileKey, formatBytes, planUpdate, urlsFor, type RemoteFile } from './downloads';

const f = (name: string, size: number, modified = 1, html = false): RemoteFile => ({ name, size, modified, html });

describe('downloads', () => {
  it('fetches only new and changed files, and drops removed ones', () => {
    const stored = { 'a.pdf': { key: fileKey(f('a.pdf', 10)), size: 10 }, 'b.txt': { key: '5:1', size: 5 }, 'gone.txt': { key: '1:1', size: 1 } };
    const plan = planUpdate(stored, [f('a.pdf', 10), f('b.txt', 6), f('new.docx', 3, 1, true)]);
    expect(plan.fetch.map((x) => x.name)).toEqual(['b.txt', 'new.docx']);
    expect(plan.remove).toEqual(['gone.txt']);
  });

  it('stores Word files twice: the file and its formatted HTML', () => {
    expect(urlsFor('my course', f('w 1.docx', 1, 1, true))).toEqual(['/api/files/my%20course/w%201.docx', '/api/files/my%20course/w%201.docx?format=html']);
  });

  it('formats sizes', () => {
    expect([formatBytes(500), formatBytes(2048), formatBytes(3.25 * 1024 * 1024), formatBytes(40 * 1024 * 1024)]).toEqual(['500 B', '2 KB', '3.3 MB', '40 MB']);
  });
});
