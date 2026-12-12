import { addDays } from '@all-in-one/applets/planner/contracts';
import type {
  NocheBorderlessClarification,
  NocheBorderlessMissing,
  NocheBorderlessPlan,
  NocheBorderlessStayPick,
  NocheBorderlessTurn,
  NocheStayItem,
  NocheTravelItem,
  NocheTripTier,
  NocheTripTransport,
  NocheWeatherDay,
} from '@all-in-one/shared/schemas';
import { IRAN_TOURISM_PLACES } from './noche-stays.client';

const TIERS: readonly { tier: NocheTripTier; label: string }[] = [
  { tier: 'cheap', label: 'ارزان' },
  { tier: 'balanced', label: 'متعادل' },
  { tier: 'comfort', label: 'راحت' },
];

const SHOPPING_HINT =
  /خرید|بخر|دیجی[\s‌-]*کالا|دیجیکالا|ترب|گوشی|لپ[\s‌-]*تاپ|لپتاپ/;
const TRIP_HINT =
  /مسافرت|سفر|پرواز|هواپیما|قطار|اتوبوس|اقامت|هتل|ویلا|سوئیت|بوم[\s‌-]*گردی|آب[\s‌-]*و[\s‌-]*هوا|آخر\s*هفته|اخر\s*هفته|وسیله\s*شخصی|با\s*ماشین|مقصد|برم(?!ی)|شمال|مازندران|گیلان/;
const DIVAR_HINT = /دیوار/;
/** «ارزان» must not count as a currency question. */
const MARKET_HINT = /دلار|یورو|سکه|طلا|ارز(?!ان)/;
const CLARIFY_MARK = 'قبل از پیشنهاد باید این‌ها روشن باشد';
/** Train is the stated default only for these nearer destinations. Far cities stay on a flight. */
const TRAIN_DESTINATIONS = new Set([
  'اصفهان',
  'مشهد',
  'شیراز',
  'یزد',
  'قم',
  'قزوین',
  'کرج',
  'رشت',
  'ساری',
  'گرگان',
  'زنجان',
  'اراک',
  'کرمانشاه',
  'همدان',
  'رامسر',
  'ماسال',
  'بندر انزلی',
  'لاهیجان',
  'کردان',
  'کلاردشت',
  'چالوس',
  'نوشهر',
  'متل قو',
  'محمودآباد',
  'بابلسر',
  'نور',
  'تنکابن',
  'فومن',
  'کاشان',
]);
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

const PERSONAL =
  /وسیله\s*شخصی|ماشین\s*خود(?:م|مون)|با\s*ماشین|خودرو\s*شخصی|ماشین\s*دارم/;
/** The user handed the missing facts back: do not ask, fill the stated defaults. */
const DEFER =
  /خودت|پیش[\s‌-]*فرض|فرقی|نمی‌دونم|نمیدونم|نمی[\s‌]*دانم|هر\s*چی|هرچه|بی[\s‌-]*خیال|با\s*همین|جواب\s*بده|بهینه/;
const TRAIN = /قطار/;
const BUS = /اتوبوس/;
const FLIGHT = /پرواز|هواپیما/;

const PARTY_WORDS: readonly [RegExp, number][] = [
  [/یه\s*نفر|یک\s*نفر|تنها/, 1],
  [/دو\s*نفر/, 2],
  [/سه\s*نفر/, 3],
  [/چهار\s*نفر/, 4],
  [/پنج\s*نفر/, 5],
];

export interface TripSlots {
  destination?: string;
  origin?: string;
  /** A province the user named, such as مازندران for «شمال». Not a city. */
  region?: string;
  transport?: NocheTripTransport;
  partySize?: number;
  checkIn?: string;
  checkOut?: string;
}

export type BorderlessDecision =
  | { kind: 'clarify'; clarification: NocheBorderlessClarification }
  | {
      kind: 'trip';
      /** Short phrases the user never said, already without the «فرض شد» prefix. */
      assumptions: string[];
      slots: Required<
        Pick<
          TripSlots,
          'destination' | 'partySize' | 'checkIn' | 'checkOut' | 'transport'
        >
      > &
        TripSlots;
    }
  | {
      kind: 'shopping';
      query: string;
      maxPriceToman?: number;
      budgetMissing: boolean;
    }
  | { kind: 'other' };

function persianDigits(value: string): string {
  return value.replace(/[۰-۹]/g, (digit) =>
    String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)),
  );
}

/** «ز» typed instead of «ر» still means the weekend. */
function foldTripTypos(text: string): string {
  return text.replace(/آ?خز(\s*هفته)/g, (all, rest: string) =>
    all.startsWith('آ') ? `آخر${rest}` : `اخر${rest}`,
  );
}

function regionOf(text: string): string | undefined {
  if (/شمال|مازندران/.test(text)) return 'مازندران';
  if (/گیلان/.test(text)) return 'گیلان';
  return undefined;
}

function placesByLength(): { name: string; forms: string[] }[] {
  return IRAN_TOURISM_PLACES.filter(
    (place) => !place.jabamaSlug.startsWith('province-'),
  )
    .map((place) => ({
      name: place.nameFa,
      forms: [...place.aliases, place.nameFa].filter((form) =>
        /[\u0600-\u06FF]/.test(form),
      ),
    }))
    .sort(
      (a, b) =>
        Math.max(...b.forms.map((form) => form.length)) -
        Math.max(...a.forms.map((form) => form.length)),
    );
}

function findCities(text: string): { name: string; index: number }[] {
  const found: { name: string; index: number }[] = [];
  let rest = text;
  let offset = 0;
  const places = placesByLength();
  // Walk left to right so «از تهران به کیش» keeps source order.
  while (rest.length > 0) {
    let hit: { name: string; index: number; length: number } | null = null;
    for (const place of places) {
      for (const form of place.forms) {
        const at = rest.indexOf(form);
        if (at < 0) continue;
        if (
          !hit ||
          at < hit.index ||
          (at === hit.index && form.length > hit.length)
        ) {
          hit = { name: place.name, index: at, length: form.length };
        }
      }
    }
    if (!hit) break;
    found.push({ name: hit.name, index: offset + hit.index });
    const next = hit.index + hit.length;
    offset += next;
    rest = rest.slice(next);
  }
  return found;
}

function listedTransports(text: string): NocheTripTransport[] {
  const kinds: NocheTripTransport[] = [];
  if (PERSONAL.test(text)) kinds.push('personal');
  if (TRAIN.test(text)) kinds.push('train');
  if (BUS.test(text)) kinds.push('bus');
  if (FLIGHT.test(text)) kinds.push('flight');
  return kinds;
}

function transportOf(text: string): NocheTripTransport | undefined {
  const kinds = listedTransports(text);
  return kinds.length === 1 ? kinds[0] : undefined;
}

function partyOf(text: string): number | undefined {
  const numbered = persianDigits(text).match(/(\d{1,2})\s*نفر/);
  if (numbered) {
    const count = Number(numbered[1]);
    if (count >= 1 && count <= 9) return count;
  }
  for (const [pattern, count] of PARTY_WORDS) {
    if (pattern.test(text)) return count;
  }
  return undefined;
}

/** Upcoming Iranian weekend: Thursday check-in, Saturday check-out (two nights). */
export function weekendStay(today: string): {
  checkIn: string;
  checkOut: string;
} {
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  const daysToFriday = (5 - day + 7) % 7;
  const fridayOffset = daysToFriday === 0 ? 7 : daysToFriday;
  const thursdayOffset = fridayOffset - 1;
  const checkIn = addDays(today, thursdayOffset);
  return { checkIn, checkOut: addDays(checkIn, 2) };
}

function datesOf(
  text: string,
  today: string,
): { checkIn?: string; checkOut?: string } {
  if (/آخر\s*هفته|اخر\s*هفته/.test(foldTripTypos(text)))
    return weekendStay(today);
  if (/پس[\s‌-]*فردا/.test(text)) {
    const checkIn = addDays(today, 2);
    return { checkIn, checkOut: addDays(checkIn, 1) };
  }
  if (/فردا/.test(text)) {
    const checkIn = addDays(today, 1);
    return { checkIn, checkOut: addDays(checkIn, 1) };
  }
  const iso = text.match(/\d{4}-\d{2}-\d{2}/);
  if (iso) {
    return { checkIn: iso[0], checkOut: addDays(iso[0], 1) };
  }
  return {};
}

export function readTripSlots(text: string, today: string): TripSlots {
  const folded = foldTripTypos(text);
  const cities = findCities(folded);
  let origin: string | undefined;
  let destination: string | undefined;
  if (cities.length >= 2) {
    origin = cities[0].name;
    destination = cities[1].name;
    const from = folded.match(/از\s+([\u0600-\u06FF\s]{2,30})/);
    if (from) {
      const fromCities = findCities(from[1]);
      if (fromCities[0]) {
        origin = fromCities[0].name;
        destination = cities.find((city) => city.name !== origin)?.name;
      }
    }
  } else if (cities.length === 1) {
    const before = folded.slice(0, cities[0].index);
    if (
      /از\s*$/.test(before) ||
      /از\s+[\u0600-\u06FF\s]*$/.test(before.slice(-12))
    ) {
      origin = cities[0].name;
    } else {
      destination = cities[0].name;
    }
  }
  return {
    destination,
    origin,
    region: regionOf(folded),
    transport: transportOf(folded),
    partySize: partyOf(folded),
    ...datesOf(folded, today),
  };
}

function faGrouped(value: number): string {
  if (!Number.isFinite(value)) return '';
  const negative = value < 0;
  const [whole, frac] = Math.abs(value).toString().split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u066C');
  const body = frac ? `${grouped}\u066B${frac}` : grouped;
  const mapped = body.replace(
    /\d/g,
    (digit) => FA_DIGITS[Number(digit)] ?? digit,
  );
  return negative ? `−${mapped}` : mapped;
}

/**
 * Fills only the slots the user left blank after the one clarifying question.
 * A personal car is never invented. Origin defaults to تهران only for a ticket.
 */
function applySkippedDefaults(
  slots: TripSlots,
  today: string,
): { slots: TripSlots; assumptions: string[] } {
  const next: TripSlots = { ...slots };
  const assumptions: string[] = [];
  if (!next.destination) {
    if (next.region === 'مازندران' || next.region === 'گیلان') {
      next.destination = next.region === 'گیلان' ? 'لاهیجان' : 'رامسر';
    } else {
      next.destination = 'کیش';
    }
    assumptions.push(`مقصد ${next.destination}`);
  }
  if (!next.transport) {
    next.transport = TRAIN_DESTINATIONS.has(next.destination)
      ? 'train'
      : 'flight';
    assumptions.push(next.transport === 'train' ? 'قطار' : 'پرواز');
  }
  if (next.transport !== 'personal' && !next.origin) {
    next.origin = 'تهران';
    assumptions.push('مبدأ تهران');
  }
  if (!next.partySize) {
    next.partySize = 2;
    assumptions.push('۲ نفر');
  }
  if (!next.checkIn || !next.checkOut) {
    const weekend = weekendStay(today);
    next.checkIn = weekend.checkIn;
    next.checkOut = weekend.checkOut;
    assumptions.push('آخر هفته');
  }
  return { slots: next, assumptions };
}

function questionFor(
  missing: NocheBorderlessMissing[],
  region?: string,
): string {
  const parts: string[] = [];
  if (missing.includes('destination')) {
    parts.push(
      region === 'مازندران'
        ? 'مقصد کدام شهر شمال است'
        : region === 'گیلان'
          ? 'مقصد کدام شهر گیلان است'
          : 'مقصد کجاست',
    );
  }
  if (missing.includes('origin')) parts.push('از کدام شهر می‌روی');
  if (missing.includes('transport'))
    parts.push('با قطار می‌روی، پرواز، اتوبوس، یا وسیلهٔ شخصی');
  if (missing.includes('party')) parts.push('چند نفر هستید');
  if (missing.includes('dates')) parts.push('چه تاریخی مدنظر است');
  return `قبل از پیشنهاد باید این‌ها روشن باشد: ${parts.join('، ')}؟`;
}

function domainsOf(
  text: string,
): Set<'trip' | 'shopping' | 'divar' | 'market'> {
  const found = new Set<'trip' | 'shopping' | 'divar' | 'market'>();
  if (TRIP_HINT.test(text)) found.add('trip');
  if (SHOPPING_HINT.test(text)) found.add('shopping');
  if (DIVAR_HINT.test(text)) found.add('divar');
  if (MARKET_HINT.test(text)) found.add('market');
  return found;
}

function budgetOf(text: string): number | undefined {
  const folded = persianDigits(text);
  const million = folded.match(/(?:تا|زیر)\s*(\d+(?:[.,]\d+)?)\s*میلیون/);
  if (million) {
    const amount = Number(million[1].replace(',', '.'));
    if (Number.isFinite(amount) && amount > 0) {
      return Math.round(amount * 1_000_000);
    }
  }
  const thousand = folded.match(/(?:تا|زیر)\s*(\d+)\s*هزار/);
  if (thousand) {
    const amount = Number(thousand[1]);
    if (amount > 0) return amount * 1_000;
  }
  return undefined;
}

function cleanShoppingQuery(text: string): string {
  const cleaned = text
    .replace(/دیجی[\s‌-]*کالا|دیجیکالا|ترب/g, ' ')
    .replace(/می‌خوام|میخوام|لطفاً|لطفا/g, ' ')
    .replace(
      /(?:تا|زیر)\s*[0-9۰-۹]+(?:[.,][0-9۰-۹]+)?\s*(?:میلیون|هزار)(?:\s*تومان)?/g,
      ' ',
    )
    .replace(/(?:^|\s)(?:یه|یک|از|تو)(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned.length >= 2 ? cleaned : text.trim().slice(0, 120);
}

function mergeTripSlots(messages: readonly string[], today: string): TripSlots {
  const newestFirst = [...messages]
    .reverse()
    .map((line) => readTripSlots(line, today));
  const first = <T>(
    pick: (slots: TripSlots) => T | undefined,
  ): T | undefined => {
    for (const slots of newestFirst) {
      const value = pick(slots);
      if (value !== undefined) return value;
    }
    return undefined;
  };
  const dated = newestFirst.find((slots) => slots.checkIn && slots.checkOut);
  const newestModes = listedTransports(messages[messages.length - 1] ?? '');
  const transport =
    newestModes.length > 1
      ? undefined
      : newestModes.length === 1
        ? newestModes[0]
        : first((slots) => slots.transport);
  return {
    destination: first((slots) => slots.destination),
    origin: first((slots) => slots.origin),
    region: first((slots) => slots.region),
    transport,
    partySize: first((slots) => slots.partySize),
    ...(dated ? { checkIn: dated.checkIn, checkOut: dated.checkOut } : {}),
  };
}

export function decideBorderless(input: {
  prompt: string;
  history?: NocheBorderlessTurn[];
  today: string;
}): BorderlessDecision {
  const history = (input.history ?? []).map((turn) =>
    turn.role === 'user'
      ? { ...turn, content: foldTripTypos(turn.content) }
      : turn,
  );
  const prompt = foldTripTypos(input.prompt.trim());
  const promptDomains = domainsOf(prompt);
  const lastAssistant = [...history]
    .reverse()
    .find((turn) => turn.role === 'assistant');
  const clarifying = lastAssistant?.content.includes(CLARIFY_MARK) === true;
  const deferred = DEFER.test(prompt);

  // A pure product request stays on the shopping cards. A mix (Divar, gold,
  // currency, or a trip in the same sentence) stays with the assistant.
  if (promptDomains.size > 1) return { kind: 'other' };
  if (promptDomains.has('shopping')) {
    const maxPriceToman = budgetOf(prompt);
    return {
      kind: 'shopping',
      query: cleanShoppingQuery(prompt),
      budgetMissing: maxPriceToman === undefined,
      ...(maxPriceToman !== undefined ? { maxPriceToman } : {}),
    };
  }
  if (promptDomains.has('divar') || promptDomains.has('market')) {
    return { kind: 'other' };
  }

  const userLines = [
    ...history
      .filter((turn) => turn.role === 'user')
      .map((turn) => turn.content),
    prompt,
  ];
  const current = readTripSlots(prompt, input.today);
  const previousUser = [...history]
    .reverse()
    .find((turn) => turn.role === 'user');
  const previousDomains = previousUser
    ? domainsOf(previousUser.content)
    : new Set<'trip' | 'shopping' | 'divar' | 'market'>();
  const slotFill = clarifying && promptDomains.size === 0;
  const tripNow = promptDomains.has('trip') || slotFill;
  if (!tripNow) return { kind: 'other' };

  // Earlier turns fill gaps only while answering the question, or when this
  // line adds a detail to the same trip and does not name a new destination.
  const fillFromHistory =
    clarifying ||
    (promptDomains.has('trip') &&
      !current.destination &&
      previousDomains.size === 1 &&
      previousDomains.has('trip'));
  const slots = fillFromHistory
    ? mergeTripSlots(userLines, input.today)
    : current;
  const missing: NocheBorderlessMissing[] = [];
  if (!slots.destination) missing.push('destination');
  if (!slots.transport) missing.push('transport');
  // Ask the departure city up front, unless they already said the car is theirs.
  if (!slots.origin && slots.transport !== 'personal') {
    missing.push('origin');
  }
  if (!slots.partySize) missing.push('party');
  if (!slots.checkIn || !slots.checkOut) missing.push('dates');
  if (missing.length > 0) {
    // The first incomplete turn still asks. A later turn of the same trip,
    // or a first line that already says to choose («خودت»), does not ask
    // again: remaining blanks get a stated default. A named personal car
    // is kept and is never replaced with a flight.
    if (!clarifying && !deferred) {
      return {
        kind: 'clarify',
        clarification: {
          question: questionFor(missing, slots.region),
          missing,
        },
      };
    }
    const filled = applySkippedDefaults(slots, input.today);
    const filledSlots = withoutRegion(filled.slots);
    return {
      kind: 'trip',
      assumptions: filled.assumptions,
      slots: {
        ...filledSlots,
        destination: filled.slots.destination ?? 'کیش',
        transport: filled.slots.transport ?? 'flight',
        partySize: filled.slots.partySize ?? 2,
        checkIn: filled.slots.checkIn ?? weekendStay(input.today).checkIn,
        checkOut: filled.slots.checkOut ?? weekendStay(input.today).checkOut,
      },
    };
  }
  const citySlots = withoutRegion(slots);
  return {
    kind: 'trip',
    assumptions: [],
    slots: {
      ...citySlots,
      destination: slots.destination ?? '',
      transport: slots.transport ?? 'flight',
      partySize: slots.partySize ?? 2,
      checkIn: slots.checkIn ?? '',
      checkOut: slots.checkOut ?? '',
    },
  };
}

function withoutRegion(slots: TripSlots): Omit<TripSlots, 'region'> {
  const { region, ...rest } = slots;
  void region;
  return rest;
}

function at<T>(items: readonly T[], tier: NocheTripTier): T | undefined {
  if (items.length === 0) return undefined;
  if (tier === 'cheap') return items[0];
  if (tier === 'comfort') return items[items.length - 1];
  return items[Math.floor((items.length - 1) / 2)];
}

function around<T>(
  items: readonly T[],
  tier: NocheTripTier,
  count: number,
): T[] {
  if (items.length <= count) return [...items];
  const index =
    tier === 'cheap'
      ? 0
      : tier === 'comfort'
        ? items.length - count
        : Math.max(0, Math.floor((items.length - count) / 2));
  return items.slice(index, index + count);
}

export function weatherSummary(days: readonly NocheWeatherDay[]): string {
  if (days.length === 0) return 'آب‌وهوای این تاریخ پیدا نشد';
  const min = Math.min(...days.map((day) => day.tempMinC));
  const max = Math.max(...days.map((day) => day.tempMaxC));
  const counts = new Map<string, number>();
  for (const day of days) {
    counts.set(day.conditionFa, (counts.get(day.conditionFa) ?? 0) + 1);
  }
  const condition = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return `${condition ?? 'هوا'}، ${faGrouped(min)} تا ${faGrouped(max)} درجه`;
}

function stayTotal(item: NocheStayItem, nights: number): number {
  return item.pricePerNightToman * Math.max(1, nights);
}

function snippetsFor(
  id: string,
  reviewSnippets: ReadonlyMap<string, readonly string[]> | undefined,
): string[] {
  return [...(reviewSnippets?.get(id) ?? [])]
    .map((text) => text.trim())
    .filter((text) => text.length > 0)
    .slice(0, 3);
}

/**
 * Builds up to three distinct cards from live prices.
 * The same stay is not the hero of two cards. A personal car has no ticket line.
 */
export function buildTripPlans(input: {
  destination: string;
  origin?: string;
  transport: NocheTripTransport;
  partySize: number;
  nights: number;
  stays: readonly NocheStayItem[];
  transportOptions: readonly NocheTravelItem[];
  weather: readonly NocheWeatherDay[];
  reviewSnippets?: ReadonlyMap<string, readonly string[]>;
}): NocheBorderlessPlan[] {
  const stays = [...input.stays].sort(
    (a, b) => a.pricePerNightToman - b.pricePerNightToman,
  );
  const tickets = [...input.transportOptions].sort(
    (a, b) => a.priceToman - b.priceToman,
  );
  if (stays.length === 0) return [];
  const heroes = [
    { ...TIERS[0], stay: stays[0] },
    { ...TIERS[1], stay: stays[Math.floor((stays.length - 1) / 2)] },
    { ...TIERS[2], stay: stays[stays.length - 1] },
  ];
  const seen = new Set<string>();
  const weatherLine = weatherSummary(input.weather);
  const nights = Math.max(1, input.nights);
  const plans: NocheBorderlessPlan[] = [];
  for (const row of heroes) {
    if (seen.has(row.stay.id)) continue;
    seen.add(row.stay.id);
    const ticket =
      input.transport === 'personal' ? undefined : at(tickets, row.tier);
    const fare = ticket ? ticket.priceToman * input.partySize : 0;
    const detailStays = around(stays, row.tier, 3);
    const picks: NocheBorderlessStayPick[] = [
      {
        item: row.stay,
        reviewSnippets: snippetsFor(row.stay.id, input.reviewSnippets),
      },
      ...detailStays
        .filter((item) => item.id !== row.stay.id)
        .slice(0, 2)
        .map((item) => ({
          item,
          reviewSnippets: snippetsFor(item.id, input.reviewSnippets),
        })),
    ];
    plans.push({
      tier: row.tier,
      label: row.label,
      destination: input.destination,
      ...(input.origin ? { origin: input.origin } : {}),
      transport: input.transport,
      partySize: input.partySize,
      nights,
      weatherSummary: weatherLine,
      costToman:
        input.transport === 'personal' || ticket
          ? stayTotal(row.stay, nights) + fare
          : null,
      costNote:
        input.transport === 'personal'
          ? 'فقط اقامت همین شب‌ها. هزینهٔ بنزین حساب نشده، چون عددی برایش نداریم.'
          : 'بلیت رفت برای همهٔ نفرها به‌اضافه اقامت. بلیت برگشت جداست و حدس زده نشده.',
      transportOptions:
        input.transport === 'personal' ? [] : around(tickets, row.tier, 4),
      stays: picks,
    });
  }
  return plans;
}
