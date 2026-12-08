import {
  formatHabitProgress,
  HABIT_MAX_VALUE,
  isCountableHabit,
  nextHabitValue,
} from './habits';

describe('countable habits helpers', () => {
  it('distinguishes countable habits (goal > 1) from simple check habits', () => {
    expect(isCountableHabit({ goal: 1 })).toBe(false);
    expect(isCountableHabit({ goal: 2 })).toBe(true);
    expect(isCountableHabit({ goal: 8 })).toBe(true);
  });

  it('increments and decrements countable habits within [0, 1000] bounds', () => {
    const base = { goal: 8, todayValue: 2, completedToday: false };
    expect(nextHabitValue(base, 1)).toBe(3);
    expect(nextHabitValue(base, -1)).toBe(1);
    expect(
      nextHabitValue({ goal: 8, todayValue: 0, completedToday: false }, -1),
    ).toBe(0);
    expect(
      nextHabitValue({ goal: 8, todayValue: 7, completedToday: false }, 1),
    ).toBe(8);
    expect(
      nextHabitValue(
        { goal: 8, todayValue: HABIT_MAX_VALUE, completedToday: true },
        1,
      ),
    ).toBe(HABIT_MAX_VALUE);
  });

  it('keeps quick toggle behavior for non-countable habits', () => {
    expect(
      nextHabitValue({ goal: 1, todayValue: 0, completedToday: false }),
    ).toBe(1);
    expect(
      nextHabitValue({ goal: 1, todayValue: 1, completedToday: true }),
    ).toBe(0);
  });

  it('formats daily progress in Persian digits with optional unit', () => {
    expect(formatHabitProgress({ goal: 8, unit: 'لیوان', todayValue: 3 })).toBe(
      '۳ از ۸ لیوان',
    );
    expect(formatHabitProgress({ goal: 5, unit: '', todayValue: 5 })).toBe(
      '۵ از ۵',
    );
  });
});
