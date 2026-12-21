import { groupFields, mergeIntoPrevious, type Field } from './fields';
import { parseNumber } from './number';
import { tokenize, type Vocabulary } from './tokenize';
import type { Assessment, AssessmentKind, Issue, Option, Parsed, Question, QuestionType } from './types';

export const ASSESSMENT_VOCAB: Vocabulary = {
  plain: new Set([
    'test', 'homework', 'project', 'final', 'type', 'points', 'answer', 'tolerance', 'explanation', 'accept',
    'model answer', 'rubric', 'code',
  ]),
  withArg: new Map([
    ['question', 'number'],
    ['option', 'letter'],
  ]),
};

const HEADER_KINDS: Record<string, AssessmentKind> = { test: 'test', homework: 'homework', project: 'project', final: 'final' };

const QUESTION_TYPES: Record<string, QuestionType> = {
  choice: 'choice', single: 'choice', 'single choice': 'choice', 'multiple choice': 'choice', mcq: 'choice', mc: 'choice',
  multiple: 'multiple', multi: 'multiple', 'multiple select': 'multiple', 'multiple answer': 'multiple',
  'multiple answers': 'multiple', 'select all': 'multiple', checkbox: 'multiple', checkboxes: 'multiple',
  truefalse: 'truefalse', 'true/false': 'truefalse', 'true-false': 'truefalse', 'true false': 'truefalse',
  'true or false': 'truefalse', tf: 'truefalse', 't/f': 'truefalse', boolean: 'truefalse',
  number: 'number', numeric: 'number', numerical: 'number', calculation: 'number',
  short: 'short', 'short answer': 'short', 'fill in': 'short', 'fill-in': 'short', 'fill in the blank': 'short',
  written: 'written', essay: 'written', long: 'written', 'long answer': 'written', open: 'written',
  'open-ended': 'written', 'open ended': 'written', proof: 'written', extended: 'written',
};

export function parseQuestionType(s: string): QuestionType | null {
  return QUESTION_TYPES[s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.]$/, '')] ?? null;
}

/** Labels that count as text after MODEL ANSWER or RUBRIC within a question (DECISIONS.md). */
const TEXT_AFTER_MODEL = new Set(['answer', 'accept', 'option', 'tolerance']);

const LETTER_RE = /^\(?([A-Z])\)?(?:[).:]|\s|$)/i;

/** "B", "B)", "(B) text" -> "B". */
export function parseLetter(s: string): string | null {
  const m = LETTER_RE.exec(s.trim());
  return m ? m[1]!.toUpperCase() : null;
}

/** "A, C", "A and C", "A; C" -> ["A", "C"], sorted and unique. */
export function parseLetters(s: string): string[] | null {
  const parts = s
    .replace(/\band\b/gi, ',')
    .split(/[,;&/]+|\s+(?=\(?[A-Z]\)?(?:[,;)\s]|$))/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const letters: string[] = [];
  for (const p of parts) {
    const l = parseLetter(p);
    if (!l || !/^\(?[A-Z]\)?[).:]?$/i.test(p)) return null;
    letters.push(l);
  }
  return [...new Set(letters)].sort();
}

export function parseTrueFalse(s: string): boolean | null {
  const m = /^(true|false|t|f|yes|no)\b\.?$/i.exec(s.trim());
  if (!m) return null;
  return /^(true|t|yes)$/i.test(m[1]!);
}

export function parseAccept(s: string): string[] {
  return s
    .split('|')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

interface Draft {
  number: number;
  line: number;
  textField: Field;
  options: Array<{ letter: string; field: Field }>;
  fields: Map<string, Field>;
  sawModel: boolean;
  last: Field;
}

export function formatIssue(i: Issue): string {
  return `${i.file}${i.question !== undefined ? `, question ${i.question}` : ''}: ${i.message}`;
}

export function parseAssessment(raw: string, fileName: string): Parsed<Assessment> {
  const issues: Issue[] = [];
  const add = (severity: Issue['severity'], message: string, question?: number, line?: number) =>
    issues.push({ file: fileName, severity, message, ...(question !== undefined ? { question } : {}), ...(line ? { line } : {}) });

  const { fields } = groupFields(tokenize(raw, ASSESSMENT_VOCAB, { foldAll: true }));
  const result: Assessment = { kind: null, title: '', questions: [] };
  const drafts: Draft[] = [];
  let draft: Draft | null = null;
  let headerSeen = false;

  for (const f of fields) {
    if (f.name in HEADER_KINDS) {
      if (!headerSeen && drafts.length === 0) {
        headerSeen = true;
        result.kind = HEADER_KINDS[f.name]!;
        result.title = (f.value.split('\n')[0] ?? '').trim();
      } else if (draft) {
        // A stray "Test:" or "Final:" line inside a question is part of its text.
        mergeIntoPrevious(draft.last, f);
      } else {
        add('warning', `a second ${f.name.toUpperCase()} line was ignored.`, undefined, f.line);
      }
      continue;
    }
    if (f.name === 'question') {
      draft = { number: Number(f.arg), line: f.line, textField: f, options: [], fields: new Map(), sawModel: false, last: f };
      drafts.push(draft);
      continue;
    }
    if (!draft) {
      add('warning', `${f.name.toUpperCase()} appears before the first QUESTION; it was ignored.`, undefined, f.line);
      continue;
    }
    if (draft.sawModel && TEXT_AFTER_MODEL.has(f.name)) {
      mergeIntoPrevious(draft.last, f);
      continue;
    }
    if (f.name === 'option') {
      if (draft.options.some((o) => o.letter === f.arg)) {
        add('error', `option ${f.arg} appears twice.`, draft.number, f.line);
      } else {
        draft.options.push({ letter: f.arg!, field: f });
      }
    } else if (draft.fields.has(f.name)) {
      add('warning', `${f.name.toUpperCase()} appears twice; the first was used.`, draft.number, f.line);
      // Keep the text of the duplicate attached to the first so nothing is silently lost from view.
    } else {
      draft.fields.set(f.name, f);
    }
    if (f.name === 'model answer' || f.name === 'rubric') draft.sawModel = true;
    draft.last = f;
  }

  if (!headerSeen) add('warning', `the first line should be TEST:, HOMEWORK: or FINAL: followed by the title.`);

  const seen = new Set<number>();
  for (const d of drafts) {
    if (seen.has(d.number)) {
      add('error', `question number ${d.number} is used twice; renumber one of them.`, d.number, d.line);
      continue;
    }
    seen.add(d.number);
    const q = buildQuestion(d, (sev, msg) => add(sev, msg, d.number, d.line));
    if (q) result.questions.push(q);
  }
  if (drafts.length === 0) add('error', `no QUESTION lines were found.`);
  return { value: result, issues };
}

type Report = (severity: Issue['severity'], message: string) => void;

function buildQuestion(d: Draft, report: Report): Question | null {
  const get = (name: string) => d.fields.get(name)?.value.trim() ?? '';
  const has = (name: string) => d.fields.has(name) && get(name) !== '';
  const text = d.textField.value.trim();
  if (!text) {
    report('error', `the question has no text.`);
    return null;
  }


  let points = 1;
  if (d.fields.has('points')) {
    const p = parseNumber(get('points'));
    if (p.ok && p.value > 0) points = p.value;
    else {
      report('error', `POINTS "${get('points')}" must be a positive number.`);
      return null;
    }
  }

  const options: Option[] = d.options.map((o) => ({ letter: o.letter, text: o.field.value.trim() }));
  const answer = get('answer');
  let type: QuestionType | null = null;

  if (d.fields.has('type')) {
    type = parseQuestionType(get('type'));
    if (!type) {
      report('error', `TYPE "${get('type')}" is not one of choice, multiple, truefalse, number, short or written.`);
      return null;
    }
  } else {
    type = inferType(d, options, answer);
    if (!type) {
      report('error', `the question type can't be worked out; add a TYPE line.`);
      return null;
    }
  }

  const base = { number: d.number, text, points, explanation: get('explanation') };
  const fail = (message: string): null => {
    report('error', message);
    return null;
  };
  const needAnswer = () => fail(`there is no ANSWER line.`);
  if (type !== 'choice' && type !== 'multiple' && options.length > 0) {
    report('warning', `options are listed but a ${type} question doesn't use them; they were ignored.`);
  }

  switch (type) {
    case 'choice': {
      if (options.length < 2) return fail(`a choice question needs at least two OPTION lines.`);
      if (!answer) return needAnswer();
      const letter = parseLetter(answer);
      if (!letter) return fail(`the answer "${answer}" should be one option letter, like B.`);
      if (!options.some((o) => o.letter === letter)) {
        return fail(`the answer is ${letter} but there is no option ${letter}.`);
      }
      return { ...base, type, options, answer: letter };
    }
    case 'multiple': {
      if (options.length < 2) return fail(`a multiple question needs at least two OPTION lines.`);
      if (!answer) return needAnswer();
      const letters = parseLetters(answer);
      if (!letters) return fail(`the answer "${answer}" should be option letters separated by commas, like A, C.`);
      const missing = letters.filter((l) => !options.some((o) => o.letter === l));
      if (missing.length) {
        return fail(`the answer includes ${missing.join(', ')} but there is no option ${missing.join(' or ')}.`);
      }
      return { ...base, type, options, answer: letters };
    }
    case 'truefalse': {
      if (!answer) return needAnswer();
      const tf = parseTrueFalse(answer);
      if (tf === null) return fail(`the answer "${answer}" should be true or false.`);
      return { ...base, type, answer: tf };
    }
    case 'number': {
      if (!answer) return needAnswer();
      let n = parseNumber(answer);
      if (!n.ok) {
        const first = /^\S+/.exec(answer)?.[0] ?? '';
        const n2 = parseNumber(first);
        if (n2.ok) {
          report('warning', `only the number ${first} was used from the answer "${answer}".`);
          n = n2;
        } else return fail(`the answer "${answer}" is not a number: ${n.message}.`);
      }
      let tolerance: number | null = null;
      if (d.fields.has('tolerance')) {
        const raw = get('tolerance').replace(/^±|^\+\/-|^\+-/, '').trim();
        if (/%$/.test(raw)) return fail(`TOLERANCE must be an absolute amount, not a percentage.`);
        const t = parseNumber(raw);
        if (!t.ok || t.value < 0) return fail(`TOLERANCE "${get('tolerance')}" must be a number of zero or more.`);
        tolerance = t.value;
      }
      return { ...base, type, answer: n.value, tolerance };
    }
    case 'short': {
      const accept = parseAccept(has('accept') ? get('accept') : answer);
      if (accept.length === 0) return fail(`a short question needs an ACCEPT line, like ACCEPT: Bayes' rule | Bayes' theorem.`);
      if (!has('accept')) report('warning', `ANSWER was used as the accepted answer; ACCEPT is the usual label.`);
      return { ...base, type, accept };
    }
    case 'written': {
      const modelAnswer = get('model answer');
      const rubric = get('rubric');
      if (!modelAnswer && !rubric) return fail(`a written question needs a MODEL ANSWER and a RUBRIC.`);
      if (!rubric) report('warning', `there is no RUBRIC; grading will rely on the model answer alone.`);
      return { ...base, type, modelAnswer, rubric };
    }
  }
}

function inferType(d: Draft, options: Option[], answer: string): QuestionType | null {
  if (d.fields.has('model answer') || d.fields.has('rubric')) return 'written';
  if (d.fields.has('accept')) return 'short';
  if (options.length > 0) {
    const letters = parseLetters(answer);
    if (!letters) return null;
    return letters.length === 1 ? 'choice' : 'multiple';
  }
  if (!answer) return null;
  if (parseTrueFalse(answer) !== null) return 'truefalse';
  if (parseNumber(answer).ok) return 'number';
  return null;
}
