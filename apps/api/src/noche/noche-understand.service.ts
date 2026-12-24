import { Injectable, Logger } from '@nestjs/common';
import { AiGateway, parseJsonReply } from '@all-in-one/api/ai';
import { addDays, isoDateIn } from '@all-in-one/applets/planner/contracts';
import {
  MAX_NOCHE_DIVAR_PRICE_TOMAN,
  MAX_NOCHE_PRICE_TOMAN,
  MAX_NOCHE_TRAVEL_RANGE_DAYS,
  NOCHE_DIVAR_CATEGORIES,
  NOCHE_PRICE_IDS,
  NOCHE_STAY_SOURCES,
  NOCHE_TABS,
  NOCHE_TRAVEL_MODES,
  type NocheDivarCategory,
  type NocheDivarQuery,
  type NochePriceId,
  type NocheShoppingQuery,
  type NocheStaySource,
  type NocheStaysQuery,
  type NocheTab,
  type NocheTravelMode,
  type NocheUnderstandInput,
  type NocheUnderstanding,
} from '@all-in-one/shared/schemas';
import { normalizeCityKey, resolveIranCity } from './iran-cities';
import { checkTravelRange, parseTravelDates } from './noche-dates';
import { divarCityMessage, NocheDivarClient } from './noche-divar.client';
import { NocheLocationsService, placeMessage } from './noche-locations';
import { extractPriceRange } from './noche-product-attributes';

/** Days of the calendar listed in the prompt, so the model never converts Jalali dates itself. */
const CALENDAR_DAYS = 45;
/** Furthest travel date accepted (Alibaba sells about this far ahead). */
const MAX_TRAVEL_DAYS = 365;

export const NOCHE_ASK_WHAT =
  'دنبال چه کالا، بلیط، اقامتگاه یا آگهی دیواری هستی؟ قیمت طلا و دلار و آب‌وهوا را هم می‌توانم بگویم.';
const ASK_DIVAR_CITY = 'آگهی‌های دیوار کدام شهر را بگردم؟';
const ASK_DIVAR_WHAT = 'در دیوار دنبال چه چیزی هستی؟';
const ASK_STAY_CITY = 'برای کدام شهر یا منطقه دنبال اقامتگاه و ویلا هستی؟';
const ASK_PRODUCT = 'دنبال چه کالایی هستی؟ اسم، برند یا مدلش رو بگو.';
const ASK_ROUTE = 'از کدوم شهر به کدوم شهر؟';
const ASK_DATE = 'برای چه روزی؟';
const ASK_MODE = 'با هواپیما، قطار یا اتوبوس؟';
const RANGE_CAPPED = `بازه بیشتر از ${MAX_NOCHE_TRAVEL_RANGE_DAYS.toLocaleString('fa-IR')} روز بود؛ فقط ${MAX_NOCHE_TRAVEL_RANGE_DAYS.toLocaleString('fa-IR')} روز اول را می‌گردم.`;
const UNSUPPORTED =
  'نوچه فعلاً در خرید کالا، بلیط سفر، اقامتگاه و ویلا (جاباما و جاجیگا)، آب‌وهوا، آگهی‌های دیوار و قیمت طلا و ارز کمک می‌کند.';

const WEEKDAYS_FA = [
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
  'شنبه',
];

const jalali = new Intl.DateTimeFormat('en-u-ca-persian', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Tehran',
});

function calendarLine(iso: string): string {
  const noon = new Date(`${iso}T12:00:00+03:30`);
  const parts = jalali.formatToParts(noon);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${iso} = ${part('year')}/${part('month')}/${part('day')} ${WEEKDAYS_FA[noon.getUTCDay()]}`;
}

function systemPrompt(today: string): string {
  const calendar = Array.from({ length: CALENDAR_DAYS }, (_, i) =>
    calendarLine(addDays(today, i)),
  ).join('\n');
  return `You are the query-understanding step of Noocheh (نوچه), an Iranian shopping, travel-ticket, stays/tourism, weather and classifieds finder.
Read the user's Persian or English message and reply with ONE JSON object only, no prose.
Six kinds of requests exist: "shopping" (new products on Digikala/Torob), "travel" (domestic flight, train or bus tickets on Alibaba), "stays" (villas, suites, apartments or eco-lodges on Jabama/Jajiga in one city), "divar" (second-hand and classified ads on Divar: used goods, cars, homes for sale or rent, jobs, services, in one city), "prices" (today's dollar, euro, gold coin and gold prices), and "borderless" (open-ended or multi-source requests that combine several Iranian services or ask for weather / trip suggestions, e.g. «آخر هفته می‌خوام برم مسافرت پروازها و چند تا جا و آب‌وهوا رو بگو» or «آب‌وهوای کیش آخر هفته چطوره؟»).

Shapes:
{"kind":"shopping","summary":"<short Persian line of what you will search>","query":"<clean search phrase>","maxPriceToman":<int|null>,"minPriceToman":<int|null>,"sort":"cheapest"|"relevance"}
{"kind":"travel","summary":"<short Persian line>","mode":"flight"|"train"|"bus","origin":"<city in Persian>","destination":"<city in Persian>","date":"YYYY-MM-DD","dateTo":"YYYY-MM-DD"|null,"passengers":<int 1-9>}
{"kind":"stays","summary":"<short Persian line>","city":"<city or region in Persian>"|null,"checkIn":"YYYY-MM-DD"|null,"checkOut":"YYYY-MM-DD"|null,"guests":<int 1-20>|null,"maxPriceToman":<int|null>,"sources":["jabama","jajiga"]|null,"sort":"relevance"|"cheapest"|"rating","includeWeather":true|false}
{"kind":"divar","summary":"<short Persian line>","query":"<clean search phrase>","city":"<city in Persian>"|null,"category":${JSON.stringify(NOCHE_DIVAR_CATEGORIES.join('|'))}|null,"maxPriceToman":<int|null>,"minPriceToman":<int|null>,"personalOnly":true|false}
{"kind":"prices","summary":"<short Persian line>","ids":[<any of ${NOCHE_PRICE_IDS.map((id) => `"${id}"`).join(',')}>]}
{"kind":"borderless","summary":"<short Persian line of what Noocheh Borderless will research>"}
{"kind":"clarify","domain":"shopping"|"travel"|"stays"|"divar"|"prices"|"borderless"|null,"question":"<ONE short friendly Persian question>"}
{"kind":"unsupported"}

Rules:
- "query" is what a shopper types into a store search box: product type + brand + model + key spec (capacity, size, colour) only. Drop filler, greetings, emotions, insults, budgets, "cheapest", "for me", and unrelated words. Keep the user's language for brand/model names (e.g. "گوشی سامسونگ Galaxy A55 256GB"). At most 8 words.
- Prices are Toman. "۲۰ میلیون" = 20000000, "۵۰۰ تومن" / "۵۰۰ هزار" = 500000 when clearly thousands. "تا X" / "تا سقف X" / "زیر X" = maxPriceToman. "کف قیمت X" / "حداقل X" / "بالای X" / "از X" = minPriceToman. "از X تا Y" / "بین X تا Y" = minPriceToman X and maxPriceToman Y. Keep important product attribute words (e.g. "گیمینگ", "16GB") in "query". "ارزون‌ترین" / "cheapest" = sort "cheapest".
- Travel: "پرواز/هواپیما/بلیط هواپیما" = flight, "قطار" = train, "اتوبوس" = bus. Convert dates ONLY with the calendar below ("فردا" = the second line, "پس‌فردا" = the third, weekday names = the next such day). Passengers default 1.
- Several days ("از امروز تا ۴ روز دیگه", "۳ تا ۵ روز دیگه", "هفته آینده", "آخر هفته", "از شنبه تا دوشنبه"): "date" = first day, "dateTo" = last day, both from the calendar. One day: "dateTo" null.
- "stays": when the user asks specifically for a villa, suite, cottage, eco-lodge or stay (ویلا، سوئیت، کلبه، اقامتگاه، بوم‌گردی، جاباما، جاجیگا) in one city/region. If no city is given, set "city" to null.
- "borderless": when the user wants trip recommendations without naming a single fixed route, combines multiple Iranian sources (e.g. flights + stays + weather, or shopping + Divar + dollar), or asks for weather forecasts. Prefer "borderless" instead of asking clarifying questions when the user asks for suggestions like «آخر هفته می‌خوام برم مسافرت»!
- "divar" when the user says دیوار, دست دوم, کارکرده, آگهی, or wants a car, home/apartment (buy, rent, رهن), job or local service. Divar always needs a city: if none is given, set "city" to null (the app asks). "category" only when clearly one of the listed values, else null. Divar prices can be billions of Toman (homes, cars). "personalOnly" is true only when the user asks for private sellers (شخصی, بدون بنگاه/مشاور املاک, بدون نمایشگاه, بدون فروشگاه), else false.
- "prices" for questions about the dollar/دلار, euro/یورو, coin/سکه, gold/طلا, مثقال or ounce/انس price today. "ids" lists what was asked; empty means all. Never give buy/sell advice.
- Ask (kind "clarify") only when something essential is missing for a single-source search: no recognisable product at all, single-route travel without origin or destination, travel without any date, or travel mode unclear. Budget, brand or colour are never essential. One question only, under 12 words.
- A message with no shopping, travel, stay or weather request (chit-chat, complaints, nonsense like "ببین چی فرستاده") is "clarify" with question "${NOCHE_ASK_WHAT}".
- A clear request outside these domains (food delivery, news, coding) is "unsupported".
- The message may contain an earlier request followed by the user's answer to your question; combine both.
- Any Iranian city or town is allowed (e.g. سیرجان, بافق, ماسال, رامسر), not only big cities. Write the city as the user gave it; keep a province the user adds (e.g. "سیرجان کرمان").
- Never invent a product, city or date the user did not give.

Calendar (Gregorian = Jalali weekday), first line is today in Tehran:
${calendar}`;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text && text.length <= max ? text : null;
}

/** A typed city, with well-known spellings ("تهرون", "mashhad") turned into the Persian name. */
function cityName(value: unknown): string | null {
  const text = cleanText(value, 40);
  return text ? (resolveIranCity(text)?.nameFa ?? text) : null;
}

function price(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return rounded > 0 && rounded <= MAX_NOCHE_PRICE_TOMAN ? rounded : undefined;
}

function domainOf(value: unknown): NocheTab | undefined {
  return (NOCHE_TABS as readonly unknown[]).includes(value)
    ? (value as NocheTab)
    : undefined;
}

function divarPrice(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return rounded > 0 && rounded <= MAX_NOCHE_DIVAR_PRICE_TOMAN
    ? rounded
    : undefined;
}

/** Noocheh's own AI step: plain language in, a validated store query or one clarifying question out. */
@Injectable()
export class NocheUnderstandService {
  private readonly logger = new Logger(NocheUnderstandService.name);

  constructor(
    private readonly gateway: AiGateway,
    private readonly locations: NocheLocationsService,
    private readonly divar: NocheDivarClient,
  ) {}

  async understand(
    userId: string,
    input: NocheUnderstandInput,
    now = new Date(),
  ): Promise<NocheUnderstanding> {
    const today = isoDateIn(now);
    const hint = input.domain
      ? `\n(The user is on the ${input.domain} tab; prefer it when the message is ambiguous.)`
      : '';
    const reply = await this.gateway.chat(
      userId,
      [
        { role: 'system', content: systemPrompt(today) },
        { role: 'user', content: `${input.text}${hint}` },
      ],
      { temperature: 0.1, timeout: 25_000 },
    );
    const parsed = reply.content
      ? parseJsonReply<Record<string, unknown>>(reply.content)
      : null;
    if (!parsed) {
      this.logger.warn('Noocheh understanding: no JSON in model reply');
      return {
        kind: 'clarify',
        question: NOCHE_ASK_WHAT,
        domain: input.domain,
      };
    }
    const understood = interpretUnderstanding(
      parsed,
      today,
      input.domain,
      input.text,
    );
    if (understood.kind === 'travel') return this.resolveCities(understood);
    if (understood.kind === 'divar') return this.resolveDivarCity(understood);
    return understood;
  }

  /** Checks the city against Divar's own list; unclear or unknown becomes one question. */
  private async resolveDivarCity(
    understood: Extract<NocheUnderstanding, { kind: 'divar' }>,
  ): Promise<NocheUnderstanding> {
    const typed = understood.divar.city;
    const match = await this.divar.resolveCity(typed);
    if (match.status !== 'ok')
      return {
        kind: 'clarify',
        question: divarCityMessage(match, typed),
        domain: 'divar',
      };
    return {
      ...understood,
      divar: { ...understood.divar, city: match.city.name },
    };
  }

  /** Checks both cities against Alibaba; an unclear or unserved city becomes one short question. */
  private async resolveCities(
    understood: Extract<NocheUnderstanding, { kind: 'travel' }>,
  ): Promise<NocheUnderstanding> {
    const { travel } = understood;
    const [origin, destination] = await Promise.all([
      this.locations.resolve(travel.origin, travel.mode),
      this.locations.resolve(travel.destination, travel.mode),
    ]);
    if (origin.status !== 'ok')
      return {
        kind: 'clarify',
        question: placeMessage(origin, travel.origin, travel.mode),
        domain: 'travel',
      };
    if (destination.status !== 'ok')
      return {
        kind: 'clarify',
        question: placeMessage(destination, travel.destination, travel.mode),
        domain: 'travel',
      };
    if (origin.place.routeCode === destination.place.routeCode)
      return { kind: 'clarify', question: ASK_ROUTE, domain: 'travel' };
    return {
      ...understood,
      travel: {
        ...travel,
        origin: origin.place.nameFa,
        destination: destination.place.nameFa,
      },
    };
  }
}

/** Validates the model's JSON; anything incomplete becomes one short question, never a raw search. */
export function interpretUnderstanding(
  raw: Record<string, unknown>,
  today: string,
  hint?: NocheTab,
  text?: string,
): NocheUnderstanding {
  switch (raw['kind']) {
    case 'unsupported':
      return { kind: 'unsupported', message: UNSUPPORTED };
    case 'clarify':
      return {
        kind: 'clarify',
        question: cleanText(raw['question'], 160) ?? NOCHE_ASK_WHAT,
        domain: domainOf(raw['domain']) ?? hint,
      };
    case 'shopping': {
      const query = cleanText(raw['query'], 120);
      if (!query || query.split(' ').length > 12)
        return { kind: 'clarify', question: ASK_PRODUCT, domain: 'shopping' };
      const parsedRange = text ? extractPriceRange(text) : undefined;
      let minPriceToman =
        price(raw['minPriceToman']) ?? price(parsedRange?.minPriceToman);
      const maxPriceToman =
        price(raw['maxPriceToman']) ?? price(parsedRange?.maxPriceToman);
      if (minPriceToman && maxPriceToman && minPriceToman > maxPriceToman)
        minPriceToman = undefined;
      const shopping: NocheShoppingQuery = {
        query,
        ...(minPriceToman ? { minPriceToman } : {}),
        ...(maxPriceToman ? { maxPriceToman } : {}),
        sort: raw['sort'] === 'cheapest' ? 'cheapest' : 'relevance',
      };
      return {
        kind: 'shopping',
        summary: cleanText(raw['summary'], 160) ?? `جستجوی «${query}»`,
        shopping,
      };
    }
    case 'travel': {
      const mode = (NOCHE_TRAVEL_MODES as readonly unknown[]).includes(
        raw['mode'],
      )
        ? (raw['mode'] as NocheTravelMode)
        : null;
      // Spelling only here; whether Alibaba serves the city is checked in understand().
      const origin = cityName(raw['origin']);
      const destination = cityName(raw['destination']);
      if (
        !origin ||
        !destination ||
        normalizeCityKey(origin) === normalizeCityKey(destination)
      )
        return { kind: 'clarify', question: ASK_ROUTE, domain: 'travel' };
      if (!mode)
        return { kind: 'clarify', question: ASK_MODE, domain: 'travel' };
      // Phrases like "از امروز تا ۴ روز دیگه" are worked out in code; the model only covers the rest.
      const fromText = text ? parseTravelDates(text, today) : null;
      const modelDate = typeof raw['date'] === 'string' ? raw['date'] : '';
      const modelDateTo =
        typeof raw['dateTo'] === 'string' ? raw['dateTo'] : undefined;
      const dates = checkTravelRange(
        fromText?.date ?? modelDate,
        fromText ? fromText.dateTo : modelDateTo,
        today,
        MAX_TRAVEL_DAYS,
      );
      if (!dates)
        return { kind: 'clarify', question: ASK_DATE, domain: 'travel' };
      const { date } = dates;
      const passengers =
        typeof raw['passengers'] === 'number' &&
        Number.isInteger(raw['passengers']) &&
        raw['passengers'] >= 1 &&
        raw['passengers'] <= 9
          ? raw['passengers']
          : 1;
      return {
        kind: 'travel',
        summary:
          cleanText(raw['summary'], 160) ?? `${origin} به ${destination}`,
        travel: {
          mode,
          origin,
          destination,
          date,
          passengers,
        },
        ...(dates.dateTo ? { dateTo: dates.dateTo } : {}),
        ...(dates.capped ? { note: RANGE_CAPPED } : {}),
      };
    }
    case 'divar': {
      const query = cleanText(raw['query'], 120);
      if (!query || query.split(' ').length > 12)
        return { kind: 'clarify', question: ASK_DIVAR_WHAT, domain: 'divar' };
      const city = cleanText(raw['city'], 40);
      if (!city)
        return { kind: 'clarify', question: ASK_DIVAR_CITY, domain: 'divar' };
      const category = (NOCHE_DIVAR_CATEGORIES as readonly unknown[]).includes(
        raw['category'],
      )
        ? (raw['category'] as NocheDivarCategory)
        : undefined;
      const parsedRange = text ? extractPriceRange(text) : undefined;
      let minPriceToman =
        divarPrice(raw['minPriceToman']) ??
        divarPrice(parsedRange?.minPriceToman);
      const maxPriceToman =
        divarPrice(raw['maxPriceToman']) ??
        divarPrice(parsedRange?.maxPriceToman);
      if (minPriceToman && maxPriceToman && minPriceToman > maxPriceToman)
        minPriceToman = undefined;
      const divar: NocheDivarQuery = {
        query,
        city,
        ...(category ? { category } : {}),
        ...(minPriceToman ? { minPriceToman } : {}),
        ...(maxPriceToman ? { maxPriceToman } : {}),
        ...(raw['personalOnly'] === true ? { personalOnly: true } : {}),
      };
      return {
        kind: 'divar',
        summary:
          cleanText(raw['summary'], 160) ?? `دیوار: «${query}» در ${city}`,
        divar,
      };
    }
    case 'stays': {
      const city = cleanText(raw['city'], 40);
      if (!city)
        return { kind: 'clarify', question: ASK_STAY_CITY, domain: 'stays' };
      const fromText = text ? parseTravelDates(text, today) : null;
      const iso = /^\d{4}-\d{2}-\d{2}$/;
      const rawIn =
        fromText?.date ??
        (typeof raw['checkIn'] === 'string' && iso.test(raw['checkIn'])
          ? raw['checkIn']
          : undefined);
      const rawOut =
        fromText?.dateTo ??
        (typeof raw['checkOut'] === 'string' && iso.test(raw['checkOut'])
          ? raw['checkOut']
          : undefined);
      const checkIn = rawIn && rawIn >= today ? rawIn : undefined;
      const checkOut =
        rawOut && checkIn && rawOut > checkIn ? rawOut : undefined;
      const guests =
        typeof raw['guests'] === 'number' &&
        Number.isInteger(raw['guests']) &&
        raw['guests'] >= 1 &&
        raw['guests'] <= 20
          ? raw['guests']
          : 2;
      const maxPriceToman = price(raw['maxPriceToman']);
      const sources = Array.isArray(raw['sources'])
        ? [
            ...new Set(
              raw['sources'].filter((s): s is NocheStaySource =>
                (NOCHE_STAY_SOURCES as readonly unknown[]).includes(s),
              ),
            ),
          ]
        : [];
      const sort =
        raw['sort'] === 'cheapest' || raw['sort'] === 'rating'
          ? raw['sort']
          : 'relevance';
      const stays: NocheStaysQuery = {
        city,
        ...(checkIn ? { checkIn } : {}),
        ...(checkOut ? { checkOut } : {}),
        guests,
        ...(maxPriceToman ? { maxPriceToman } : {}),
        ...(sources.length ? { sources } : {}),
        sort,
      };
      return {
        kind: 'stays',
        summary:
          cleanText(raw['summary'], 160) ??
          `اقامتگاه در ${city} (جاباما و جاجیگا)`,
        stays,
        ...(raw['includeWeather'] === true ? { includeWeather: true } : {}),
      };
    }
    case 'borderless': {
      const prompt = cleanText(text, 600);
      if (!prompt)
        return {
          kind: 'clarify',
          question: NOCHE_ASK_WHAT,
          domain: 'borderless',
        };
      return {
        kind: 'borderless',
        summary:
          cleanText(raw['summary'], 160) ??
          'بررسی هوشمند در «نوچه من» با سرویس‌های ایرانی',
        prompt,
      };
    }
    case 'prices': {
      const ids = Array.isArray(raw['ids'])
        ? [
            ...new Set(
              raw['ids'].filter((id): id is NochePriceId =>
                (NOCHE_PRICE_IDS as readonly unknown[]).includes(id),
              ),
            ),
          ]
        : [];
      return {
        kind: 'prices',
        summary: cleanText(raw['summary'], 160) ?? 'قیمت روز طلا، سکه و ارز',
        ...(ids.length ? { ids } : {}),
      };
    }
    default:
      return { kind: 'clarify', question: NOCHE_ASK_WHAT, domain: hint };
  }
}
