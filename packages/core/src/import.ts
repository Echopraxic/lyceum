// Plans a paste import (guide section 7): which FILE START blocks become which
// files, what they replace, and what problems the course would have afterwards.
// Pure: the server supplies the folder's files and does the writing.

import { baseNameOf, buildCourse, extensionOf, PLAN_NAME, resolveFile, REVIEWED_SUFFIX, type Course, type CourseFile } from './course';
import type { Issue } from './types';
import { findWrappedFiles } from './wrapper';

const MAX_NAME = 120;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** Why a file or folder name is unsafe, or null if it is fine. Names come from chat text: treat them as hostile. */
export function checkFileName(name: string): string | null {
  if (name === '') return 'the name is empty.';
  if (name === '.' || name === '..' || /[\\/]/.test(name)) return 'the name contains a path (a slash or "..").';
  if (name.startsWith('.')) return 'the name starts with a dot, so the app would ignore the file.';
  if (name.startsWith('~$')) return 'the name starts with ~$, which marks a Word lock file.';
  // eslint-disable-next-line no-control-regex
  if (/[<>:"|?*\u0000-\u001f\u007f]/.test(name)) return 'the name contains a character Windows does not allow in file names (< > : " | ? * or a control character).';
  if (/[. ]$/.test(name)) return 'the name ends with a dot or a space, which Windows does not allow.';
  if (RESERVED.test(name.split('.')[0]!)) return `"${name}" is a reserved name on Windows.`;
  if (name.length > MAX_NAME) return `the name is longer than ${MAX_NAME} characters.`;
  return null;
}

/** A folder name for a new course, made from its title. */
export function suggestFolderName(title: string): string {
  let s = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  if (!s) s = 'course';
  if (checkFileName(s)) s = `${s}-course`;
  return s;
}

/** Drop code-fence lines (```) at the very start and end of a block, which chats sometimes put inside the wrapper. */
export function stripFences(text: string): string {
  const lines = text.split('\n');
  while (lines.length && lines[0]!.trim() === '') lines.shift();
  while (lines.length && lines[lines.length - 1]!.trim() === '') lines.pop();
  if (lines.length && /^\s*```/.test(lines[0]!)) lines.shift();
  if (lines.length && /^\s*```\s*$/.test(lines[lines.length - 1]!)) lines.pop();
  return lines.join('\n');
}

export type ImportAction = 'create' | 'replace' | 'unchanged' | 'skip';
export type ImportKind = 'plan' | 'reading' | 'assessment' | 'unlisted';

export interface ImportFilePlan {
  /** The name on the FILE START line. */
  name: string;
  /** File to write, or null when the block is skipped. */
  target: string | null;
  action: ImportAction;
  /** Existing files that move to .replaced/ before the target is written. */
  replaces: string[];
  kind: ImportKind;
  /** False when the block has no FILE END. */
  complete: boolean;
  /** Why the block is skipped. */
  reason?: string;
  notes: string[];
  /** Problems the course would show for this file after the import. */
  issues: Issue[];
  /** The text to write (wrapper removed, ending in a newline). */
  text: string;
}

export interface ImportPreview {
  files: ImportFilePlan[];
  /** COURSE title from a pasted course-plan, if any. */
  courseTitle: string | null;
  /** A folder name for a new course (only with a pasted plan). */
  suggestedId: string | null;
  /** True when there is no plan in the paste and no course was named: ask which course. */
  needsCourse: boolean;
  /** Messages about the paste as a whole. */
  problems: string[];
  /** The course as it would be after the import, or null when no course is known. */
  course: Course | null;
}

const ASSESSMENT = new Set(['homework', 'project', 'test', 'final']);

function sameText(a: string | null | undefined, b: string): boolean {
  return a != null && a.replace(/\r\n?/g, '\n').replace(/\s+$/, '') === b.replace(/\s+$/, '');
}

/**
 * Plan a paste. `folder` is the course being added to (its current files, with
 * text), or null for a new course or when the course is not yet chosen.
 */
export function planImport(raw: string, folder: { id: string; files: readonly CourseFile[] } | null): ImportPreview {
  const blocks = findWrappedFiles(raw);
  const existing = folder?.files ?? [];
  const problems: string[] = [];
  if (blocks.length === 0) {
    problems.push('There is no FILE START line in the pasted text, so no files were found. Paste the chat reply with its FILE START and FILE END lines.');
  }

  // First pass: names, safety, completeness, duplicates.
  const plans: ImportFilePlan[] = blocks.map((b) => ({
    name: b.name,
    target: null,
    action: 'skip' as ImportAction,
    replaces: [],
    kind: 'unlisted' as ImportKind,
    complete: b.complete,
    notes: [],
    issues: [],
    text: stripFences(b.text) + '\n',
  }));
  const bases: (string | null)[] = plans.map((p) => {
    const ext = extensionOf(p.name);
    if (ext === '.docx' || ext === '.pdf') {
      p.reason = `a ${ext === '.pdf' ? 'PDF' : 'Word file'} can't be pasted. Paste its text as a .txt file instead.`;
      return null;
    }
    const base = ext === '.txt' || ext === '.md' || ext === REVIEWED_SUFFIX ? baseNameOf(p.name) : p.name;
    const bad = checkFileName(base);
    if (bad) {
      p.reason = `the name is not safe: ${bad}`;
      return null;
    }
    if (!p.complete) {
      p.reason = 'it was cut off: there is no FILE END line. Ask the chat to continue from this file, then paste it again.';
      return null;
    }
    // Match an existing file's spelling, so "M1-Test" replaces m1-test.txt.
    const known = existing.find((f) => baseNameOf(f.name).toLowerCase() === base.toLowerCase());
    return known ? baseNameOf(known.name) : base;
  });
  bases.forEach((b, i) => {
    if (b === null) return;
    const later = bases.findIndex((o, j) => j > i && o !== null && o.toLowerCase() === b.toLowerCase());
    if (later >= 0) {
      plans[i]!.reason = `"${b}" appears again later in the paste; the later copy is used.`;
      bases[i] = null;
    }
  });
  for (const p of plans) if (!p.complete) problems.push(`${p.name} was cut off (no FILE END) and will not be saved. The files before it are complete.`);

  // Second pass: a probe course where each pasted file is a plain .txt, to learn its kind and problems.
  const live = plans.map((p, i) => ({ p, base: bases[i]! })).filter((x) => x.base !== null);
  const isPasted = (name: string) => live.some((x) => baseNameOf(name).toLowerCase() === x.base.toLowerCase());
  const probeFiles: CourseFile[] = [...existing.filter((f) => !isPasted(f.name)), ...live.map((x) => ({ name: `${x.base}.txt`, text: x.p.text }))];
  const id = folder?.id ?? 'new-course';
  const probe = buildCourse(id, probeFiles);
  const pastedPlan = live.find((x) => x.base.toLowerCase() === PLAN_NAME);
  const courseTitle = pastedPlan ? probe.plan.title || null : null;

  for (const { p, base } of live) {
    if (base.toLowerCase() === PLAN_NAME) {
      p.kind = 'plan';
      continue;
    }
    const item = probe.items.find((it) => it.fileName === `${base}.txt`);
    if (!item) {
      p.kind = 'unlisted';
      if (folder || pastedPlan) p.notes.push(`the plan doesn't list a file called ${base}, so the course won't show it.`);
    } else {
      p.kind = item.type && ASSESSMENT.has(item.type) ? 'assessment' : 'reading';
    }
  }

  // Third pass: targets and replacements.
  for (const { p, base } of live) {
    const others = existing.filter((f) => baseNameOf(f.name).toLowerCase() === base.toLowerCase());
    const has = (ext: string) => others.find((f) => extensionOf(f.name) === ext);
    const txt = has('.txt');
    const reviewed = has(REVIEWED_SUFFIX);
    // Which file would the course use if the paste were saved as .txt (reviewed copies aside)?
    const winner = resolveFile(base, [...others.filter((f) => f.name !== txt?.name && f.name !== reviewed?.name).map((f) => f.name), `${base}.txt`]);
    const target = (name: string, replacing: (CourseFile | undefined)[]) => {
      const old = replacing.filter((f): f is CourseFile => !!f);
      const same = old.find((f) => f.name === name);
      if (same && old.length === 1 && sameText(same.text, p.text)) {
        p.target = name;
        p.action = 'unchanged';
        return;
      }
      p.target = name;
      p.replaces = old.map((f) => f.name);
      p.action = old.length ? 'replace' : 'create';
    };
    if (winner === `${base}.txt`) {
      target(`${base}.txt`, [txt, reviewed]);
      if (p.action === 'unchanged' && reviewed) {
        // Same text as the .txt, but a reviewed copy hides it: leave both alone.
        p.notes.push(`${reviewed.name} is used instead of this file.`);
      }
      continue;
    }
    const hiding = winner!;
    const probeItem = probe.items.find((it) => it.fileName === `${base}.txt`);
    const hasErrors = probeItem ? probeItem.issues.some((i) => i.severity === 'error') : true;
    if (p.kind === 'assessment' && !hasErrors) {
      target(`${base}${REVIEWED_SUFFIX}`, [reviewed]);
      if (p.action !== 'unchanged') p.notes.push(`saved as ${base}${REVIEWED_SUFFIX} because ${hiding} would hide a .txt file. ${hiding} is not changed.`);
    } else if (p.kind === 'assessment') {
      p.reason = `${hiding} would hide it, and a test can only be saved next to it (as ${base}${REVIEWED_SUFFIX}) when it has no errors.`;
    } else {
      p.reason = `${hiding} would be used instead. Rename or remove ${hiding} to use the pasted version.`;
    }
  }

  // The course after the import, and each file's problems in it.
  let course: Course | null = null;
  if (folder || pastedPlan) {
    const writes = live.filter((x) => x.p.action !== 'skip' && x.p.action !== 'unchanged');
    const gone = new Set(writes.flatMap((x) => x.p.replaces.map((n) => n.toLowerCase())));
    const files: CourseFile[] = [
      ...existing.filter((f) => !gone.has(f.name.toLowerCase())),
      ...writes.map((x) => ({ name: x.p.target!, text: x.p.text })),
    ];
    course = buildCourse(id, files);
    for (const { p } of live) {
      if (p.action === 'skip') continue;
      if (p.kind === 'plan') p.issues = course.planIssues;
      else p.issues = course.items.filter((it) => it.fileName === p.target).flatMap((it) => it.issues);
    }
  }

  return {
    files: plans,
    courseTitle,
    suggestedId: courseTitle ? suggestFolderName(courseTitle) : null,
    needsCourse: !folder && !pastedPlan && blocks.length > 0,
    problems,
    course,
  };
}
