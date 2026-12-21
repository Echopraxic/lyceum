import { z } from 'zod';

// ---------- Shared pieces ----------

/** Local calendar date, YYYY-MM-DD. Dates, not timestamps, so DST can't shift them. */
export const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
/** 0 = Sunday ... 6 = Saturday. */
export const Weekdays = z.array(z.number().int().min(0).max(6)).min(1);

export const Baseline = z.object({
  items: z.array(z.object({ itemId: z.string().min(1), due: LocalDate })),
  finish: LocalDate.nullable(),
});
export type Baseline = z.infer<typeof Baseline>;

const OptionSchema = z.object({ letter: z.string(), text: z.string() });
const QuestionBase = { number: z.number().int().nonnegative(), text: z.string(), points: z.number().positive(), explanation: z.string() };

/** Snapshot of a question at submission time. Mirrors the Question type. */
export const QuestionSnapshot = z.discriminatedUnion('type', [
  z.object({ ...QuestionBase, type: z.literal('choice'), options: z.array(OptionSchema), answer: z.string() }),
  z.object({ ...QuestionBase, type: z.literal('multiple'), options: z.array(OptionSchema), answer: z.array(z.string()) }),
  z.object({ ...QuestionBase, type: z.literal('truefalse'), answer: z.boolean() }),
  z.object({ ...QuestionBase, type: z.literal('number'), answer: z.number(), tolerance: z.number().nullable() }),
  z.object({ ...QuestionBase, type: z.literal('short'), accept: z.array(z.string()) }),
  z.object({ ...QuestionBase, type: z.literal('written'), modelAnswer: z.string(), rubric: z.string() }),
]);
export type QuestionSnapshot = z.infer<typeof QuestionSnapshot>;

/**
 * A learner's answer to one question: a letter, letters, true/false, or text
 * (number answers keep the text as typed; core parses it when grading). null = blank.
 */
export const AnswerValue = z.union([z.string(), z.array(z.string()), z.boolean(), z.null()]);
export type AnswerValue = z.infer<typeof AnswerValue>;

// ---------- Payloads per event type ----------

export const payloadSchemas = {
  course_started: z.object({
    startDate: LocalDate,
    weekdays: Weekdays,
    minutesPerDay: z.number().int().positive(),
    baseline: Baseline,
  }),
  pace_changed: z.object({
    weekdays: Weekdays,
    minutesPerDay: z.number().int().positive(),
    rebaseline: z.boolean().optional(),
    baseline: Baseline.optional(),
  }),
  item_completed: z.object({ itemId: z.string().min(1) }),
  item_reopened: z.object({ itemId: z.string().min(1) }),
  /**
   * Where the learner left a reading. Recorded when they leave or pause it, not on
   * every scroll. `fraction` (0 to 1 of the scroll height) works across screen sizes;
   * `anchor` is the nearest heading above, used first when it still exists; `page` is for PDFs.
   */
  reading_position: z.object({
    itemId: z.string().min(1),
    fraction: z.number().min(0).max(1),
    anchor: z.string().max(300).optional(),
    page: z.number().int().positive().optional(),
  }),
  attempt_submitted: z.object({
    attemptId: z.string().min(1),
    itemId: z.string().min(1),
    /** Category at submission: decides best-attempt vs first-attempt grading. */
    itemType: z.enum(['homework', 'project', 'test', 'final']),
    /** Keys are question numbers as strings. */
    answers: z.record(z.string(), AnswerValue),
    questions: z.array(QuestionSnapshot),
  }),
  written_graded: z.object({
    attemptId: z.string().min(1),
    question: z.number().int().nonnegative(),
    score: z.number().nonnegative(),
    feedback: z.string(),
    source: z.enum(['llm', 'manual']),
  }),
  question_corrected: z.object({
    itemId: z.string().min(1),
    question: z.number().int().nonnegative(),
    /** questionHash() of the question text the correction applies to. */
    hash: z.string().min(1),
    correction: z.discriminatedUnion('action', [
      z.object({ action: z.literal('void') }),
      /** New answer in file syntax ("B", "A, C", "true", "0.154", "a | b"), parsed like an ANSWER line. */
      z.object({ action: z.literal('answer'), answer: z.string().min(1), tolerance: z.string().optional() }),
    ]),
  }),
  course_archived: z.object({}).passthrough(),
  course_restored: z.object({}).passthrough(),
} as const;

export type EventType = keyof typeof payloadSchemas;
export const EVENT_TYPES = Object.keys(payloadSchemas) as EventType[];
export type Payload<T extends EventType> = z.infer<(typeof payloadSchemas)[T]>;

// ---------- Envelope ----------

/**
 * Every device and the server accept any event with a valid envelope, even an
 * unknown type, so devices on different app versions can still sync.
 */
export const EventEnvelope = z.object({
  id: z.string().min(1).max(100),
  deviceId: z.string().min(1).max(100),
  courseId: z.string().min(1).max(200),
  at: z.iso.datetime({ offset: false }),
  type: z.string().min(1).max(60),
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof EventEnvelope>;

export type LyceumEvent = { [T in EventType]: Omit<EventEnvelope, 'type' | 'payload'> & { type: T; payload: Payload<T> } }[EventType];

/** Validate an envelope's payload against its type. Returns null for unknown types or bad payloads. */
export function toKnownEvent(e: EventEnvelope): LyceumEvent | null {
  if (!(e.type in payloadSchemas)) return null;
  const schema = payloadSchemas[e.type as EventType];
  const parsed = schema.safeParse(e.payload);
  if (!parsed.success) return null;
  return { ...e, type: e.type, payload: parsed.data } as LyceumEvent;
}

/** Helper for building events in code and tests. */
export function makeEvent<T extends EventType>(
  type: T,
  fields: { id: string; deviceId: string; courseId: string; at: string },
  payload: Payload<T>,
): LyceumEvent {
  return { ...fields, type, payload } as LyceumEvent;
}
