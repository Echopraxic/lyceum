import { toKnownEvent, type AnswerValue, type Baseline, type EventEnvelope, type Payload } from './events';

export interface Attempt {
  attemptId: string;
  itemId: string;
  itemType: Payload<'attempt_submitted'>['itemType'];
  at: string;
  deviceId: string;
  answers: Record<string, AnswerValue>;
  questions: Payload<'attempt_submitted'>['questions'];
}

export interface WrittenGrade {
  score: number;
  feedback: string;
  source: 'llm' | 'manual';
  at: string;
}

export interface Correction {
  itemId: string;
  question: number;
  hash: string;
  correction: Payload<'question_corrected'>['correction'];
  at: string;
}

export interface Pace {
  /** Local date the course started; null if pace was set without a course_started event. */
  startDate: string | null;
  weekdays: number[];
  minutesPerDay: number;
}

export interface ReadingPosition {
  fraction: number;
  anchor: string | null;
  page: number | null;
  at: string;
}

export interface CourseState {
  courseId: string;
  /** Pace settings; null until the course is started. */
  pace: Pace | null;
  baseline: Baseline | null;
  /** Item ID -> done. Only items with events appear. */
  completed: Record<string, boolean>;
  /** Item ID -> when it last went from not done to done. */
  completedAt: Record<string, string>;
  /** Item ID -> where the learner left it (latest event wins). */
  positions: Record<string, ReadingPosition>;
  /** In event order (by at, then id). */
  attempts: Attempt[];
  /** attemptId -> question number -> latest grade. */
  writtenGrades: Record<string, Record<string, WrittenGrade>>;
  /** `${itemId}|${question}|${hash}` -> latest correction. */
  corrections: Record<string, Correction>;
  archived: boolean;
}

export interface State {
  courses: Record<string, CourseState>;
  /** Number of distinct events applied. */
  applied: number;
  /** Events skipped because their type is unknown or payload invalid (e.g. from a newer app version). */
  skipped: number;
}

/** Total order on events: by time, then ID, then content so even duplicate IDs are deterministic. */
export function compareEvents(a: EventEnvelope, b: EventEnvelope): number {
  const ta = Date.parse(a.at);
  const tb = Date.parse(b.at);
  if (ta !== tb) return ta - tb;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  return ja < jb ? -1 : ja > jb ? 1 : 0;
}

export function correctionKey(itemId: string, question: number, hash: string): string {
  return `${itemId}|${question}|${hash}`;
}

function emptyCourse(courseId: string): CourseState {
  return { courseId, pace: null, baseline: null, completed: {}, completedAt: {}, positions: {}, attempts: [], writtenGrades: {}, corrections: {}, archived: false };
}

/**
 * Current state from events in any arrival order. Events are sorted by (at, id),
 * duplicates by ID are dropped, and for conflicting settings the later event wins.
 */
export function reduce(events: readonly EventEnvelope[]): State {
  const sorted = [...events].sort(compareEvents);
  const state: State = { courses: {}, applied: 0, skipped: 0 };
  const seen = new Set<string>();
  const seenAttempts = new Set<string>();

  for (const raw of sorted) {
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    const e = toKnownEvent(raw);
    if (!e) {
      state.skipped++;
      continue;
    }
    state.applied++;
    const c = (state.courses[e.courseId] ??= emptyCourse(e.courseId));
    switch (e.type) {
      case 'course_started':
        c.pace = { startDate: e.payload.startDate, weekdays: [...e.payload.weekdays].sort((a, b) => a - b), minutesPerDay: e.payload.minutesPerDay };
        c.baseline = e.payload.baseline;
        break;
      case 'pace_changed':
        c.pace = {
          startDate: c.pace?.startDate ?? null,
          weekdays: [...e.payload.weekdays].sort((a, b) => a - b),
          minutesPerDay: e.payload.minutesPerDay,
        };
        if (e.payload.rebaseline && e.payload.baseline) c.baseline = e.payload.baseline;
        break;
      case 'item_completed':
        if (!c.completed[e.payload.itemId]) c.completedAt[e.payload.itemId] = e.at;
        c.completed[e.payload.itemId] = true;
        break;
      case 'item_reopened':
        delete c.completedAt[e.payload.itemId];
        c.completed[e.payload.itemId] = false;
        break;
      case 'reading_position':
        c.positions[e.payload.itemId] = { fraction: e.payload.fraction, anchor: e.payload.anchor ?? null, page: e.payload.page ?? null, at: e.at };
        break;
      case 'attempt_submitted':
        if (seenAttempts.has(e.payload.attemptId)) break;
        seenAttempts.add(e.payload.attemptId);
        c.attempts.push({
          attemptId: e.payload.attemptId,
          itemId: e.payload.itemId,
          itemType: e.payload.itemType,
          at: e.at,
          deviceId: e.deviceId,
          answers: e.payload.answers,
          questions: e.payload.questions,
        });
        // A retake of a finished item doesn't move its completion date.
        if (!c.completed[e.payload.itemId]) c.completedAt[e.payload.itemId] = e.at;
        c.completed[e.payload.itemId] = true;
        break;
      case 'written_graded':
        (c.writtenGrades[e.payload.attemptId] ??= {})[String(e.payload.question)] = {
          score: e.payload.score,
          feedback: e.payload.feedback,
          source: e.payload.source,
          at: e.at,
        };
        break;
      case 'question_corrected':
        c.corrections[correctionKey(e.payload.itemId, e.payload.question, e.payload.hash)] = {
          itemId: e.payload.itemId,
          question: e.payload.question,
          hash: e.payload.hash,
          correction: e.payload.correction,
          at: e.at,
        };
        break;
      case 'course_archived':
        c.archived = true;
        break;
      case 'course_restored':
        c.archived = false;
        break;
    }
  }
  return state;
}
