// The review screen's server side: the original file as lines (with Word's list
// levels, bold and highlight), and saving the cards as <name>.reviewed.txt.
import { readFile, stat } from 'node:fs/promises';
import { baseNameOf, extensionOf, linesFromText, parseAssessment, REVIEWED_SUFFIX, type CourseItem, type SourceLine } from '@lyceum/core';
import { docxReviewLines, MAX_FILE_BYTES } from './files';
import { courseFolder, HttpError, safeJoin, writeAtomic } from './importer';
import type { CourseLibrary } from './library';

const ASSESSMENT = new Set(['homework', 'project', 'test', 'final']);
export const MAX_REVIEW_BYTES = 2 * 1024 * 1024;

export interface ReviewData {
  item: { id: string; title: string; type: string };
  original: { name: string; format: 'docx' | 'text' | 'pdf'; html?: string; text?: string } | null;
  lines: SourceLine[];
  hasEquations: boolean;
  reviewed: { name: string; text: string } | null;
  originalNewer: boolean;
  issues: CourseItem['issues'];
}

function findItem(library: CourseLibrary, courseId: string, itemId: string) {
  const entry = library.get(courseId);
  if (!entry) throw new HttpError(404, 'No course with that ID.');
  const item = entry.course.items.find((i) => i.id === itemId);
  if (!item) throw new HttpError(404, 'No item with that ID.');
  if (!item.type || !ASSESSMENT.has(item.type)) throw new HttpError(400, 'Only tests, homework and finals can be reviewed.');
  return { entry, item };
}

/** The original file behind an item: the one a reviewed copy was made from, or the item's own file. */
function originalOf(item: CourseItem): string | null {
  if (item.originalFile) return item.originalFile;
  if (item.fileName && extensionOf(item.fileName) !== REVIEWED_SUFFIX) return item.fileName;
  return null;
}

export async function loadReview(library: CourseLibrary, courseId: string, itemId: string): Promise<ReviewData> {
  const { entry, item } = findItem(library, courseId, itemId);
  const folder = courseFolder(library, courseId);
  const originalName = originalOf(item);
  const reviewedName = item.fileName && extensionOf(item.fileName) === REVIEWED_SUFFIX ? item.fileName : null;
  const data: ReviewData = {
    item: { id: item.id, title: item.title, type: item.type! },
    original: null,
    lines: [],
    hasEquations: false,
    reviewed: null,
    originalNewer: !!item.originalNewer,
    issues: item.issues,
  };
  if (reviewedName && entry.files.includes(reviewedName)) {
    data.reviewed = { name: reviewedName, text: await readFile(safeJoin(folder, reviewedName), 'utf8') };
  }
  if (originalName && entry.files.includes(originalName)) {
    const path = safeJoin(folder, originalName);
    const ext = extensionOf(originalName);
    if ((await stat(path)).size > MAX_FILE_BYTES) throw new HttpError(413, 'This file is over 50 MB.');
    if (ext === '.pdf') data.original = { name: originalName, format: 'pdf' };
    else if (ext === '.docx') {
      const r = await docxReviewLines(path);
      data.original = { name: originalName, format: 'docx', html: r.html };
      data.lines = r.lines;
      data.hasEquations = r.hasEquations;
    } else {
      const text = (await readFile(path, 'utf8')).replace(/^﻿/, '');
      data.original = { name: originalName, format: 'text', text };
      data.lines = linesFromText(text);
    }
  }
  return data;
}

export async function saveReview(library: CourseLibrary, courseId: string, itemId: string, text: unknown, now: Date): Promise<{ saved: string; replaced: string | null }> {
  if (typeof text !== 'string') throw new HttpError(400, 'Expected { text }.');
  if (Buffer.byteLength(text) > MAX_REVIEW_BYTES) throw new HttpError(413, 'The test is too large.');
  const { entry, item } = findItem(library, courseId, itemId);
  const parsed = parseAssessment(text, itemId);
  const errors = parsed.issues.filter((i) => i.severity === 'error');
  if (errors.length) throw new HttpError(400, `The test has problems: ${errors.map((e) => e.message).join(' ')}`);
  if (parsed.value.questions.length === 0) throw new HttpError(400, 'The test has no questions.');
  const original = originalOf(item);
  if (!original) throw new HttpError(400, 'This item has no file to review.');
  const folder = courseFolder(library, courseId);
  const name = `${baseNameOf(original)}${REVIEWED_SUFFIX}`;
  const replaced = entry.files.includes(name) ? name : null;
  await writeAtomic(folder, name, text.endsWith('\n') ? text : `${text}\n`, replaced ? [replaced] : [], now);
  await library.reload(courseId);
  return { saved: name, replaced };
}
