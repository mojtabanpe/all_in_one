import type { ExtensionHabitItem } from './api';
import { toPersianDigits } from './jalali';

/** Matches `checkinSchema` in planner contracts (`0..1000`, `0` clears the day). */
export const HABIT_MAX_VALUE = 1000;

export function isCountableHabit(
  habit: Pick<ExtensionHabitItem, 'goal'>,
): boolean {
  return habit.goal > 1;
}

export function nextHabitValue(
  habit: Pick<ExtensionHabitItem, 'goal' | 'todayValue' | 'completedToday'>,
  delta?: -1 | 1,
): number {
  if (isCountableHabit(habit) && delta !== undefined) {
    const current = Number.isFinite(habit.todayValue) ? habit.todayValue : 0;
    return Math.min(HABIT_MAX_VALUE, Math.max(0, Math.round(current + delta)));
  }
  return habit.completedToday ? 0 : Math.max(1, Math.round(habit.goal || 1));
}

export function formatHabitProgress(
  habit: Pick<ExtensionHabitItem, 'goal' | 'unit' | 'todayValue'>,
): string {
  const base = `${toPersianDigits(habit.todayValue)} از ${toPersianDigits(habit.goal)}`;
  const unit = habit.unit?.trim();
  return unit ? `${base} ${unit}` : base;
}
