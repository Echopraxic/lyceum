// Paste import and review saving: the only code that writes into courses/.
// Original files are never changed or deleted: a replaced file moves to
// <course>/.replaced/ with a timestamp, and reviewed tests go to <name>.reviewed.txt.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { checkFileName, planImport, type CourseFile, type ImportPreview } from '@lyceum/core';
import { readCourseFiles } from './files';
import type { CourseLibrary } from './library';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** A path inside `folder` for a plain file name; throws on anything that could leave it. */
export function safeJoin(folder: string, name: string): string {
  const bad = checkFileName(name);
  if (bad) throw new HttpError(400, `Unsafe name "${name}": ${bad}`);
  const base = resolve(folder);
  const path = resolve(base, name);
  if (!path.startsWith(base + sep) || path.slice(base.length + 1).includes(sep)) throw new HttpError(400, `Unsafe name "${name}".`);
  return path;
}

/** The folder of course `id` inside the courses folder. */
export function courseFolder(library: CourseLibrary, id: string): string {
  return safeJoin(library.dir, id);
}

function listingVersion(files: readonly CourseFile[]): string {
  return createHash('sha1')
    .update(files.map((f) => `${f.name}:${f.modified ?? ''}`).join('\n'))
    .digest('hex')
    .slice(0, 16);
}

export interface ImportRequest {
  text: string;
  courseId?: string;
  folderName?: string;
}

export interface PlannedImport {
  preview: ImportPreview;
  /** The course the files go into, or null when it still has to be chosen. */
  courseId: string | null;
  folder: string | null;
  isNew: boolean;
  /** A problem with the folder name for a new course. */
  folderProblem: string | null;
  version: string;
}

export async function planRequest(library: CourseLibrary, req: ImportRequest): Promise<PlannedImport> {
  if (typeof req.text !== 'string') throw new HttpError(400, 'Expected { text }.');
  if (req.courseId) {
    if (!library.get(req.courseId)) throw new HttpError(404, 'No course with that ID.');
    const folder = courseFolder(library, req.courseId);
    const files = await readCourseFiles(folder);
    return { preview: planImport(req.text, { id: req.courseId, files }), courseId: req.courseId, folder, isNew: false, folderProblem: null, version: listingVersion(files) };
  }
  const preview = planImport(req.text, null);
  if (!preview.courseTitle && !preview.files.some((f) => f.kind === 'plan')) {
    return { preview, courseId: null, folder: null, isNew: false, folderProblem: null, version: 'new' };
  }
  const name = (req.folderName ?? preview.suggestedId ?? '').trim();
  const bad = checkFileName(name);
  let folderProblem: string | null = bad ? `The folder name can't be used: ${bad}` : null;
  const folder = bad ? null : join(library.dir, name);
  if (folder && existsSync(folder)) folderProblem = `A folder called "${name}" already exists. Choose another name, or paste into that course from its page.`;
  // Re-plan with the real ID so the preview's course has it.
  const named = folder ? planImport(req.text, { id: name, files: [] }) : preview;
  return { preview: { ...named, needsCourse: false, courseTitle: preview.courseTitle, suggestedId: preview.suggestedId }, courseId: folder ? name : null, folder, isNew: true, folderProblem, version: 'new' };
}

/** "2026-12-08T10-15-30-123Z": sortable and safe in file names. */
export function stamp(now: Date): string {
  return now.toISOString().replace(/[:.]/g, '-');
}

/** Move a file into <folder>/.replaced/ with a timestamp. */
export async function retire(folder: string, name: string, now: Date): Promise<string> {
  const from = safeJoin(folder, name);
  const dir = join(folder, '.replaced');
  await mkdir(dir, { recursive: true });
  const to = join(dir, `${stamp(now)}-${name}`);
  await rename(from, to);
  return to;
}

/**
 * Write a file by renaming a finished temporary file into place, so a reader
 * never sees half of it. `replacing` lists files to move to .replaced/ first;
 * that happens only once the new text is safely on disk, and is undone if the
 * final rename fails.
 */
export async function writeAtomic(folder: string, name: string, text: string, replacing: readonly string[] = [], now = new Date(0)): Promise<void> {
  const target = safeJoin(folder, name);
  const tmp = join(folder, `.lyceum-${randomBytes(6).toString('hex')}.tmp`);
  const moved: { from: string; to: string }[] = [];
  try {
    await writeFile(tmp, text, { encoding: 'utf8', flag: 'wx' });
    for (const old of replacing) moved.push({ from: safeJoin(folder, old), to: await retire(folder, old, now) });
    await rename(tmp, target);
  } catch (e) {
    for (const m of moved) await rename(m.to, m.from).catch(() => {});
    await rm(tmp, { force: true });
    throw e;
  }
}

export interface SaveRequest extends ImportRequest {
  version: string;
  confirmReplace?: boolean;
}

export async function saveImport(library: CourseLibrary, req: SaveRequest, now: Date): Promise<{ courseId: string; saved: string[]; replaced: string[] }> {
  const plan = await planRequest(library, req);
  if (!plan.courseId || !plan.folder) {
    if (plan.folderProblem) throw new HttpError(400, plan.folderProblem);
    throw new HttpError(400, 'Choose the course these files belong to.');
  }
  if (plan.folderProblem) throw new HttpError(409, plan.folderProblem);
  if (plan.version !== req.version) throw new HttpError(409, 'The course folder changed since the preview. Check the preview again.');
  const writes = plan.preview.files.filter((f) => f.action === 'create' || f.action === 'replace');
  if (!writes.length) throw new HttpError(400, 'There is nothing to save.');
  if (writes.some((f) => f.action === 'replace') && !req.confirmReplace) throw new HttpError(409, 'Confirm that the existing files may be replaced.');
  if (plan.isNew) await mkdir(plan.folder, { recursive: false });
  const saved: string[] = [];
  const replaced: string[] = [];
  for (const f of writes) {
    await writeAtomic(plan.folder, f.target!, f.text, f.replaces, now);
    replaced.push(...f.replaces);
    saved.push(f.target!);
  }
  await library.reload(plan.courseId);
  return { courseId: plan.courseId, saved, replaced };
}
