import { parseAssessment } from './assessment';
import { parsePlan } from './plan';
import { detectFileKind, parseReading } from './reading';
import type { Assessment, CoursePlan, Issue, ItemType, PlanItem, Reading } from './types';
import { unwrapSavedFile } from './wrapper';

const EXT_ORDER = ['.docx', '.md', '.txt', '.pdf'] as const;
export const COURSE_FILE_EXTENSIONS: readonly string[] = EXT_ORDER;
export const REVIEWED_SUFFIX = '.reviewed.txt';
export const PLAN_NAME = 'course-plan';

/** Files the app ignores: dotfiles and Word lock files. */
export function isIgnoredFileName(name: string): boolean {
  return name.startsWith('.') || name.startsWith('~$');
}

/** Lowercased extension including the dot, treating ".reviewed.txt" as one extension. */
export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(REVIEWED_SUFFIX)) return REVIEWED_SUFFIX;
  const dot = lower.lastIndexOf('.');
  return dot > 0 ? lower.slice(dot) : '';
}

export function baseNameOf(name: string): string {
  const ext = extensionOf(name);
  return ext ? name.slice(0, name.length - ext.length) : name;
}

/**
 * Pick the file an item refers to. FILE omits the extension; a name with an
 * extension is accepted too. Preference: reviewed version, .docx, .md, .txt, .pdf.
 */
export function resolveFile(ref: string, names: readonly string[]): string | null {
  const wanted = ref.trim().toLowerCase();
  if (!wanted) return null;
  const refExt = extensionOf(wanted);
  const refBase = (COURSE_FILE_EXTENSIONS as string[]).includes(refExt) || refExt === REVIEWED_SUFFIX ? baseNameOf(wanted) : wanted;
  const candidates = names.filter((n) => !isIgnoredFileName(n) && baseNameOf(n).toLowerCase() === refBase);
  const byExt = (ext: string) => candidates.find((n) => extensionOf(n) === ext) ?? null;
  const reviewed = byExt(REVIEWED_SUFFIX);
  if (reviewed) return reviewed;
  if (refExt && refExt !== REVIEWED_SUFFIX) {
    const exact = byExt(refExt);
    if (exact) return exact;
  }
  for (const ext of EXT_ORDER) {
    const hit = byExt(ext);
    if (hit) return hit;
  }
  return null;
}

/** A course file as the server hands it to core: text for .docx/.md/.txt, null for .pdf. */
export interface CourseFile {
  name: string;
  text: string | null;
  /** Set by the server for files over its size limit; their text is not read. */
  tooLarge?: boolean;
  /** Last-modified time in ms, from the server; used to spot an original edited after its review. */
  modified?: number;
}

export type ItemStatus = 'missing' | 'ready' | 'review';

export interface CourseItem extends PlanItem {
  moduleNumber: number;
  fileName: string | null;
  status: ItemStatus;
  /** 'pdf' readings are shown by the PDF viewer; 'text' readings come with parsed blocks. */
  readingFormat?: 'text' | 'pdf';
  reading?: Reading;
  assessment?: Assessment;
  issues: Issue[];
  /** When a reviewed copy is used: the original file it was made from, if it is still there. */
  originalFile?: string;
  /** True when that original was changed after the reviewed copy was saved. */
  originalNewer?: boolean;
}

export interface Course {
  id: string;
  title: string;
  plan: CoursePlan;
  planFile: string | null;
  planIssues: Issue[];
  items: CourseItem[];
}

const ASSESSMENT_TYPES: ReadonlySet<ItemType> = new Set(['homework', 'project', 'test', 'final']);

/** Build a course from its folder name and files. Never rejects; problems become issues. */
export function buildCourse(id: string, rawFiles: readonly CourseFile[]): Course {
  // Saved files may still hold the FILE START / FILE END wrapper from the chat.
  const wrapperIssues = new Map<string, Issue[]>();
  const files = rawFiles.map((f) => {
    if (f.text === null) return f;
    const { text, issues } = unwrapSavedFile(f.text, baseNameOf(f.name));
    if (issues.length) wrapperIssues.set(f.name, issues);
    return { ...f, text };
  });
  const names = files.map((f) => f.name);
  const planFile = resolveFile(PLAN_NAME, names.filter((n) => extensionOf(n) !== '.pdf'));
  const planText = planFile ? files.find((f) => f.name === planFile)?.text ?? '' : '';
  const parsedPlan = planFile
    ? parsePlan(planText, PLAN_NAME)
    : { value: { title: '', description: '', level: '', weights: { homework: 40, tests: 40, final: 20 }, modules: [] }, issues: [{ file: PLAN_NAME, severity: 'error' as const, message: 'there is no course-plan file in this folder.' }] };
  const plan = parsedPlan.value;

  const items: CourseItem[] = [];
  for (const m of plan.modules) {
    for (const it of m.items) {
      items.push(buildItem(it, m.number, files, names));
    }
  }
  const planIssues = [...(planFile ? wrapperIssues.get(planFile) ?? [] : []), ...parsedPlan.issues];
  for (const item of items) {
    const extra = item.fileName ? wrapperIssues.get(item.fileName) : undefined;
    if (extra) item.issues = [...extra, ...item.issues];
  }
  return { id, title: plan.title || id, plan, planFile, planIssues, items };
}

function buildItem(it: PlanItem, moduleNumber: number, files: readonly CourseFile[], names: readonly string[]): CourseItem {
  const fileName = resolveFile(it.file, names);
  const base: CourseItem = { ...it, moduleNumber, fileName, status: 'missing', issues: [] };
  if (!fileName) return base;
  if (extensionOf(fileName) === REVIEWED_SUFFIX) {
    const original = resolveFile(it.file, names.filter((n) => extensionOf(n) !== REVIEWED_SUFFIX));
    if (original) {
      base.originalFile = original;
      const o = files.find((f) => f.name === original)?.modified;
      const r = files.find((f) => f.name === fileName)?.modified;
      if (o !== undefined && r !== undefined && o > r) base.originalNewer = true;
    }
  }
  const label = baseNameOf(fileName);
  const file = files.find((f) => f.name === fileName);
  const text = file?.text ?? null;
  const isPdf = extensionOf(fileName) === '.pdf';
  const error = (message: string): CourseItem => ({ ...base, status: 'review', issues: [{ file: label, severity: 'error', message }] });

  const wantsAssessment = it.type !== null && ASSESSMENT_TYPES.has(it.type);
  if (file?.tooLarge) return error(`this file is over 50 MB, the most the app opens. Split it or save a smaller copy.`);
  if (isPdf) {
    if (wantsAssessment) return error(`this is a PDF, which can only be a reading. Tests, homework and finals must be Word or text files.`);
    return { ...base, status: 'ready', readingFormat: 'pdf' };
  }
  const textValue = text ?? '';
  const fileKind = extensionOf(fileName) === REVIEWED_SUFFIX ? 'assessment' : detectFileKind(textValue);

  if (!wantsAssessment) {
    if (fileKind === 'assessment') {
      // Never show a test as a reading: its answers would be visible.
      return error(
        it.type === null
          ? `this file is a test, but the plan gives the item no TYPE. Add TYPE: homework, test or final to the plan.`
          : `the plan says this is a reading, but the file is a test. Change the plan's TYPE or check the file.`,
      );
    }
    const r = parseReading(textValue, label);
    return { ...base, status: 'ready', readingFormat: 'text', reading: r.value, issues: r.issues };
  }

  const a = parseAssessment(textValue, label);
  const issues = [...a.issues];
  if (fileKind === 'reading' && a.value.questions.length === 0) {
    issues.unshift({ file: label, severity: 'error', message: `the plan says this is a ${it.type}, but the file has no questions in the template format.` });
  }
  if (a.value.kind && a.value.kind !== it.type) {
    issues.push({ file: label, severity: 'warning', message: `the file starts with ${a.value.kind.toUpperCase()}: but the plan says ${it.type}; the plan's TYPE is used.` });
  }
  const hasError = issues.some((i) => i.severity === 'error');
  return { ...base, status: hasError ? 'review' : 'ready', assessment: a.value, issues };
}
