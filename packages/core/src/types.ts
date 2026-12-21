export type ItemType = 'reading' | 'homework' | 'project' | 'test' | 'final';
export type AssessmentKind = 'homework' | 'project' | 'test' | 'final';
export type QuestionType = 'choice' | 'multiple' | 'truefalse' | 'number' | 'short' | 'written';

export interface Issue {
  /** File name without folder, e.g. "m1-test" or "course-plan". */
  file: string;
  /** Question number, when the issue is about one question. */
  question?: number;
  /** 1-based source line, when known. */
  line?: number;
  severity: 'error' | 'warning';
  message: string;
}

export interface Weights {
  homework: number;
  tests: number;
  final: number;
  /** Absent when WEIGHTS gives no projects weight: project items then count as homework. */
  projects?: number;
}

export interface PlanItem {
  id: string;
  title: string;
  /** null when the plan gave no usable TYPE (an error is reported). */
  type: ItemType | null;
  minutes: number;
  /** File reference as written, without folder. Defaults to the item ID. */
  file: string;
}

export interface Module {
  number: number;
  title: string;
  goal: string;
  items: PlanItem[];
}

export interface CoursePlan {
  title: string;
  description: string;
  level: string;
  weights: Weights;
  modules: Module[];
}

export interface Option {
  letter: string;
  text: string;
}

interface QuestionBase {
  number: number;
  /** Rich text: lines, LaTeX between $ or $$, CODE: ... END CODE blocks. */
  text: string;
  points: number;
  explanation: string;
}

export type Question =
  | (QuestionBase & { type: 'choice'; options: Option[]; answer: string })
  | (QuestionBase & { type: 'multiple'; options: Option[]; answer: string[] })
  | (QuestionBase & { type: 'truefalse'; answer: boolean })
  | (QuestionBase & { type: 'number'; answer: number; tolerance: number | null })
  | (QuestionBase & { type: 'short'; accept: string[] })
  | (QuestionBase & { type: 'written'; modelAnswer: string; rubric: string });

export interface Assessment {
  /** From the file's first line; null when the file has no TEST:/HOMEWORK:/FINAL: line. */
  kind: AssessmentKind | null;
  title: string;
  questions: Question[];
}

export interface Source {
  title: string;
  authors: string;
  year: string;
  link: string;
}

export type ReadingBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; lang: string; code: string };

export interface Reading {
  /** True when the file uses HEADING, CODE or SOURCE labels. */
  templated: boolean;
  blocks: ReadingBlock[];
  sources: Source[];
}

export interface Parsed<T> {
  value: T;
  issues: Issue[];
}
