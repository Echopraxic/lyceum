import { describe, expect, it } from 'vitest';
import { makeEvent } from './events';
import { makeProgressExport, parseProgressFile } from './progress-file';

const e1 = makeEvent('item_completed', { id: 'a', deviceId: 'phone', courseId: 'c', at: '2026-12-09T08:00:00.000Z' }, { itemId: 'r1' });
const e2 = makeEvent('item_reopened', { id: 'b', deviceId: 'desk', courseId: 'c', at: '2026-12-09T09:00:00.000Z' }, { itemId: 'r1' });

describe('progress export and import', () => {
  it('round-trips the events', () => {
    const file = JSON.stringify(makeProgressExport([e1, e2], '2026-12-09T10:00:00.000Z'));
    expect(parseProgressFile(file)).toEqual({ ok: true, events: [e1, e2], exportedAt: '2026-12-09T10:00:00.000Z' });
  });

  it('keeps one copy of a repeated event', () => {
    const r = parseProgressFile(JSON.stringify(makeProgressExport([e1, e1, e2], 'x')));
    expect(r.ok && r.events.map((e) => e.id)).toEqual(['a', 'b']);
  });

  it.each([
    ['not json', /isn't a Lyceum progress file/],
    [JSON.stringify({ hello: 1 }), /isn't a Lyceum progress file/],
    [JSON.stringify({ format: 'lyceum-progress', version: 99, events: [] }), /newer version/],
    [JSON.stringify({ format: 'lyceum-progress', version: 1, events: [{ id: 'x' }] }), /event 1 is not valid/],
  ])('rejects %s', (text, message) => {
    const r = parseProgressFile(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(message);
  });
});
