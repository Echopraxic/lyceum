import type { Course, CourseItem } from './course';
import type { CourseState } from './reducer';

/** Which items a screen shows. M2 shows readings only; later milestones widen it. */
export type ItemFilter = (item: CourseItem) => boolean;

const all: ItemFilter = () => true;

export function isDone(state: CourseState | undefined, itemId: string): boolean {
  return state?.completed[itemId] === true;
}

/**
 * The first item, in course order, that is not done. Stand-in for "Next up"
 * until pacing (M4) gives items due dates.
 */
export function nextUnfinished(course: Course, state: CourseState | undefined, include: ItemFilter = all): CourseItem | null {
  return course.items.find((it) => include(it) && !isDone(state, it.id)) ?? null;
}

/** Done and total counts over the items in the current plan. */
export function courseProgress(course: Course, state: CourseState | undefined, include: ItemFilter = all): { done: number; total: number } {
  const items = course.items.filter(include);
  return { done: items.filter((it) => isDone(state, it.id)).length, total: items.length };
}
