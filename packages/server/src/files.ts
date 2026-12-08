import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import mammoth from 'mammoth';
import { buildCourse, extensionOf, isIgnoredFileName, REVIEWED_SUFFIX, type Course, type CourseFile } from '@lyceum/core';

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set(['.txt', '.md', REVIEWED_SUFFIX]);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Plain text from mammoth's HTML: one line per paragraph, heading, list item or
 * table cell, and a line break for every soft break (Shift+Enter). Google Docs
 * often stores pasted lines as soft breaks inside one paragraph; mammoth's raw-text
 * mode drops those breaks and glues lines together, so it is not used.
 */
export function docxHtmlToText(html: string): string {
  const text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|td|th|tr|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(text).replace(/\n+$/, '');
}

/** Text of a .docx as lines. */
export async function docxToText(path: string): Promise<string> {
  const { value } = await mammoth.convertToHtml({ path }, { ignoreEmptyParagraphs: false });
  return docxHtmlToText(value);
}

/** Text of a course file, or null for PDFs (shown by the PDF viewer, never parsed). */
export async function readCourseFileText(path: string): Promise<string | null> {
  const ext = extensionOf(path);
  if (ext === '.docx') return docxToText(path);
  if (TEXT_EXTENSIONS.has(ext)) return (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
  return null;
}

export function isCourseFileName(name: string): boolean {
  if (isIgnoredFileName(name)) return false;
  const ext = extensionOf(name);
  return ext === '.docx' || ext === '.pdf' || TEXT_EXTENSIONS.has(ext);
}

/** Read a course folder and build the course. The folder name is the course ID. */
export async function loadCourseFolder(dir: string): Promise<Course> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: CourseFile[] = [];
  for (const e of entries) {
    if (!e.isFile() || !isCourseFileName(e.name)) continue;
    const path = join(dir, e.name);
    if ((await stat(path)).size > MAX_FILE_BYTES) {
      files.push({ name: e.name, text: null, tooLarge: true });
      continue;
    }
    files.push({ name: e.name, text: await readCourseFileText(path) });
  }
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return buildCourse(basename(dir), files);
}
