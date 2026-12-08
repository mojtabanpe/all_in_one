export const TEHRAN_TIME_ZONE = 'Asia/Tehran';

export const PERSIAN_MONTHS = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const;

export const PERSIAN_WEEKDAYS = [
  'شنبه',
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
] as const;

export const PERSIAN_WEEKDAYS_SHORT = [
  'ش',
  'ی',
  'د',
  'س',
  'چ',
  'پ',
  'ج',
] as const;

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

export interface JalaliDate {
  jy: number;
  jm: number;
  jd: number;
}

export interface GregorianDate {
  gy: number;
  gm: number;
  gd: number;
}

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192,
  2262, 2324, 2394, 2456, 3178,
];

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - div(a, b) * b;
}

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const gy = jy + 621;
  let leapJ = -14;
  let jp = JALALI_BREAKS[0];
  let jump = 0;

  for (let i = 1; i < JALALI_BREAKS.length; i += 1) {
    const jm = JALALI_BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;

  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): GregorianDate {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

export function isJalaliLeapYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

export function gregorianToJalali(
  gy: number,
  gm: number,
  gd: number,
): JalaliDate {
  const jdn = g2d(gy, gm, gd);
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;

  if (k >= 0) {
    if (k <= 185) {
      return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }

  return { jy, jm: 7 + div(k, 30), jd: mod(k, 30) + 1 };
}

export function jalaliToGregorian(
  jy: number,
  jm: number,
  jd: number,
): GregorianDate {
  return d2g(j2d(jy, jm, jd));
}

export interface TehranNowParts {
  gy: number;
  gm: number;
  gd: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Saturday ... 6 = Friday */
  weekdayIndex: number;
  isoDate: string;
  jalali: JalaliDate;
  timeLabel: string;
  dateLabel: string;
  weekdayLabel: string;
}

export function getTehranNow(now = new Date()): TehranNowParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TEHRAN_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const read = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');

  const gy = read('year');
  const gm = read('month');
  const gd = read('day');
  const hour = read('hour') % 24;
  const minute = read('minute');
  const second = read('second');

  const utcDay = new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay(); // 0=Sun..6=Sat
  const weekdayIndex = (utcDay + 1) % 7; // 0=Sat..6=Fri
  const jalali = gregorianToJalali(gy, gm, gd);
  const isoDate = `${String(gy).padStart(4, '0')}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
  const timeLabel = toPersianDigits(
    `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  );
  const weekdayLabel = PERSIAN_WEEKDAYS[weekdayIndex];
  const dateLabel = `${toPersianDigits(jalali.jd)} ${PERSIAN_MONTHS[jalali.jm - 1]} ${toPersianDigits(jalali.jy)}`;

  return {
    gy,
    gm,
    gd,
    hour,
    minute,
    second,
    weekdayIndex,
    isoDate,
    jalali,
    timeLabel,
    dateLabel,
    weekdayLabel,
  };
}

export interface CalendarCell {
  day: number | null;
  isToday: boolean;
  isFriday: boolean;
}

export function buildJalaliMonthGrid(
  jy: number,
  jm: number,
  today: JalaliDate,
): CalendarCell[] {
  const firstGreg = jalaliToGregorian(jy, jm, 1);
  const firstUtcDay = new Date(
    Date.UTC(firstGreg.gy, firstGreg.gm - 1, firstGreg.gd),
  ).getUTCDay();
  const offset = (firstUtcDay + 1) % 7; // Saturday = 0
  const daysInMonth = jalaliMonthLength(jy, jm);
  const cells: CalendarCell[] = [];

  for (let i = 0; i < offset; i += 1) {
    cells.push({ day: null, isToday: false, isFriday: i === 6 });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const col = (offset + day - 1) % 7;
    cells.push({
      day,
      isToday: jy === today.jy && jm === today.jm && day === today.jd,
      isFriday: col === 6,
    });
  }

  while (cells.length % 7 !== 0) {
    const col = cells.length % 7;
    cells.push({ day: null, isToday: false, isFriday: col === 6 });
  }

  return cells;
}
