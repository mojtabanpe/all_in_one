import { MAX_NOCHE_DIVAR_PRICE_TOMAN } from '@all-in-one/shared/schemas';

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

const UNIT_MULTIPLIER: Record<string, number> = {
  میلیارد: 1_000_000_000,
  ملیارد: 1_000_000_000,
  میلیون: 1_000_000,
  ملیون: 1_000_000,
  هزار: 1_000,
  تومان: 1,
  تومن: 1,
};

const UNIT_PATTERN = '(?:میلیارد|ملیارد|میلیون|ملیون|هزار|تومان|تومن)';
const NUM_PATTERN = '(\\d+(?:[.,]\\d+)?)';

const RANGE_PATTERNS = [
  new RegExp(
    `(?:از|بین)\\s*${NUM_PATTERN}\\s*(${UNIT_PATTERN})?\\s*(?:تا|الی|و|[-–—])\\s*${NUM_PATTERN}\\s*(${UNIT_PATTERN})(?:\\s*(?:تومان|تومن))?`,
    'g',
  ),
  new RegExp(
    `${NUM_PATTERN}\\s*(${UNIT_PATTERN})?\\s*(?:تا|الی|[-–—])\\s*${NUM_PATTERN}\\s*(${UNIT_PATTERN})(?:\\s*(?:تومان|تومن))?`,
    'g',
  ),
];

const FLOOR_PATTERNS = [
  new RegExp(
    `(?:کف(?:\\s*قیمت)?|حداقل|بالاتر\\s*از|بالای|بیشتر\\s*از|شروع\\s*از|از)\\s*${NUM_PATTERN}\\s*(${UNIT_PATTERN})(?:\\s*(?:تومان|تومن))?`,
    'g',
  ),
  new RegExp(
    `${NUM_PATTERN}\\s*(${UNIT_PATTERN})(?:\\s*(?:تومان|تومن))?\\s*(?:به\\s*بالا|به\\s*بعد)`,
    'g',
  ),
];

const CEILING_PATTERNS = [
  new RegExp(
    `(?:تا\\s*سقف(?:\\s*قیمت)?|سقف(?:\\s*قیمت)?|حداکثر|تا\\s*نهایت|نهایتاً|نهایتا|کمتر\\s*از|زیر|تا)\\s*${NUM_PATTERN}\\s*(${UNIT_PATTERN})(?:\\s*(?:تومان|تومن))?`,
    'g',
  ),
  new RegExp(
    `${NUM_PATTERN}\\s*(${UNIT_PATTERN})(?:\\s*(?:تومان|تومن))?\\s*(?:به\\s*پایین|کمتر)`,
    'g',
  ),
];

const LAPTOP_CATEGORY =
  /لپ[\s‌-]*تاپ|لپتاپ|نوت[\s‌-]*بوک|laptop|notebook|macbook|مک[\s‌-]*بوک/i;
const PHONE_CATEGORY =
  /گوشی|موبایل|تلفن\s*همراه|\bphone\b|\bsmartphone\b|آیفون|\biphone\b/i;

const GAMING_INTENT =
  /(?:^|[\s،,.;:()«»])(?:گیم(?:ینگ|ر)?|بازی|gaming|gamer|رندر(?:ینگ)?|سه[\s‌-]*بعدی)(?:$|[\s،,.;:()«»]|ها|های|هم)/i;

const DISCRETE_GPU_INTENT =
  /گرافیک(?:\s*(?:مجزا|خوب|قوی|اختصاصی|حرفه[\s‌-]*ای|بالا|مهم))?|کارت\s*گرافیک|\bgpu\b|\brtx\b|\bgtx\b|\bradeon\b|\bgeforce\b|\bvga\b/i;

const APPLE_INTENT =
  /اپل|مک[\s‌-]*بوک|\bmacbook\b|\bapple\b|آیفون|\biphone\b|آیپد|\bipad\b/i;

const VALID_RAM_GB = new Set([4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128]);

const DISCRETE_GPU_STRONG =
  /\b(?:rtx|gtx)\s*\d{3,4}(?:\s*ti|\s*super)?\b|\bradeon\s*rx\s*\d{3,4}[msx]?\b|\brx\s*[567]\d{3}[msx]?\b|\bintel\s*arc\s*a\d{3}\b|\brtx\s*a\d{3,4}\b|\bquadro\b|\bgeforce\b|گرافیک\s*(?:مجزا|اختصاصی)/i;

const GAMING_LAPTOP_FAMILY =
  /\b(?:rog|strix|zephyrus|scar|tuf(?:\s*gaming)?|victus|omen|loq|legion|nitro(?:\s*5|\s*16|\s*v)?|predator|helios|triton|katana|cyborg|sword|crosshair|raider|stealth|pulse|vector|thin\s*(?:gf|15|a15)|gf6\d|gl6\d|gp\d{2}|ge\d{2}|aorus|alienware|razer\s*blade|thunderobot|machenike|colorful\s*evol|gaming)\b|گیمینگ/i;

const HIGH_REFRESH_DISPLAY =
  /\b(?:120|144|165|180|240|300|360)\s*(?:hz|هرتز)\b/i;

const APPLE_LAPTOP =
  /macbook|مک[\s‌-]*بوک|\bapple\s*m[1-5]\b|\ba18\s*pro\b|\bmac\s*os\b|مک\s*او\s*اس/i;

const OFFICE_LAPTOP_LINE =
  /vivobook|ویووبوک|zenbook|ذن[\s‌-]*بوک|omnibook|آمنی[\s‌-]*بوک|ideapad\s*(?:1|3|5|slim|flex)|آیدیاپد\s*(?:1|3|5|اسلیم)|thinkpad\s*(?:x1|e1[456]|l1[456]|t1[456])|surface\s*(?:laptop|go|pro)|سرفیس|chromebook|کروم[\s‌-]*بوک|vostro|وسترو|latitude|لتیتیود|inspiron|اینسپایرون|aspire\s*lite|expertbook|probook|elitebook|matebook|magicbook|yoga\s*slim|modern\s*1[45]|prestige\s*1[34]|\bgram\b|\benvy\b|pavilion\s*aero|swift\s*go|15-fd|dc15250/i;

const WEAK_CPU =
  /core\s*i3|\bi3[-\s]\d|core\s*3[-\s]|ryzen\s*3|celeron|سلرون|pentium|پنتیوم|\bn[123]0\d\b|athlon|7520u|7320u/i;

export interface ExtractedPriceRange {
  minPriceToman?: number;
  maxPriceToman?: number;
  /** Cleaned text with matched price phrases removed. */
  remainder: string;
}

export interface NocheProductAttributes {
  category?: 'laptop' | 'phone';
  gaming?: boolean;
  discreteGpu?: boolean;
  minRamGb?: number;
  wantsApple?: boolean;
}

/** Converts Persian/Arabic digits and common separator/letter variants for deterministic parsing. */
export function normalizeSearchText(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String(FA_DIGITS.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String(AR_DIGITS.indexOf(digit)))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/٫/g, '.')
    .replace(/٬/g, '');
}

function toToman(
  rawNumber: string,
  unit: string | undefined,
): number | undefined {
  const numeric = Number(rawNumber.replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  const multiplier = unit ? UNIT_MULTIPLIER[unit] : undefined;
  if (!multiplier) return undefined;
  const value = Math.round(numeric * multiplier);
  if (unit === 'تومان' || unit === 'تومن') {
    return value >= 1_000 && value <= MAX_NOCHE_DIVAR_PRICE_TOMAN
      ? value
      : undefined;
  }
  return value > 0 && value <= MAX_NOCHE_DIVAR_PRICE_TOMAN ? value : undefined;
}

/**
 * Extracts floor, ceiling, or range Toman prices from natural Persian/English prompts
 * (e.g. «تا سقف ۲۵۰ میلیون ... و کف قیمت ۱۵۰ میلیون», «از ۱۵۰ تا ۲۵۰ میلیون», «کف ۱۵۰ میلیون»).
 */
export function extractPriceRange(text: string): ExtractedPriceRange {
  const normalized = normalizeSearchText(text);
  const chars = [...normalized];
  let minPriceToman: number | undefined;
  let maxPriceToman: number | undefined;

  const mask = (start: number, length: number) => {
    for (let i = start; i < start + length && i < chars.length; i++) {
      chars[i] = ' ';
    }
  };

  const scan = () => chars.join('');

  for (const pattern of RANGE_PATTERNS) {
    pattern.lastIndex = 0;
    const source = scan();
    for (const match of source.matchAll(pattern)) {
      const [full, n1, u1, n2, u2] = match;
      const start = match.index ?? -1;
      if (start < 0) continue;
      const first = toToman(n1, u1 || u2);
      const second = toToman(n2, u2);
      if (first !== undefined && second !== undefined) {
        minPriceToman = Math.min(first, second);
        maxPriceToman = Math.max(first, second);
        mask(start, full.length);
      }
    }
  }

  for (const pattern of FLOOR_PATTERNS) {
    pattern.lastIndex = 0;
    const source = scan();
    for (const match of source.matchAll(pattern)) {
      const [full, num, unit] = match;
      const start = match.index ?? -1;
      if (start < 0) continue;
      const value = toToman(num, unit);
      if (value !== undefined) {
        minPriceToman = value;
        mask(start, full.length);
      }
    }
  }

  for (const pattern of CEILING_PATTERNS) {
    pattern.lastIndex = 0;
    const source = scan();
    for (const match of source.matchAll(pattern)) {
      const [full, num, unit] = match;
      const start = match.index ?? -1;
      if (start < 0) continue;
      const value = toToman(num, unit);
      if (value !== undefined) {
        maxPriceToman = value;
        mask(start, full.length);
      }
    }
  }

  if (
    minPriceToman !== undefined &&
    maxPriceToman !== undefined &&
    minPriceToman > maxPriceToman
  ) {
    [minPriceToman, maxPriceToman] = [maxPriceToman, minPriceToman];
  }

  const remainder = scan().replace(/\s+/g, ' ').trim();
  return {
    ...(minPriceToman !== undefined ? { minPriceToman } : {}),
    ...(maxPriceToman !== undefined ? { maxPriceToman } : {}),
    remainder,
  };
}

/** Extracts user-requested product attributes (category, gaming/GPU need, minimum RAM, Apple preference). */
export function extractProductAttributes(text: string): NocheProductAttributes {
  const normalized = normalizeSearchText(text);
  const attrs: NocheProductAttributes = {};

  if (LAPTOP_CATEGORY.test(normalized)) attrs.category = 'laptop';
  else if (PHONE_CATEGORY.test(normalized)) attrs.category = 'phone';

  if (GAMING_INTENT.test(normalized)) {
    attrs.gaming = true;
    attrs.discreteGpu = true;
  } else if (DISCRETE_GPU_INTENT.test(normalized)) {
    attrs.discreteGpu = true;
  }

  if (APPLE_INTENT.test(normalized)) attrs.wantsApple = true;

  const ramMatch =
    normalized.match(/رم\s*(?:حداقل\s*)?(\d{1,3})\s*(?:گیگ(?:ابایت)?|gb)?/i) ??
    normalized.match(/\b(\d{1,3})\s*(?:gb|گیگ(?:ابایت)?)\s*(?:رم|ram)\b/i);
  if (ramMatch) {
    const gb = Number(ramMatch[1]);
    if (VALID_RAM_GB.has(gb)) attrs.minRamGb = gb;
  }

  return attrs;
}

export function hasProductAttributes(
  attrs: NocheProductAttributes | undefined,
): boolean {
  if (!attrs) return false;
  return Boolean(attrs.gaming || attrs.discreteGpu || attrs.minRamGb);
}

/** Builds a clean store search query from conversational text and extracted attributes. */
export function cleanProductQuery(
  textWithoutPrice: string,
  attrs: NocheProductAttributes,
): string {
  const cleaned = normalizeSearchText(textWithoutPrice)
    .replace(/دیجی[\s‌-]*کالا|دیجیکالا|ترب/g, ' ')
    .replace(
      /که\s*بتونم|ک\s*بتونم|بتونم\s*باهاش|باهاش|انجام\s*بدم|بازی\s*هم|بازی\s*کردن|مناسب\s*بازی|برای\s*بازی|مناسب\s*گیم|برای\s*گیم|گرافیک\s*(?:مجزا|قوی|خوب|مهم|مهمه|اختصاصی)|می\s*‌?خوام|میخوام|لطفاً|لطفا|بگرد|پیدا\s*کن|پیشنهاد\s*بده|نشون\s*بده|بهم\s*بگو/g,
      ' ',
    )
    .replace(/لپ[\s‌-]*تاپ|لپتاپ/g, 'لپ تاپ')
    .replace(/نوت[\s‌-]*بوک/g, 'لپ تاپ')
    .replace(/گیم\b/g, 'گیمینگ')
    .replace(
      /(?:^|\s)(?:یه|یک|ی|از|تو|در|با|و|ک|که|هم|تا|واسه|برای|رو|را|میشه|می‌شه|قیمت|تومان|تومن)(?=\s|$)/g,
      ' ',
    )
    .replace(/[،,.;:!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  let query =
    cleaned.length >= 2 ? cleaned : textWithoutPrice.trim().slice(0, 120);

  if (
    attrs.category === 'laptop' &&
    (attrs.gaming || attrs.discreteGpu) &&
    !/گیمینگ|gaming|rtx|gtx|rog|tuf|victus|loq|legion|nitro|omen|katana/i.test(
      query,
    )
  ) {
    query = `${query} گیمینگ`.trim().slice(0, 120);
  }

  return query;
}

/** Human-readable Persian summary of the active attribute filters. */
export function attributeSummaryFa(attrs: NocheProductAttributes): string {
  const parts: string[] = [];
  if (attrs.category === 'laptop' && (attrs.gaming || attrs.discreteGpu)) {
    parts.push('گیمینگ با گرافیک مجزا یا مناسب بازی');
  } else if (attrs.discreteGpu) {
    parts.push('دارای گرافیک مجزا');
  } else if (attrs.gaming) {
    parts.push('مناسب گیمینگ');
  }
  if (attrs.minRamGb) {
    parts.push(`رم حداقل ${attrs.minRamGb.toLocaleString('fa-IR')} گیگابایت`);
  }
  return parts.join(' و ');
}

function parseRamGbFromTitle(title: string): number | undefined {
  const normalized = normalizeSearchText(title);
  const patterns = [
    /\b(\d{1,3})\s*(?:gb|گیگ(?:ابایت)?)\s*(?:رم|ram|ddr\d|lpddr\d)/i,
    /رم\s*(?:ddr\d|lpddr\d)?\s*(?:با\s*ظرفیت\s*)?(\d{1,3})\s*(?:gb|گیگ(?:ابایت)?)?/i,
  ];
  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const gb = Number(match[1]);
    if (VALID_RAM_GB.has(gb)) return gb;
  }
  return undefined;
}

export interface AttributeMatch {
  matches: boolean;
  score: number;
}

/** Checks whether a product title satisfies the requested attributes and assigns a relevance score. */
export function evaluateProductAttributes(
  item: { title: string },
  attrs: NocheProductAttributes,
): AttributeMatch {
  const title = normalizeSearchText(item.title);
  let score = 0;

  if (attrs.minRamGb !== undefined) {
    const detectedRam = parseRamGbFromTitle(title);
    if (detectedRam !== undefined) {
      if (detectedRam < attrs.minRamGb) {
        return { matches: false, score: -100 };
      }
      score += 4;
    }
  }

  if (attrs.category === 'laptop' && (attrs.gaming || attrs.discreteGpu)) {
    if (!attrs.wantsApple && APPLE_LAPTOP.test(title)) {
      return { matches: false, score: -100 };
    }

    const hasDiscreteGpu = DISCRETE_GPU_STRONG.test(title);
    const hasGamingFamily = GAMING_LAPTOP_FAMILY.test(title);

    if (!hasDiscreteGpu) {
      if (OFFICE_LAPTOP_LINE.test(title) || WEAK_CPU.test(title)) {
        return { matches: false, score: -50 };
      }
    }

    if (hasDiscreteGpu) score += 10;
    if (hasGamingFamily) score += 6;
    if (HIGH_REFRESH_DISPLAY.test(title)) score += 2;

    if (!hasDiscreteGpu && !hasGamingFamily) {
      return { matches: false, score: 0 };
    }
  } else if (attrs.discreteGpu) {
    if (!attrs.wantsApple && APPLE_LAPTOP.test(title)) {
      return { matches: false, score: -100 };
    }
    if (!DISCRETE_GPU_STRONG.test(title)) {
      return { matches: false, score: 0 };
    }
    score += 10;
  }

  return { matches: true, score };
}

/** Filters out attribute-mismatched items and ranks remaining matches. */
export function filterAndRankProducts<
  T extends { title: string; priceToman?: number },
>(
  items: readonly T[],
  attrs: NocheProductAttributes | undefined,
  sort: 'relevance' | 'cheapest' = 'cheapest',
): { items: T[]; excludedCount: number } {
  if (!hasProductAttributes(attrs) || !attrs) {
    return { items: [...items], excludedCount: 0 };
  }

  const scored: { item: T; score: number }[] = [];
  let excludedCount = 0;

  for (const item of items) {
    const res = evaluateProductAttributes(item, attrs);
    if (!res.matches) {
      excludedCount++;
      continue;
    }
    scored.push({ item, score: res.score });
  }

  scored.sort((a, b) => {
    if (sort === 'relevance') {
      if (b.score !== a.score) return b.score - a.score;
      return (a.item.priceToman ?? Infinity) - (b.item.priceToman ?? Infinity);
    }
    const priceDiff =
      (a.item.priceToman ?? Infinity) - (b.item.priceToman ?? Infinity);
    if (priceDiff !== 0) return priceDiff;
    return b.score - a.score;
  });

  return { items: scored.map((entry) => entry.item), excludedCount };
}
