import { addDays } from '@all-in-one/applets/planner/contracts';
import { MAX_NOCHE_TRAVEL_RANGE_DAYS } from '@all-in-one/shared/schemas';

/**
 * Travel dates written in plain Persian (PG-049): "از امروز تا ۴ روز دیگه", "۳ تا ۵ روز دیگه", "هفته آینده",
 * "آخر هفته", "پس‌فردا". Worked out here, in code and in Tehran days, so a several-day request never
 * shrinks to one day because of the model.
 */
export interface NocheDateRange {
  /** First day, YYYY-MM-DD. */
  date: string;
  /** Last day when more than one day was asked for. */
  dateTo?: string;
}

const NUMBER_WORDS: Record<string, number> = {
  یک: 1,
  یه: 1,
  دو: 2,
  سه: 3,
  چهار: 4,
  پنج: 5,
  شش: 6,
  شیش: 6,
  هفت: 7,
  هشت: 8,
  نه: 9,
  ده: 10,
};
/** A number of days, as digits or a word, not part of a longer word. */
const NUM = `(?<![\\p{L}\\d])(\\d{1,2}|${Object.keys(NUMBER_WORDS).join('|')})(?![\\p{L}\\d])`;
const LATER = '(?:دیگه|دیگر|بعد|آینده|اینده)';
const DAY_WORD = '(امروز|فردا|پس ?فردا)';
const NEXT = '(?:\\s*ی)?\\s*(?:آینده|اینده|بعد|دیگه|دیگر)';

/** Persian/Arabic digits to ASCII, Arabic letters to Persian, ZWNJ and the hamza mark removed. */
export function normalizeDateText(text: string): string {
  return text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ٔ/g, '')
    .replace(/[‌‏]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function num(value: string): number {
  return NUMBER_WORDS[value] ?? Number.parseInt(value, 10);
}

function dayOffset(word: string | undefined): number {
  if (!word) return 0;
  if (word.startsWith('پس')) return 2;
  return word === 'فردا' ? 1 : 0;
}

/** 0 = Sunday … 6 = Saturday for a Tehran calendar day. */
function weekday(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getUTCDay();
}

const SATURDAY = 6;
const FRIDAY = 5;

function range(today: string, from: number, to: number): NocheDateRange {
  const [a, b] = from <= to ? [from, to] : [to, from];
  const date = addDays(today, a);
  return a === b ? { date } : { date, dateTo: addDays(today, b) };
}

/** Days until the next given weekday; 0 when today is that day. */
function untilWeekday(today: string, target: number): number {
  return (target - weekday(today) + 7) % 7;
}

/**
 * The departure day or days written in the text, or null when the text names none of the
 * known phrases. Explicit Jalali or Gregorian dates are left to the model.
 */
export function parseTravelDates(
  rawText: string,
  today: string,
): NocheDateRange | null {
  const text = normalizeDateText(rawText);
  let m: RegExpMatchArray | null;

  // "۳ تا ۵ روز دیگه"
  m = text.match(
    new RegExp(`${NUM}\\s*(?:تا|الی|-|–)\\s*${NUM}\\s+روز\\s+${LATER}`, 'u'),
  );
  if (m) return range(today, num(m[1]), num(m[2]));

  // "از امروز تا ۴ روز دیگه", "تا ۳ روز آینده", "از فردا تا ۵ روز دیگه"
  m = text.match(
    new RegExp(
      `(?:از\\s+${DAY_WORD}\\s+)?تا\\s+${NUM}\\s+روز\\s+${LATER}`,
      'u',
    ),
  );
  if (m) return range(today, dayOffset(m[1]), num(m[2]));

  // "از امروز تا پس‌فردا"
  m = text.match(new RegExp(`از\\s+${DAY_WORD}\\s+تا\\s+${DAY_WORD}`, 'u'));
  if (m) return range(today, dayOffset(m[1]), dayOffset(m[2]));

  // "آخر هفته" (coming Thursday and Friday), "آخر هفته آینده" (the week after)
  m = text.match(new RegExp(`آخر\\s+هفته(${NEXT})?`, 'u'));
  if (m) {
    const friday = untilWeekday(today, FRIDAY) + (m[1] ? 7 : 0);
    return range(today, Math.max(friday - 1, 0), friday);
  }

  // "هفته آینده" = the next Saturday to Friday
  if (new RegExp(`هفته${NEXT}`, 'u').test(text)) {
    const saturday = untilWeekday(today, SATURDAY) || 7;
    return range(today, saturday, saturday + 6);
  }

  // "این هفته" = today to Friday
  if (/این\s+هفته/.test(text))
    return range(today, 0, untilWeekday(today, FRIDAY));

  // "۴ روز آینده" = the next four days, today included
  m = text.match(new RegExp(`${NUM}\\s+روز\\s+(?:آینده|اینده)`, 'u'));
  if (m) return range(today, 0, Math.max(num(m[1]) - 1, 0));

  // "۴ روز دیگه" = that one day
  m = text.match(new RegExp(`${NUM}\\s+روز\\s+(?:دیگه|دیگر|بعد)`, 'u'));
  if (m) return range(today, num(m[1]), num(m[1]));

  m = text.match(new RegExp(DAY_WORD, 'u'));
  if (m) return range(today, dayOffset(m[1]), dayOffset(m[1]));
  return null;
}

export interface CheckedRange {
  date: string;
  dateTo?: string;
  /** True when the range was longer than the cap and was cut. */
  capped: boolean;
}

/**
 * Orders the two days, refuses the past and anything beyond `maxAhead` days, and cuts a range to
 * MAX_NOCHE_TRAVEL_RANGE_DAYS. Null means the dates cannot be searched.
 */
export function checkTravelRange(
  date: string,
  dateTo: string | undefined,
  today: string,
  maxAhead: number,
): CheckedRange | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(date) || (dateTo !== undefined && !iso.test(dateTo)))
    return null;
  const first = dateTo && dateTo < date ? dateTo : date;
  let last = dateTo && dateTo < date ? date : dateTo;
  if (first < today) return null;
  const furthest = addDays(today, maxAhead);
  if (first > furthest) return null;
  if (last && last > furthest) last = furthest;
  if (!last || last === first) return { date: first, capped: false };
  const cap = addDays(first, MAX_NOCHE_TRAVEL_RANGE_DAYS - 1);
  if (last > cap) return { date: first, dateTo: cap, capped: true };
  return { date: first, dateTo: last, capped: false };
}

/** Every day from `date` to `dateTo`, both included. */
export function daysBetween(date: string, dateTo: string): string[] {
  const days: string[] = [];
  for (let d = date; d <= dateTo; d = addDays(d, 1)) days.push(d);
  return days;
}
