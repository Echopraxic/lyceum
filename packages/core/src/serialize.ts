// Writes parsed structures back to the labeled-line format. Labels are canonical
// uppercase and every question gets an explicit TYPE, so parse -> serialize -> parse is stable.

import type { Assessment, CoursePlan, Question, Reading } from './types';

function line(label: string, value: string): string {
  return value === '' ? `${label}:` : `${label}: ${value}`;
}

export function formatWeights(w: CoursePlan['weights']): string {
  return `homework ${w.homework}, tests ${w.tests}, ${w.projects === undefined ? '' : `projects ${w.projects}, `}final ${w.final}`;
}

export function serializePlan(plan: CoursePlan): string {
  const out: string[] = [];
  if (plan.title) out.push(line('COURSE', plan.title));
  if (plan.description) out.push(line('DESCRIPTION', plan.description));
  if (plan.level) out.push(line('LEVEL', plan.level));
  out.push(line('WEIGHTS', formatWeights(plan.weights)));
  for (const m of plan.modules) {
    out.push('', line(`MODULE ${m.number}`, m.title));
    if (m.goal) out.push(line('GOAL', m.goal));
    for (const it of m.items) {
      out.push('', line('ITEM', it.id), line('TITLE', it.title));
      if (it.type) out.push(line('TYPE', it.type));
      out.push(line('MINUTES', String(it.minutes)), line('FILE', it.file));
    }
  }
  return out.join('\n') + '\n';
}

export function formatAnswer(q: Question): string {
  switch (q.type) {
    case 'choice':
      return q.answer;
    case 'multiple':
      return q.answer.join(', ');
    case 'truefalse':
      return q.answer ? 'true' : 'false';
    case 'number':
      return String(q.answer);
    case 'short':
      return q.accept.join(' | ');
    case 'written':
      return '';
  }
}

export function serializeQuestion(q: Question): string[] {
  const out = [line(`QUESTION ${q.number}`, q.text), line('TYPE', q.type), line('POINTS', String(q.points))];
  if (q.type === 'choice' || q.type === 'multiple') {
    for (const o of q.options) out.push(line(`OPTION ${o.letter}`, o.text));
  }
  if (q.type === 'short') out.push(line('ACCEPT', formatAnswer(q)));
  else if (q.type !== 'written') out.push(line('ANSWER', formatAnswer(q)));
  if (q.type === 'number' && q.tolerance !== null) out.push(line('TOLERANCE', String(q.tolerance)));
  if (q.explanation) out.push(line('EXPLANATION', q.explanation));
  if (q.type === 'written') {
    if (q.modelAnswer) out.push(line('MODEL ANSWER', q.modelAnswer));
    if (q.rubric) out.push(line('RUBRIC', q.rubric));
  }
  return out;
}

export function serializeAssessment(a: Assessment): string {
  const out: string[] = [];
  if (a.kind) out.push(line(a.kind.toUpperCase(), a.title), '');
  for (const q of a.questions) out.push(...serializeQuestion(q), '');
  return out.join('\n').replace(/\n+$/, '') + '\n';
}

export function serializeReading(r: Reading): string {
  const out: string[] = [];
  for (const b of r.blocks) {
    if (b.type === 'heading') out.push('', line('HEADING', b.text));
    else if (b.type === 'paragraph') out.push(b.text);
    else out.push(`CODE:${b.lang ? ' ' + b.lang : ''}`, ...b.code.split('\n'), 'END CODE');
  }
  for (const s of r.sources) {
    out.push('', line('SOURCE', s.title));
    if (s.authors) out.push(line('AUTHORS', s.authors));
    if (s.year) out.push(line('YEAR', s.year));
    if (s.link) out.push(line('LINK', s.link));
  }
  return out.join('\n').replace(/^\n+/, '') + '\n';
}
