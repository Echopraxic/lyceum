import { categoryOf, type CourseItem, type ItemType } from '@lyceum/core';

/** Items that count toward progress: everything the plan gave a usable TYPE. */
export const isTracked = (item: CourseItem): boolean => item.type !== null;

export const isAssessment = (item: CourseItem): boolean => categoryOf(item.type) !== null;

const LABELS: Record<ItemType, string> = { reading: 'Reading', homework: 'Homework', project: 'Project', test: 'Test', final: 'Final exam' };

export function typeLabel(type: ItemType | null): string {
  return type ? LABELS[type] : 'Item';
}

export function itemProblem(item: CourseItem): string | null {
  if (item.status === 'missing') return 'File missing';
  if (item.status === 'review') return 'Needs fixing';
  return null;
}
