import { Injectable, Logger } from '@nestjs/common';
import { AiGateway, parseJsonReply } from '@all-in-one/api/ai';
import { PrismaService } from '@all-in-one/api/db';
import type { Prisma } from '@all-in-one/api/db';
import { addDays, isoDateIn } from '@all-in-one/applets/planner/contracts';
import {
  MAX_NOCHE_SUGGESTIONS,
  type NocheDivarQuery,
  type NochePriceId,
  type NocheShoppingQuery,
  type NocheStaysQuery,
  type NocheSuggestion,
  type NocheSuggestionsResult,
  type NocheTab,
  type NocheTravelMode,
  type NocheTravelQuery,
} from '@all-in-one/shared/schemas';
import { normalizeDateText, parseTravelDates } from './noche-dates';

/**
 * Personal Noocheh suggestions (PG-050). Every search a user runs is saved for that user only; suggestions
 * come only from those saved searches (frequency, recency, time of day, repeats), ranked and phrased by our
 * model with a plain frequency/recency fallback. No history means no suggestions. Nothing here sends a
 * notification or creates a watch.
 */
export type NocheHistoryEntry =
  | { domain: 'shopping'; query: NocheShoppingQuery }
  | { domain: 'travel'; query: NocheTravelQuery & { dateTo?: string } }
  | { domain: 'stays'; query: NocheStaysQuery }
  | { domain: 'divar'; query: NocheDivarQuery }
  | { domain: 'prices'; query: { ids?: NochePriceId[] } };

/** Newest searches kept per user; older ones are deleted. */
export const MAX_NOCHE_HISTORY_ROWS = 300;
/** Searches older than this are deleted and never used. */
export const NOCHE_HISTORY_KEEP_DAYS = 180;
const CACHE_MS = 10 * 60_000;
const MAX_CACHED_USERS = 500;
const MAX_CANDIDATES = 12;
/** A search loses half its weight after this many days. */
const HALF_LIFE_DAYS = 10;
const DAY_MS = 86_400_000;

const MODE_FA: Record<NocheTravelMode, string> = {
  flight: 'پرواز',
  train: 'قطار',
  bus: 'اتوبوس',
};
const PRICES_TEXT = 'قیمت طلا و دلار امروز';

const tehranHour = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  hourCycle: 'h23',
  timeZone: 'Asia/Tehran',
});
const tehranWeekday = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  timeZone: 'Asia/Tehran',
});

const fa = (n: number) => n.toLocaleString('fa-IR', { useGrouping: false });

/** Lower case, Persian letters and ASCII digits, single spaces: two spellings of one search match. */
export function normalizeSearchText(text: string): string {
  return normalizeDateText(text).toLowerCase().replace(/\s+/g, ' ').trim();
}

export function tomanText(toman: number): string {
  if (toman >= 1_000_000_000 && toman % 1_000_000_000 === 0)
    return `${fa(toman / 1_000_000_000)} میلیارد`;
  if (toman >= 1_000_000 && toman % 1_000_000 === 0)
    return `${fa(toman / 1_000_000)} میلیون`;
  if (toman >= 1_000 && toman % 1_000 === 0)
    return `${fa(toman / 1_000)} هزار تومان`;
  return `${fa(toman)} تومان`;
}

/** Groups repeats of one search; dates are left out so the same route on another day still counts. */
export function historyKey(entry: NocheHistoryEntry): string {
  const n = normalizeSearchText;
  let key: string;
  switch (entry.domain) {
    case 'shopping':
      key = `shopping|${n(entry.query.query)}|${entry.query.maxPriceToman ?? ''}`;
      break;
    case 'travel':
      key = `travel|${entry.query.mode}|${n(entry.query.origin)}|${n(entry.query.destination)}`;
      break;
    case 'stays':
      key = `stays|${n(entry.query.city)}|${entry.query.maxPriceToman ?? ''}`;
      break;
    case 'divar':
      key = `divar|${n(entry.query.query)}|${n(entry.query.city)}|${entry.query.category ?? ''}|${entry.query.maxPriceToman ?? ''}`;
      break;
    case 'prices':
      key = 'prices';
      break;
  }
  return key.slice(0, 200);
}

function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** "امروز", "فردا", "۳ روز دیگه", "از امروز تا ۴ روز دیگه": relative to the day it was searched, so it never points to the past. */
export function travelWhen(
  query: { date: string; dateTo?: string },
  searchedOn: string,
): string {
  const offset = Math.max(0, dayDiff(searchedOn, query.date));
  const span = query.dateTo
    ? Math.max(0, dayDiff(query.date, query.dateTo))
    : 0;
  if (span > 0)
    return offset === 0
      ? `از امروز تا ${fa(span)} روز دیگه`
      : `${fa(offset)} تا ${fa(offset + span)} روز دیگه`;
  if (offset === 0) return 'امروز';
  if (offset === 1) return 'فردا';
  if (offset === 2) return 'پس‌فردا';
  return `${fa(offset)} روز دیگه`;
}

/** The request text a suggestion puts back in the Noocheh box. */
export function suggestionText(
  entry: NocheHistoryEntry,
  searchedOn: string,
): string {
  switch (entry.domain) {
    case 'shopping': {
      const max = entry.query.maxPriceToman;
      return `${entry.query.query}${max ? ` تا ${tomanText(max)}` : ''}`;
    }
    case 'travel': {
      const q = entry.query;
      const pax =
        q.passengers && q.passengers > 1 ? ` برای ${fa(q.passengers)} نفر` : '';
      return `${MODE_FA[q.mode]} ${q.origin} به ${q.destination} ${travelWhen(q, searchedOn)}${pax}`;
    }
    case 'stays': {
      const max = entry.query.maxPriceToman;
      return `اقامتگاه در ${entry.query.city}${max ? ` تا ${tomanText(max)}` : ''}`;
    }
    case 'divar': {
      const max = entry.query.maxPriceToman;
      return `${entry.query.query} در ${entry.query.city}${max ? ` تا ${tomanText(max)}` : ''}`;
    }
    case 'prices':
      return PRICES_TEXT;
  }
}

/** Words that must stay in a rephrased suggestion, so the model cannot swap the product, route or budget. */
function anchors(entry: NocheHistoryEntry): string[] {
  const words = (text: string) =>
    normalizeSearchText(text)
      .split(' ')
      .filter((w) => w.length >= 2);
  const budget = (max?: number) =>
    max ? [normalizeSearchText(tomanText(max).split(' ')[0])] : [];
  switch (entry.domain) {
    case 'shopping':
      return [
        ...words(entry.query.query),
        ...budget(entry.query.maxPriceToman),
      ];
    case 'travel':
      return [
        normalizeSearchText(entry.query.origin),
        normalizeSearchText(entry.query.destination),
      ];
    case 'stays':
      return [
        normalizeSearchText(entry.query.city),
        ...budget(entry.query.maxPriceToman),
      ];
    case 'divar':
      return [
        ...words(entry.query.query),
        normalizeSearchText(entry.query.city),
        ...budget(entry.query.maxPriceToman),
      ];
    case 'prices':
      return ['قیمت'];
  }
}

export interface HistoryRow {
  domain: string;
  key: string;
  queryJson: unknown;
  resultCount: number | null;
  createdAt: Date;
}

export interface SuggestionCandidate {
  id: string;
  key: string;
  domain: NocheTab;
  entry: NocheHistoryEntry;
  searchedOn: string;
  text: string;
  reason: string;
  score: number;
  count: number;
  countThisWeek: number;
  lastDaysAgo: number;
  typicalHour: number | null;
  lastResultCount: number | null;
  watched: boolean;
}

function toEntry(row: HistoryRow): NocheHistoryEntry | null {
  const query = row.queryJson;
  if (!query || typeof query !== 'object') return null;
  switch (row.domain) {
    case 'shopping':
    case 'travel':
    case 'stays':
    case 'divar':
    case 'prices':
      return { domain: row.domain, query } as NocheHistoryEntry;
    default:
      return null;
  }
}

/** Most common hour (Tehran) of a group's searches, when at least two share it. */
function commonHour(hours: number[]): number | null {
  const counts = new Map<number, number>();
  for (const h of hours) counts.set(h, (counts.get(h) ?? 0) + 1);
  let best: number | null = null;
  let bestCount = 1;
  for (const [h, c] of counts)
    if (c > bestCount) {
      best = h;
      bestCount = c;
    }
  return best;
}

const hourGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
};

/**
 * Plain ranking from this user's own rows: recency-weighted frequency, a lift when the user usually searches
 * at this hour, lower weight when every try came back empty or a watch card already covers it.
 */
export function buildCandidates(
  rows: HistoryRow[],
  watchedKeys: ReadonlySet<string>,
  now: Date,
): SuggestionCandidate[] {
  const groups = new Map<string, HistoryRow[]>();
  for (const row of rows) {
    const list = groups.get(row.key);
    if (list) list.push(row);
    else groups.set(row.key, [row]);
  }
  const hourNow = Number(tehranHour.format(now));
  const candidates: SuggestionCandidate[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const latest = list[0];
    const entry = toEntry(latest);
    if (!entry) continue;
    const ages = list.map((r) =>
      Math.max(0, (now.getTime() - r.createdAt.getTime()) / DAY_MS),
    );
    let score = ages.reduce(
      (sum, age) => sum + Math.pow(0.5, age / HALF_LIFE_DAYS),
      0,
    );
    const typicalHour = commonHour(
      list.map((r) => Number(tehranHour.format(r.createdAt))),
    );
    const atThisHour =
      typicalHour !== null && hourGap(typicalHour, hourNow) <= 2;
    if (atThisHour) score *= 1.3;
    const allEmpty = list.every((r) => r.resultCount === 0);
    if (allEmpty) score *= 0.6;
    const watched = watchedKeys.has(key);
    if (watched) score *= 0.7;
    const countThisWeek = ages.filter((a) => a <= 7).length;
    const reason =
      countThisWeek >= 2
        ? `این هفته ${fa(countThisWeek)} بار گشتی`
        : atThisHour
          ? 'معمولاً همین ساعت می‌گردی'
          : list.length >= 2
            ? `${fa(list.length)} بار گشتی`
            : 'جست‌وجوی اخیرت';
    candidates.push({
      id: '',
      key,
      domain: entry.domain,
      entry,
      searchedOn: isoDateIn(latest.createdAt),
      text: suggestionText(entry, isoDateIn(latest.createdAt)),
      reason,
      score,
      count: list.length,
      countThisWeek,
      lastDaysAgo: Math.floor(ages[0]),
      typicalHour,
      lastResultCount: latest.resultCount,
      watched,
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates
    .slice(0, MAX_CANDIDATES)
    .map((c, i) => ({ ...c, id: `c${i + 1}` }));
}

function toSuggestion(c: SuggestionCandidate, today: string): NocheSuggestion {
  const { entry, text: summary } = c;
  const replayDate = (date: string) =>
    addDays(today, Math.max(0, dayDiff(c.searchedOn, date)));
  let search: NonNullable<NocheSuggestion['search']>;
  switch (entry.domain) {
    case 'shopping':
      search = { kind: 'shopping', summary, shopping: entry.query };
      break;
    case 'divar':
      search = { kind: 'divar', summary, divar: entry.query };
      break;
    case 'travel': {
      const { date, dateTo, ...route } = entry.query;
      search = {
        kind: 'travel',
        summary,
        travel: { ...route, date: replayDate(date) },
        ...(dateTo && { dateTo: replayDate(dateTo) }),
      };
      break;
    }
    case 'stays': {
      const { checkIn, checkOut, ...stays } = entry.query;
      search = {
        kind: 'stays',
        summary,
        stays: {
          ...stays,
          ...(checkIn && { checkIn: replayDate(checkIn) }),
          ...(checkOut && { checkOut: replayDate(checkOut) }),
        },
      };
      break;
    }
    case 'prices':
      search = { kind: 'prices', summary, ...entry.query };
      break;
  }
  return { id: c.id, domain: c.domain, text: c.text, reason: c.reason, search };
}

/** Keeps a model phrasing only when it still names the same item, route, budget and days. */
export function acceptPhrasing(
  candidate: SuggestionCandidate,
  text: unknown,
  today: string,
): string {
  if (typeof text !== 'string') return candidate.text;
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length < 3 || clean.length > 80) return candidate.text;
  const normalized = normalizeSearchText(clean);
  if (!anchors(candidate.entry).every((a) => normalized.includes(a)))
    return candidate.text;
  if (candidate.entry.domain === 'travel') {
    const want = parseTravelDates(candidate.text, today);
    const got = parseTravelDates(clean, today);
    if (
      !want ||
      !got ||
      want.date !== got.date ||
      (want.dateTo ?? '') !== (got.dateTo ?? '')
    )
      return candidate.text;
  }
  return clean;
}

/** Turns the model's reply into suggestions; only candidate ids count, gaps are filled by the plain order. */
export function interpretSuggestionReply(
  raw: Record<string, unknown> | null,
  candidates: SuggestionCandidate[],
  today: string,
): NocheSuggestion[] | null {
  const list = raw?.['suggestions'];
  if (!Array.isArray(list)) return null;
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const picked: NocheSuggestion[] = [];
  const used = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const candidate =
      typeof rec['id'] === 'string' ? byId.get(rec['id']) : undefined;
    if (!candidate || used.has(candidate.id)) continue;
    used.add(candidate.id);
    const reason =
      typeof rec['reason'] === 'string' &&
      rec['reason'].trim().length >= 2 &&
      rec['reason'].trim().length <= 60
        ? rec['reason'].trim()
        : candidate.reason;
    picked.push({
      ...toSuggestion(candidate, today),
      text: acceptPhrasing(candidate, rec['text'], today),
      reason,
    });
    if (picked.length >= MAX_NOCHE_SUGGESTIONS) break;
  }
  if (picked.length === 0) return null;
  const want = Math.min(3, candidates.length);
  for (const c of candidates) {
    if (picked.length >= want) break;
    if (!used.has(c.id)) {
      used.add(c.id);
      picked.push(toSuggestion(c, today));
    }
  }
  return picked;
}

function rankingPrompt(): string {
  return `You pick personal suggestions for Noocheh (نوچه), an Iranian shopping, travel-ticket, Divar classifieds and gold/currency price finder.
You get ONLY this user's own past searches, grouped, with how often and how recently they searched, the hour they usually search, the last result count and whether a watch card already covers it, plus the current Tehran weekday and hour.
Pick the ${MAX_NOCHE_SUGGESTIONS} (or fewer when fewer exist, at least 3 when 3 exist) most useful ones for right now, best first: frequent and recent searches, routines at this hour or weekday, repeated routes or products worth checking again. Prefer items with results over items that kept coming back empty.
Rules:
- Use ONLY ids from the list. Never invent a product, city, route, budget or date that is not in the list.
- "text" is the request the user will send again: short natural Persian (max 70 characters). Keep the same product words, cities, budget and day words as the candidate text; you may only reorder or smooth it.
- "reason" is a very short friendly Persian reason (max 40 characters), e.g. «این هفته سه بار گشتی».
Reply with ONE JSON object only: {"suggestions":[{"id":"c1","text":"...","reason":"..."}]}`;
}

@Injectable()
export class NocheHistoryService {
  private readonly logger = new Logger(NocheHistoryService.name);
  private readonly cache = new Map<
    string,
    { at: number; result: NocheSuggestionsResult }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGateway,
  ) {}

  /** Saves one search for this user. Never throws: a failed save must not fail the search itself. */
  async record(
    userId: string,
    entry: NocheHistoryEntry,
    resultCount?: number | null,
    now = new Date(),
  ): Promise<void> {
    try {
      await this.prisma.nocheSearch.create({
        data: {
          userId,
          domain: entry.domain,
          key: historyKey(entry),
          queryJson: entry.query as unknown as Prisma.InputJsonValue,
          resultCount: resultCount ?? null,
        },
      });
      this.cache.delete(userId);
      await this.prune(userId, now);
    } catch (error) {
      this.logger.warn(`Noche history save failed: ${String(error)}`);
    }
  }

  private async prune(userId: string, now: Date): Promise<void> {
    const cutoff = new Date(now.getTime() - NOCHE_HISTORY_KEEP_DAYS * DAY_MS);
    const over = await this.prisma.nocheSearch.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip: MAX_NOCHE_HISTORY_ROWS,
      take: 1,
      select: { createdAt: true },
    });
    await this.prisma.nocheSearch.deleteMany({
      where: {
        userId,
        OR: [
          { createdAt: { lt: cutoff } },
          ...(over[0] ? [{ createdAt: { lte: over[0].createdAt } }] : []),
        ],
      },
    });
  }

  /** Deletes every saved search of this user. */
  async clear(userId: string): Promise<{ ok: true; deleted: number }> {
    const { count } = await this.prisma.nocheSearch.deleteMany({
      where: { userId },
    });
    this.cache.delete(userId);
    return { ok: true, deleted: count };
  }

  async suggestions(
    userId: string,
    now = new Date(),
  ): Promise<NocheSuggestionsResult> {
    const cached = this.cache.get(userId);
    if (
      cached &&
      now.getTime() - cached.at < CACHE_MS &&
      isoDateIn(new Date(cached.at)) === isoDateIn(now)
    )
      return cached.result;

    const cutoff = new Date(now.getTime() - NOCHE_HISTORY_KEEP_DAYS * DAY_MS);
    const rows: HistoryRow[] = await this.prisma.nocheSearch.findMany({
      where: { userId, createdAt: { gte: cutoff } },
      orderBy: { createdAt: 'desc' },
      take: MAX_NOCHE_HISTORY_ROWS,
      select: {
        domain: true,
        key: true,
        queryJson: true,
        resultCount: true,
        createdAt: true,
      },
    });
    if (rows.length === 0)
      return { suggestions: [], historyCount: 0, source: 'none' };

    const watches = await this.prisma.nocheWatch.findMany({
      where: { userId },
      select: { domain: true, queryJson: true },
    });
    const watchedKeys = new Set(
      watches.flatMap((w) => {
        const entry = toEntry({
          domain: w.domain,
          key: '',
          queryJson: w.queryJson,
          resultCount: null,
          createdAt: now,
        });
        return entry ? [historyKey(entry)] : [];
      }),
    );
    const candidates = buildCandidates(rows, watchedKeys, now);
    const plain = candidates
      .slice(0, MAX_NOCHE_SUGGESTIONS)
      .map((candidate) => toSuggestion(candidate, isoDateIn(now)));
    let result: NocheSuggestionsResult = {
      suggestions: plain,
      historyCount: rows.length,
      source: 'history',
    };
    if (candidates.length >= 2) {
      const ranked = await this.rankWithModel(userId, candidates, now);
      if (ranked) result = { ...result, suggestions: ranked, source: 'ai' };
    }
    if (this.cache.size >= MAX_CACHED_USERS) this.cache.clear();
    this.cache.set(userId, { at: now.getTime(), result });
    return result;
  }

  private async rankWithModel(
    userId: string,
    candidates: SuggestionCandidate[],
    now: Date,
  ): Promise<NocheSuggestion[] | null> {
    const payload = {
      now: `${tehranWeekday.format(now)} ${tehranHour.format(now)}:00 Tehran`,
      candidates: candidates.map((c) => ({
        id: c.id,
        domain: c.domain,
        text: c.text,
        searches: c.count,
        searchesThisWeek: c.countThisWeek,
        lastSearchedDaysAgo: c.lastDaysAgo,
        usualHour: c.typicalHour,
        lastResultCount: c.lastResultCount,
        hasWatchCard: c.watched,
      })),
    };
    try {
      const reply = await this.gateway.chat(
        userId,
        [
          { role: 'system', content: rankingPrompt() },
          { role: 'user', content: JSON.stringify(payload) },
        ],
        { temperature: 0.3, timeout: 12_000, meter: false },
      );
      const parsed = reply.content
        ? parseJsonReply<Record<string, unknown>>(reply.content)
        : null;
      const picked = interpretSuggestionReply(
        parsed,
        candidates,
        isoDateIn(now),
      );
      if (!picked)
        this.logger.warn(
          'Noche suggestions: unusable model reply, plain order used',
        );
      return picked;
    } catch (error) {
      this.logger.warn(`Noche suggestions model failed: ${String(error)}`);
      return null;
    }
  }
}
