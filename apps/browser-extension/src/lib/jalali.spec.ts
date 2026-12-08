import {
  buildJalaliMonthGrid,
  getTehranNow,
  gregorianToJalali,
  isJalaliLeapYear,
  jalaliMonthLength,
  jalaliToGregorian,
  toPersianDigits,
} from './jalali';

describe('jalali calendar utilities', () => {
  it('converts Gregorian dates to accurate Solar Hijri (Jalali) dates', () => {
    expect(gregorianToJalali(2026, 3, 21)).toEqual({ jy: 1405, jm: 1, jd: 1 });
    expect(gregorianToJalali(2026, 12, 8)).toEqual({ jy: 1405, jm: 9, jd: 17 });
    expect(gregorianToJalali(2025, 3, 20)).toEqual({
      jy: 1403,
      jm: 12,
      jd: 30,
    });
  });

  it('round-trips Jalali to Gregorian accurately', () => {
    const greg = jalaliToGregorian(1405, 9, 17);
    expect(greg).toEqual({ gy: 2026, gm: 12, gd: 8 });
  });

  it('handles Jalali leap years and month lengths', () => {
    expect(isJalaliLeapYear(1403)).toBe(true);
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(isJalaliLeapYear(1404)).toBe(false);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(jalaliMonthLength(1405, 1)).toBe(31);
    expect(jalaliMonthLength(1405, 9)).toBe(30);
  });

  it('formats Tehran date/time with Persian digits', () => {
    const parts = getTehranNow(new Date('2026-12-08T11:30:00Z'));
    expect(parts.isoDate).toBe('2026-12-08');
    expect(parts.jalali).toEqual({ jy: 1405, jm: 9, jd: 17 });
    expect(parts.timeLabel).toBe('۱۵:۰۰');
    expect(parts.dateLabel).toBe('۱۷ آذر ۱۴۰۵');
    expect(toPersianDigits('2026-12-08')).toBe('۲۰۲۶-۱۲-۰۸');
  });

  it('builds a Saturday-first monthly calendar grid highlighting today', () => {
    const cells = buildJalaliMonthGrid(1405, 9, { jy: 1405, jm: 9, jd: 17 });
    expect(cells.length % 7).toBe(0);
    const todayCells = cells.filter((c) => c.isToday);
    expect(todayCells).toHaveLength(1);
    expect(todayCells[0].day).toBe(17);
    const dayNumbers = cells.filter((c) => c.day !== null).map((c) => c.day);
    expect(dayNumbers[0]).toBe(1);
    expect(dayNumbers[dayNumbers.length - 1]).toBe(30);
  });
});
