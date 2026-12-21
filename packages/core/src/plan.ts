import { groupFields } from './fields';
import { tokenize, type Vocabulary } from './tokenize';
import type { CoursePlan, Issue, ItemType, Module, Parsed, PlanItem, Weights } from './types';

export const DEFAULT_WEIGHTS: Weights = { homework: 40, tests: 40, final: 20 };
export const DEFAULT_MINUTES = 45;

export const PLAN_VOCAB: Vocabulary = {
  plain: new Set(['course', 'description', 'level', 'weights', 'goal', 'item', 'title', 'type', 'minutes', 'file', 'code']),
  withArg: new Map([['module', 'number']]),
};

const ITEM_TYPES: Record<string, ItemType> = {
  reading: 'reading', read: 'reading', lesson: 'reading',
  homework: 'homework', assignment: 'homework', exercises: 'homework', 'problem set': 'homework',
  project: 'project', 'project check-in': 'project',
  test: 'test', quiz: 'test', 'module test': 'test',
  final: 'final', 'final exam': 'final', 'final-exam': 'final', exam: 'test',
};

export function parseItemType(s: string): ItemType | null {
  return ITEM_TYPES[s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.]$/, '')] ?? null;
}

export const ID_RE = /^[a-z0-9][a-z0-9._-]*$/;

/** Minutes from "45", "45 minutes", "45-60" (upper bound), "1.5 hours". */
export function parseMinutes(s: string): number | null {
  const nums = [...s.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  if (nums.length === 0) return null;
  let v = Math.max(...nums.slice(0, 2));
  if (/\bh(ou)?rs?\b|\bh\b/i.test(s) && !/min/i.test(s)) v *= 60;
  v = Math.round(v);
  return v > 0 ? v : null;
}

/** Weights from "homework 40, tests 40, final 20" with optional colons and percent signs. */
export function parseWeights(s: string): Weights | null {
  const get = (re: RegExp) => {
    const m = re.exec(s);
    return m ? Number(m[1]) : null;
  };
  const homework = get(/homework\s*:?\s*(\d+(?:\.\d+)?)/i);
  const tests = get(/\btests?\s*:?\s*(\d+(?:\.\d+)?)/i);
  const final = get(/final(?:\s+exam)?\s*:?\s*(\d+(?:\.\d+)?)/i);
  const projects = get(/\bprojects?\s*:?\s*(\d+(?:\.\d+)?)/i);
  if (homework === null && tests === null && final === null && projects === null) return null;
  return { homework: homework ?? 0, tests: tests ?? 0, final: final ?? 0, ...(projects === null ? {} : { projects }) };
}

export function parsePlan(raw: string, fileName = 'course-plan'): Parsed<CoursePlan> {
  const issues: Issue[] = [];
  const err = (message: string, line?: number) => issues.push({ file: fileName, severity: 'error', message, ...(line ? { line } : {}) });
  const warn = (message: string, line?: number) => issues.push({ file: fileName, severity: 'warning', message, ...(line ? { line } : {}) });

  const { fields } = groupFields(tokenize(raw, PLAN_VOCAB, { foldAll: true }));
  const plan: CoursePlan = { title: '', description: '', level: '', weights: { ...DEFAULT_WEIGHTS }, modules: [] };
  let module: Module | null = null;
  let item: PlanItem | null = null;
  let itemFields = new Set<string>();
  const seenIds = new Map<string, number>();
  const seenModules = new Set<number>();

  const finishItem = () => {
    if (!item) return;
    if (!itemFields.has('type')) err(`item ${item.id}: add a TYPE line (reading, homework, project, test or final).`);
    item = null;
  };

  for (const f of fields) {
    switch (f.name) {
      case 'course':
        if (plan.title) warn(`a second COURSE line was found; using the first.`, f.line);
        else plan.title = f.value;
        break;
      case 'description':
        // Item- or module-level DESCRIPTION lines are not part of the format; ignore them.
        if (!item && !module) plan.description = f.value;
        break;
      case 'level':
        plan.level = f.value;
        break;
      case 'weights': {
        const w = parseWeights(f.value);
        if (w) plan.weights = w;
        else warn(`WEIGHTS "${f.value}" could not be read; using homework 40, tests 40, final 20.`, f.line);
        break;
      }
      case 'module': {
        finishItem();
        const n = Number(f.arg);
        if (seenModules.has(n)) warn(`MODULE ${n} appears twice.`, f.line);
        seenModules.add(n);
        module = { number: n, title: f.value, goal: '', items: [] };
        plan.modules.push(module);
        break;
      }
      case 'goal':
        if (module) module.goal = f.value;
        else warn(`GOAL appears before any MODULE line; it was ignored.`, f.line);
        break;
      case 'item': {
        finishItem();
        const id = f.value.trim().toLowerCase();
        if (!module) {
          warn(`item ${id} is not inside a MODULE; it was put in an unnamed module.`, f.line);
          module = { number: 0, title: '', goal: '', items: [] };
          plan.modules.push(module);
        }
        if (!id) {
          err(`an ITEM line has no ID.`, f.line);
          break;
        }
        if (!ID_RE.test(id)) err(`item "${id}": IDs use lowercase letters, numbers, dots, hyphens and underscores only.`, f.line);
        if (seenIds.has(id)) {
          err(`item ${id} appears twice (lines ${seenIds.get(id)} and ${f.line}); IDs must be unique. The second was ignored.`, f.line);
          break;
        }
        seenIds.set(id, f.line);
        item = { id, title: id, type: null, minutes: DEFAULT_MINUTES, file: id };
        itemFields = new Set();
        module.items.push(item);
        break;
      }
      case 'title':
      case 'type':
      case 'minutes':
      case 'file': {
        if (!item) {
          warn(`${f.name.toUpperCase()} appears outside an ITEM; it was ignored.`, f.line);
          break;
        }
        itemFields.add(f.name);
        if (f.name === 'title') item.title = f.value || item.id;
        else if (f.name === 'type') {
          const t = parseItemType(f.value);
          if (t) item.type = t;
          else err(`item ${item.id}: TYPE "${f.value}" is not reading, homework, project, test or final.`, f.line);
        } else if (f.name === 'minutes') {
          const m = parseMinutes(f.value);
          if (m) item.minutes = m;
          else warn(`item ${item.id}: MINUTES "${f.value}" is not a number; using ${DEFAULT_MINUTES}.`, f.line);
        } else {
          const file = f.value.trim();
          if (file) item.file = file;
        }
        break;
      }
    }
  }
  finishItem();

  if (!plan.title) warn(`no COURSE line; the folder name is used as the title.`);
  if (seenIds.size === 0) err(`no ITEM lines were found.`);
  if (plan.weights.projects === undefined && plan.modules.some((m) => m.items.some((i) => i.type === 'project'))) {
    warn(`WEIGHTS gives no projects weight, so project items count as homework. Add one, for example "homework 20, tests 30, projects 25, final 25".`);
  }
  return { value: plan, issues };
}
