import { scoreAttempt, type AttemptScore } from './grading';
import type { Attempt, CourseState } from './reducer';
import type { ItemType, Weights } from './types';

export type Category = keyof Weights;
export const CATEGORIES: readonly Category[] = ['homework', 'tests', 'projects', 'final'];

/**
 * The category an item counts in. Projects have their own category only when the course
 * gives them a weight; otherwise (and when no weights are given) they count as homework.
 */
export function categoryOf(type: ItemType | Attempt['itemType'] | null, weights?: Weights): Category | null {
  if (type === 'project') return weights?.projects === undefined ? 'homework' : 'projects';
  return type === 'homework' ? 'homework' : type === 'test' ? 'tests' : type === 'final' ? 'final' : null;
}

/** The categories a course's gradebook shows: projects only when WEIGHTS gives them a weight. */
export function shownCategories(weights: Weights): Category[] {
  return CATEGORIES.filter((c) => c !== 'projects' || weights.projects !== undefined);
}

/** Homework and projects count the best attempt; tests and the final count the first. */
export function countsBestAttempt(type: ItemType | Attempt['itemType'] | null): boolean {
  return type === 'homework' || type === 'project';
}

/** Letters on the percent as shown (rounded), so "90%" is never a B. */
export function letterGrade(percent: number): 'A' | 'B' | 'C' | 'D' | 'F' {
  const p = Math.round(percent);
  return p >= 90 ? 'A' : p >= 80 ? 'B' : p >= 70 ? 'C' : p >= 60 ? 'D' : 'F';
}

export function formatGrade(percent: number): string {
  return `${Math.round(percent)}% · ${letterGrade(percent)}`;
}

export interface ScoredAttempt {
  attempt: Attempt;
  score: AttemptScore;
  /** This attempt is the one that counts toward the grade. */
  counting: boolean;
  /** A test or final retake: shown, never counted. */
  practice: boolean;
}

export interface ItemGrade {
  itemId: string;
  /**
   * none: no attempts. pending: the counting attempt waits for written grades.
   * ungraded: every question was removed. graded: counting is set.
   */
  state: 'none' | 'pending' | 'ungraded' | 'graded';
  counting: ScoredAttempt | null;
  /** In time order. */
  attempts: ScoredAttempt[];
}

/**
 * The grade for one homework, project, test or final. Tests and the final count the first attempt
 * (retakes are practice); homework and projects count the best fully graded attempt. The rule comes from
 * the itemType stored with the first attempt, so a later plan edit cannot change it.
 */
export function itemGrade(cs: CourseState | undefined, itemId: string): ItemGrade {
  const list = (cs?.attempts ?? []).filter((a) => a.itemId === itemId);
  if (list.length === 0) return { itemId, state: 'none', counting: null, attempts: [] };
  const firstOnly = !countsBestAttempt(list[0]!.itemType);
  const attempts: ScoredAttempt[] = list.map((attempt, i) => ({
    attempt,
    score: scoreAttempt(attempt, cs),
    counting: false,
    practice: firstOnly && i > 0,
  }));

  let counting: ScoredAttempt | null = null;
  let state: ItemGrade['state'];
  if (firstOnly) {
    const first = attempts[0]!;
    state = first.score.pending ? 'pending' : first.score.percent === null ? 'ungraded' : 'graded';
    if (state === 'graded') counting = first;
  } else {
    for (const a of attempts) {
      if (a.score.pending || a.score.percent === null) continue;
      if (!counting || a.score.percent > counting.score.percent!) counting = a;
    }
    state = counting ? 'graded' : attempts.some((a) => a.score.pending) ? 'pending' : 'ungraded';
  }
  if (counting) counting.counting = true;
  return { itemId, state, counting, attempts };
}

export interface GradedItem {
  id: string;
  type: ItemType | null;
}

export interface CategoryGrade {
  earned: number;
  possible: number;
  percent: number | null;
  weight: number;
}

export interface CourseGrade {
  /** Weighted course grade, 0 to 100, or null when nothing is graded yet. */
  percent: number | null;
  categories: Record<Category, CategoryGrade>;
  items: Record<string, ItemGrade>;
  /** Items whose counting attempt waits for written grades. */
  pending: number;
}

/**
 * Course grade: weighted average of the categories, items pooled by points within a category,
 * categories with nothing graded left out and the rest rescaled. Only items in the current plan
 * count. If every graded category has weight 0, all graded points are pooled instead.
 */
export function courseGrade(items: readonly GradedItem[], cs: CourseState | undefined, weights: Weights): CourseGrade {
  const categories = Object.fromEntries(CATEGORIES.map((c) => [c, { earned: 0, possible: 0, percent: null, weight: weights[c] ?? 0 }])) as Record<
    Category,
    CategoryGrade
  >;
  const grades: Record<string, ItemGrade> = {};
  let pending = 0;
  for (const item of items) {
    if (!categoryOf(item.type, weights)) continue;
    const g = itemGrade(cs, item.id);
    grades[item.id] = g;
    if (g.state === 'pending') pending++;
    if (!g.counting) continue;
    const cat = categoryOf(g.attempts[0]!.attempt.itemType, weights)!;
    categories[cat].earned += g.counting.score.earned;
    categories[cat].possible += g.counting.score.possible;
  }
  let weighted = 0;
  let totalWeight = 0;
  let earned = 0;
  let possible = 0;
  for (const c of CATEGORIES) {
    const cat = categories[c];
    if (cat.possible <= 0) continue;
    cat.percent = (cat.earned / cat.possible) * 100;
    weighted += cat.weight * cat.percent;
    totalWeight += cat.weight;
    earned += cat.earned;
    possible += cat.possible;
  }
  const percent = possible === 0 ? null : totalWeight > 0 ? weighted / totalWeight : (earned / possible) * 100;
  return { percent, categories, items: grades, pending };
}
