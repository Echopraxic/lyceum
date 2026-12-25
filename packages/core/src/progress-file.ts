// Export and import of progress as JSON (guide section 4): the fallback for moving
// progress without a connection. The file is every event; importing adds the ones a
// device doesn't have, so importing the same file twice changes nothing.
import { EventEnvelope } from './events';

export const PROGRESS_FORMAT = 'lyceum-progress';
export const PROGRESS_VERSION = 1;

export interface ProgressExport {
  format: typeof PROGRESS_FORMAT;
  version: number;
  exportedAt: string;
  events: EventEnvelope[];
}

export function makeProgressExport(events: readonly EventEnvelope[], exportedAt: string): ProgressExport {
  return { format: PROGRESS_FORMAT, version: PROGRESS_VERSION, exportedAt, events: [...events] };
}

export type ParsedProgress = { ok: true; events: EventEnvelope[]; exportedAt: string } | { ok: false; message: string };

/** Read an export. Any invalid event rejects the whole file, so nothing is half imported. */
export function parseProgressFile(text: string): ParsedProgress {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  const d = data as Partial<ProgressExport> | null;
  if (!d || typeof d !== 'object' || d.format !== PROGRESS_FORMAT || !Array.isArray(d.events)) {
    return { ok: false, message: "This file isn't a Lyceum progress file." };
  }
  if (typeof d.version !== 'number' || d.version > PROGRESS_VERSION) {
    return { ok: false, message: 'This file was made by a newer version of Lyceum. Update this device first.' };
  }
  const seen = new Set<string>();
  const events: EventEnvelope[] = [];
  for (let i = 0; i < d.events.length; i++) {
    const parsed = EventEnvelope.safeParse(d.events[i]);
    if (!parsed.success) return { ok: false, message: `The file is damaged: event ${i + 1} is not valid. Nothing was imported.` };
    if (seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    events.push(parsed.data);
  }
  return { ok: true, events, exportedAt: typeof d.exportedAt === 'string' ? d.exportedAt : '' };
}
