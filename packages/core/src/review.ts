// The review screen's first guesses (guide section 7): turn a messy test, such
// as a Word document or a pasted list, into editable question cards. Pure: the
// server supplies the lines, with list levels and bold or highlight from Word.

import { parseAssessment, parseQuestionType } from './assessment';
import { parseNumber } from './number';
import { serializeAssessment } from './serialize';
import { cleanSpaces, foldTypography, splitLines } from './text';
import type { Assessment, AssessmentKind, Question, QuestionType } from './types';

export interface SourceLine {
  text: string;
  /** Set for list items: Word's automatic numbering or bullets, or markdown "-" lists. */
  list?: { level: number; ordered: boolean };
  bold?: boolean;
  highlight?: boolean;
}

export interface DraftOption {
  text: string;
  correct: boolean;
  /** Bold or highlighted in the original: shown as a hint, never selected automatically. */
  suggested: boolean;
}

export interface DraftQuestion {
  text: string;
  /** null until the learner picks one, when the guess found no answer. */
  type: QuestionType | null;
  points: number;
  /** For choice and multiple; answers are the options' `correct` flags. */
  options: DraftOption[];
  /** truefalse: "true" or "false"; number: the number; short: accepted answers separated by "|". */
  answer: string;
  tolerance: string;
  explanation: string;
  modelAnswer: string;
  rubric: string;
  /** Things the learner should check. */
  flags: string[];
}

export interface GuessResult {
  title: string;
  questions: DraftQuestion[];
  /** Text before the first question other than the title, e.g. instructions. */
  notes: string[];
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const NO_ANSWER_FLAG = 'No answer found. Add one, or make it a written question.';

function clean(s: string): string {
  return foldTypography(cleanSpaces(s)).trim();
}

/** Lines of a .txt or .md file, reading markdown bold (**x**), highlight (==x==), headings and "-" lists. */
export function linesFromText(text: string): SourceLine[] {
  const lines = splitLines(text);
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  return lines.map((raw) => {
    let t = raw.replace(/\t/g, '    ');
    const line: SourceLine = { text: '' };
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(t);
    if (bullet && !/^\s*\*\*/.test(t)) {
      line.list = { level: Math.floor(bullet[1]!.length / 2), ordered: false };
      t = bullet[2]!;
    }
    t = t.replace(/^\s*#{1,6}\s+/, '');
    const visible = (s: string) => s.replace(/\s+/g, '').length;
    let bold = 0;
    let mark = 0;
    // Delimiters must hug the text and not sit inside a word, so code such as 2**3 or a == b survives.
    t = t.replace(/(?<![\w*])\*\*(?=\S)(.+?)(?<=\S)\*\*(?![\w*])/g, (_m, inner: string) => {
      bold += visible(inner);
      return inner;
    });
    t = t.replace(/(?<![\w=])==(?=[^\s=])(.+?)(?<=[^\s=])==(?![\w=])/g, (_m, inner: string) => {
      mark += visible(inner);
      return inner;
    });
    t = t.trim();
    const total = visible(t);
    if (total && bold / total >= 0.5) line.bold = true;
    if (total && mark / total >= 0.5) line.highlight = true;
    line.text = t;
    return line;
  });
}

interface Work extends DraftQuestion {
  number: number;
  startedBy: 'text' | 'list';
  rawAnswer: string | null;
  explicitType: QuestionType | null;
  last: 'text' | 'option' | 'explanation' | 'modelAnswer' | 'rubric';
}

const Q_LABEL = /^(?:question|q)\s*(\d{1,3})\s*[:.)\-–]?\s*(.*)$/i;
const Q_NUMBER = /^(\d{1,3})\s*[.)]\s+(.+)$/;
const OPTION = /^(?:option\s+)?\(?([A-Ha-h])\s*[).:]\s*(.*)$/i;
const OPTION_LABEL = /^option\s+([A-Za-z])\s*:?\s*(.*)$/i;
const ANSWER = /^(?:correct\s+)?(?:answer|ans)\s*[:.\-–—]\s*(.*)$/i;
const KEY = /^(?:answer\s*key|answers|key|solutions?|answer\s*sheet)\s*[:.]?\s*(.*)$/i;
const HEADER = /^(test|homework|final)\s*:\s*(.*)$/i;
const FIELD = /^(type|points|tolerance|explanation|model answer|rubric|accept)\s*:\s*(.*)$/i;
const POINTS_IN_TEXT = /\s*[([]\s*(\d+(?:\.\d+)?)\s*(?:points?|pts?|marks?)\s*[)\]]\s*/i;
// "1. B", "1-B", "Q1: A, C"; a decimal such as "3.5" is an answer, not question 3.
const KEY_ENTRY = /(?:^|\s)(?:q(?:uestion)?\s*)?(\d{1,3})(?![.,]\d)\s*[.):\-–]\s*(.+?)(?=\s+(?:q(?:uestion)?\s*)?\d{1,3}(?![.,]\d)\s*[.):\-–]\s*\S|$)/gi;
const MULTI_HINT = /select all|all that apply|choose (?:two|three|all)|more than one|which (?:two|three)/i;
const TF_TEXT = /^(?:true or false|true\/false|t\/f)\b/i;

function newQuestion(number: number, text: string, startedBy: Work['startedBy']): Work {
  const q: Work = {
    number, startedBy, text: '', type: null, points: 1, options: [], answer: '', tolerance: '', explanation: '',
    modelAnswer: '', rubric: '', flags: [], rawAnswer: null, explicitType: null, last: 'text',
  };
  setText(q, text);
  return q;
}

function setText(q: Work, text: string) {
  const m = POINTS_IN_TEXT.exec(text);
  if (m) {
    q.points = Number(m[1]);
    text = text.replace(POINTS_IN_TEXT, ' ').trim();
  }
  q.text = q.text ? `${q.text}\n${text}` : text;
}

function appendTo(q: Work, text: string) {
  switch (q.last) {
    case 'option': {
      const o = q.options[q.options.length - 1]!;
      o.text = `${o.text} ${text}`;
      return;
    }
    case 'explanation':
    case 'modelAnswer':
    case 'rubric':
      q[q.last] = q[q.last] ? `${q[q.last]}\n${text}` : text;
      return;
    default:
      setText(q, text);
  }
}

/** Letters at the start of an answer ("A, C — because ...") and the rest, or null. */
function leadingLetters(s: string, optionCount: number): { letters: number[]; rest: string } | null {
  let rest = s.trim();
  const letters: number[] = [];
  for (;;) {
    const m = /^\(?([A-Za-z])\)?(?=$|[\s,;.)&—–-])/.exec(rest);
    if (!m) break;
    const i = LETTERS.indexOf(m[1]!.toUpperCase());
    if (i >= optionCount) break;
    letters.push(i);
    rest = rest.slice(m[0].length);
    const sep = /^\s*(?:[,;&]|\band\b)?\s*/i.exec(rest)!;
    rest = rest.slice(sep[0].length);
    if (!/^\(?[A-Za-z]\)?(?=$|[\s,;.)&—–-])/.test(rest)) break;
  }
  if (!letters.length) return null;
  return { letters: [...new Set(letters)], rest: rest.replace(/^[\s.:;,)—–-]+/, '').trim() };
}

const norm = (s: string) => clean(s).toLowerCase().replace(/[.\s]+$/, '');

function settle(q: Work, keyAnswer: string | undefined) {
  const raw = (q.rawAnswer ?? keyAnswer ?? '').trim();
  let type = q.explicitType;
  if (q.options.length) {
    const texts = q.options.map((o) => norm(o.text));
    const isTf = q.options.length === 2 && texts[0] === 'true' && texts[1] === 'false';
    let picked: number[] = [];
    let rest = '';
    if (raw) {
      const byText = texts.indexOf(norm(raw));
      const letters = byText >= 0 ? { letters: [byText], rest: '' } : leadingLetters(raw, q.options.length);
      if (letters) ({ letters: picked, rest } = letters);
      else if (isTf && /^(true|false|t|f)$/i.test(raw)) picked = [/^t/i.test(raw) ? 0 : 1];
      else q.flags.push(`The answer "${raw}" doesn't match any option.`);
    }
    if (rest && !q.explanation) q.explanation = rest;
    if ((type === null || type === 'truefalse') && isTf) {
      q.type = 'truefalse';
      q.answer = picked.length === 1 ? (picked[0] === 0 ? 'true' : 'false') : '';
      q.options = [];
      if (!q.answer && !raw) q.flags.push(NO_ANSWER_FLAG);
      return;
    }
    if (type === null) type = picked.length > 1 || MULTI_HINT.test(q.text) ? 'multiple' : 'choice';
    q.type = type;
    picked.forEach((i) => (q.options[i]!.correct = true));
    if (!raw && type !== 'written') q.flags.push(NO_ANSWER_FLAG);
    const hints = q.options.map((o, i) => (o.suggested ? LETTERS[i] : '')).filter(Boolean);
    if (hints.length && !picked.length) {
      q.flags.push(`Option${hints.length > 1 ? 's' : ''} ${hints.join(', ')} ${hints.length > 1 ? 'are' : 'is'} bold or highlighted in the original: suggested, not selected.`);
    }
    return;
  }
  if (type === null && (q.modelAnswer || q.rubric)) type = 'written';
  if (type === null && raw) {
    if (/^(true|false|t|f)\.?$/i.test(raw)) type = 'truefalse';
    else if (parseNumber(raw).ok) type = 'number';
    else type = 'short';
  }
  if (type === null && TF_TEXT.test(q.text)) type = 'truefalse';
  q.type = type;
  if (type === 'truefalse') {
    q.answer = /^(true|t)\.?$/i.test(raw) ? 'true' : /^(false|f)\.?$/i.test(raw) ? 'false' : '';
  } else if (type === 'number' || type === 'short') {
    if (!q.answer) q.answer = raw;
  }
  if (type !== 'written' && !q.answer) q.flags.push(NO_ANSWER_FLAG);
}

/** First guesses for the review screen. */
export function guessQuestions(lines: readonly SourceLine[]): GuessResult {
  const questions: Work[] = [];
  const notes: string[] = [];
  let title = '';
  let cur: Work | null = null;
  let keyMode = false;
  const key = new Map<number, string>();
  let keyCount = 0;

  const readKey = (text: string, line: SourceLine) => {
    // In a Word list the automatic number is the question number, and the whole text is the answer.
    if (line.list?.ordered) {
      keyCount += 1;
      key.set(keyCount, text);
      return;
    }
    const found = [...text.matchAll(KEY_ENTRY)];
    for (const m of found) key.set(Number(m[1]), m[2]!.trim());
    if (found.length) keyCount = Number(found[found.length - 1]![1]);
  };

  for (const line of lines) {
    const text = clean(line.text);
    if (!text) continue;
    if (keyMode) {
      readKey(text, line);
      continue;
    }
    const k = KEY.exec(text);
    if (k && questions.length) {
      keyMode = true;
      if (k[1]) readKey(k[1], line);
      continue;
    }
    const h = HEADER.exec(text);
    if (h && !questions.length) {
      title = h[2]!.trim();
      continue;
    }
    const level = line.list?.level ?? -1;
    const ql = Q_LABEL.exec(text);
    const qn = level < 1 ? Q_NUMBER.exec(text) : null;
    if (ql || (qn && !line.list)) {
      const m = (ql ?? qn)!;
      cur = newQuestion(Number(m[1]), m[2]!, 'text');
      questions.push(cur);
      continue;
    }
    if (line.list && level === 0 && line.list.ordered && !(cur && cur.startedBy === 'text')) {
      cur = newQuestion(questions.length + 1, text, 'list');
      questions.push(cur);
      continue;
    }
    if (!cur) {
      if (!title) title = text;
      else notes.push(text);
      continue;
    }
    const f = FIELD.exec(text);
    if (f) {
      const name = f[1]!.toLowerCase();
      const value = f[2]!.trim();
      if (name === 'type') cur.explicitType = parseQuestionType(value);
      else if (name === 'points') {
        const n = Number(value);
        if (n > 0) cur.points = n;
      } else if (name === 'tolerance') cur.tolerance = value.replace(/^±\s*/, '');
      else if (name === 'accept') {
        cur.answer = value;
        cur.rawAnswer = value;
      } else if (name === 'explanation') {
        cur.explanation = value;
        cur.last = 'explanation';
      } else if (name === 'model answer') {
        cur.modelAnswer = value;
        cur.last = 'modelAnswer';
      } else {
        cur.rubric = value;
        cur.last = 'rubric';
      }
      continue;
    }
    const a = ANSWER.exec(text);
    if (a) {
      cur.rawAnswer = a[1]!.trim();
      continue;
    }
    const ol = OPTION_LABEL.exec(text) ?? (cur.last === 'text' || cur.last === 'option' ? OPTION.exec(text) : null);
    if (ol || (line.list && cur.last !== 'explanation' && cur.last !== 'modelAnswer' && cur.last !== 'rubric')) {
      cur.options.push({ text: ol ? ol[2]!.trim() : text, correct: false, suggested: !!(line.bold || line.highlight) });
      cur.last = 'option';
      continue;
    }
    appendTo(cur, text);
  }

  questions.forEach((q, i) => settle(q, key.get(q.number) ?? (key.has(q.number) ? undefined : key.get(i + 1))));
  return {
    title,
    notes,
    questions: questions.map(({ number: _n, startedBy: _s, rawAnswer: _r, explicitType: _e, last: _l, ...q }) => q),
  };
}

/** What still stops a card from being saved. */
export function checkDraft(q: DraftQuestion): string[] {
  const out: string[] = [];
  if (!q.text.trim()) out.push('The question has no text.');
  if (!(q.points > 0)) out.push('Points must be more than 0.');
  const correct = q.options.filter((o) => o.correct).length;
  switch (q.type) {
    case null:
      out.push('Choose a type.');
      break;
    case 'choice':
    case 'multiple':
      if (q.options.length < 2) out.push('Add at least two options.');
      if (q.options.some((o) => !o.text.trim())) out.push('An option is empty.');
      if (q.type === 'choice' && correct === 0) out.push('Mark the correct option.');
      if (q.type === 'choice' && correct > 1) out.push('Mark only one correct option, or make it a "select all" question.');
      if (q.type === 'multiple' && correct === 0) out.push('Mark at least one correct option.');
      break;
    case 'truefalse':
      if (q.answer !== 'true' && q.answer !== 'false') out.push('Choose true or false.');
      break;
    case 'number':
      if (!parseNumber(q.answer).ok) out.push('The answer must be a number.');
      if (q.tolerance.trim() && !parseNumber(q.tolerance).ok) out.push('The tolerance must be a number.');
      break;
    case 'short':
      if (!q.answer.split('|').some((s) => s.trim())) out.push('Add at least one accepted answer.');
      break;
    case 'written':
      if (!q.modelAnswer.trim() && !q.rubric.trim()) out.push('Add a model answer or a rubric, so a written answer can be graded.');
      break;
  }
  return out;
}

function toQuestion(q: DraftQuestion, number: number): Question {
  const base = { number, text: q.text.trim(), points: q.points, explanation: q.explanation.trim() };
  const options = q.options.map((o, i) => ({ letter: LETTERS[i]!, text: o.text.trim() }));
  const letters = q.options.flatMap((o, i) => (o.correct ? [LETTERS[i]!] : []));
  switch (q.type) {
    case 'choice':
      return { ...base, type: 'choice', options, answer: letters[0] ?? '' };
    case 'multiple':
      return { ...base, type: 'multiple', options, answer: letters };
    case 'truefalse':
      return { ...base, type: 'truefalse', answer: q.answer === 'true' };
    case 'number': {
      const tol = parseNumber(q.tolerance);
      return { ...base, type: 'number', answer: (parseNumber(q.answer) as { value: number }).value, tolerance: q.tolerance.trim() && tol.ok ? tol.value : null };
    }
    case 'short':
      return { ...base, type: 'short', accept: q.answer.split('|').map((s) => s.trim()).filter(Boolean) };
    default:
      return { ...base, type: 'written', modelAnswer: q.modelAnswer.trim(), rubric: q.rubric.trim() };
  }
}

/** The cards as a template file, or the problems that stop saving (question numbers count from 1). */
export function draftsToText(kind: AssessmentKind | null, title: string, drafts: readonly DraftQuestion[]): { text: string; problems: { question: number; message: string }[] } {
  const problems = drafts.flatMap((q, i) => checkDraft(q).map((message) => ({ question: i + 1, message })));
  if (drafts.length === 0) problems.push({ question: 0, message: 'There are no questions.' });
  if (problems.length) return { text: '', problems };
  const text = serializeAssessment({ kind, title: title.trim() || 'Untitled', questions: drafts.map((q, i) => toQuestion(q, i + 1)) });
  const parsed = parseAssessment(text, 'review');
  for (const i of parsed.issues) if (i.severity === 'error') problems.push({ question: i.question ?? 0, message: i.message });
  return problems.length ? { text: '', problems } : { text, problems };
}

/** The "Convert with an LLM" prompt: the template rules and the document text. The reply comes back through Paste. */
export function conversionPrompt(name: string, kind: AssessmentKind | null, documentText: string): string {
  const header = (kind ?? 'test').toUpperCase();
  return `Convert the ${kind ?? 'test'} below into this exact plain-text format. Keep every question and its wording. Do not add or remove questions, and do not change correct answers. Where the document gives no answer, work out the correct answer and add it.

Reply with one block that starts with the line "FILE START: ${name}" and ends with the line "FILE END", and nothing else inside it.

Format:
FILE START: ${name}
${header}: <title>

QUESTION 1: <question text>
TYPE: choice
POINTS: 1
OPTION A: <option>
OPTION B: <option>
OPTION C: <option>
ANSWER: B
EXPLANATION: <one or two sentences on why>

QUESTION 2: <question text>
TYPE: written
POINTS: 5
MODEL ANSWER: <a full answer>
RUBRIC: 3 points: <criterion>. 2 points: <criterion>.
FILE END

Rules:
- TYPE is one of: choice (one correct option), multiple (select all that apply; ANSWER lists letters like "A, C"), truefalse (ANSWER: true or false), number (ANSWER is a plain number; add TOLERANCE: <absolute amount> when rounding matters), short (one-line answer; ACCEPT: answer one | answer two), written (needs MODEL ANSWER and RUBRIC; the RUBRIC's "N points:" parts add up to POINTS).
- Every question except written ones needs an ANSWER (or ACCEPT) and an EXPLANATION.
- Write math as LaTeX between $ signs. Write a literal dollar sign as \\$.
- Put each label at the start of its own line. Do not use markdown, bold or bullet points.

The document:
${documentText}`;
}

/** Cards for a test that already parses (a saved review): exact, with no guessing. */
export function draftsFromAssessment(a: Assessment): DraftQuestion[] {
  return a.questions.map((q) => {
    const d: DraftQuestion = {
      text: q.text, type: q.type, points: q.points, options: [], answer: '', tolerance: '', explanation: q.explanation,
      modelAnswer: '', rubric: '', flags: [],
    };
    if (q.type === 'choice' || q.type === 'multiple') {
      const right = q.type === 'choice' ? [q.answer] : q.answer;
      d.options = q.options.map((o) => ({ text: o.text, correct: right.includes(o.letter), suggested: false }));
    } else if (q.type === 'truefalse') d.answer = q.answer ? 'true' : 'false';
    else if (q.type === 'number') {
      d.answer = String(q.answer);
      d.tolerance = q.tolerance === null ? '' : String(q.tolerance);
    } else if (q.type === 'short') d.answer = q.accept.join(' | ');
    else {
      d.modelAnswer = q.modelAnswer;
      d.rubric = q.rubric;
    }
    return d;
  });
}
