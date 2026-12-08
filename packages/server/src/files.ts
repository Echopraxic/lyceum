import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { buildCourse, extensionOf, isIgnoredFileName, REVIEWED_SUFFIX, type Course, type CourseFile, type SourceLine } from '@lyceum/core';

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

/** The course files in a folder, with text and modified times, sorted by name. */
export async function readCourseFiles(dir: string): Promise<CourseFile[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: CourseFile[] = [];
  for (const e of entries) {
    if (!e.isFile() || !isCourseFileName(e.name)) continue;
    const path = join(dir, e.name);
    const s = await stat(path);
    const modified = Math.round(s.mtimeMs);
    if (s.size > MAX_FILE_BYTES) {
      files.push({ name: e.name, text: null, tooLarge: true, modified });
      continue;
    }
    files.push({ name: e.name, text: await readCourseFileText(path), modified });
  }
  return files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Read a course folder and build the course. The folder name is the course ID. */
export async function loadCourseFolder(dir: string): Promise<Course> {
  return buildCourse(basename(dir), await readCourseFiles(dir));
}

/**
 * Lines of a .docx for the review screen, keeping what plain text loses: list
 * levels (Word's automatic numbering), bold and highlight. Separate from
 * docxToText so ordinary course parsing is unchanged.
 */
export function docxHtmlToReviewLines(html: string): SourceLine[] {
  const out: SourceLine[] = [];
  const lists: boolean[] = [];
  let bold = 0;
  let mark = 0;
  let cur: { text: string; boldChars: number; markChars: number; list?: SourceLine['list'] } | null = null;
  const flush = () => {
    if (!cur) return;
    const text = cur.text.replace(/\s+/g, ' ').trim();
    const total = text.replace(/\s+/g, '').length;
    const line: SourceLine = { text };
    if (cur.list) line.list = cur.list;
    if (total && cur.boldChars / total >= 0.5) line.bold = true;
    if (total && cur.markChars / total >= 0.5) line.highlight = true;
    if (text) out.push(line);
    cur = null;
  };
  const start = (list?: SourceLine['list']) => {
    flush();
    cur = { text: '', boldChars: 0, markChars: 0, ...(list ? { list } : {}) };
  };
  for (const m of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*>|([^<]+)/gi)) {
    if (m[3] !== undefined) {
      const text = decodeEntities(m[3]);
      if (!cur) start();
      const visible = text.replace(/\s+/g, '').length;
      cur!.text += text;
      if (bold) cur!.boldChars += visible;
      if (mark) cur!.markChars += visible;
      continue;
    }
    const closing = m[1] === '/';
    const tag = m[2]!.toLowerCase();
    if (tag === 'strong' || tag === 'b') bold += closing ? -1 : 1;
    else if (tag === 'mark') mark += closing ? -1 : 1;
    else if (tag === 'ol' || tag === 'ul') {
      flush();
      if (closing) lists.pop();
      else lists.push(tag === 'ol');
    } else if (tag === 'li' && !closing) start({ level: Math.max(0, lists.length - 1), ordered: lists[lists.length - 1] ?? false });
    else if (tag === 'br') start();
    else if (/^(p|h[1-6]|li|td|th|tr|blockquote|pre|table)$/.test(tag)) flush();
  }
  flush();
  return out;
}

/** Review lines of a .docx, and whether it holds Word equations (which mammoth drops). */
export async function docxReviewLines(path: string): Promise<{ lines: SourceLine[]; html: string; hasEquations: boolean }> {
  const { value } = await mammoth.convertToHtml({ path }, { styleMap: ['highlight => mark'] });
  let hasEquations = false;
  try {
    const zip = await JSZip.loadAsync(await readFile(path));
    const doc = await zip.file('word/document.xml')?.async('string');
    hasEquations = !!doc && /<m:oMath[\s>]/.test(doc);
  } catch {
    // An unreadable file has already failed in mammoth.
  }
  return { lines: docxHtmlToReviewLines(value), html: value, hasEquations };
}
