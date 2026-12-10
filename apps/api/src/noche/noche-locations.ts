import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { NocheTravelMode } from '@all-in-one/shared/schemas';
import { ALIBABA_TRAIN_STATIONS } from './alibaba-train-stations';
import { normalizeCityKey, resolveIranCity } from './iran-cities';
import { NocheCache } from './noche-cache';
import { NOCHE_FETCH, type NocheFetchFn } from './noche-shopping.client';

const LOCATIONS_TTL_MS = 24 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_OPTIONS = 4;

const ALIBABA_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Origin: 'https://www.alibaba.ir',
  Referer: 'https://www.alibaba.ir/',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

export const NOCHE_MODE_LABEL: Record<NocheTravelMode, string> = {
  flight: 'پرواز',
  train: 'قطار',
  bus: 'اتوبوس',
};

/** A city as Alibaba knows it for one travel mode. */
export interface TravelPlace {
  nameFa: string;
  /** Code Alibaba's search API takes (IATA, numeric train code, bus city code). */
  searchCode: string;
  /** Code in Alibaba's booking page address (IATA, station code, bus city code). */
  routeCode: string;
}

export type PlaceLookup =
  | { status: 'ok'; place: TravelPlace }
  | { status: 'ambiguous'; options: string[] }
  | { status: 'no_service'; nameFa: string }
  | { status: 'not_found' };

/** One entry of a mode's location list, before matching. */
interface Candidate {
  name: string;
  names: string[];
  province?: string;
  place: TravelPlace;
}

interface AirportRaw {
  name?: string;
  domainCode?: string;
  displayName?: { language?: string; value?: string }[];
}

interface BusStationRaw {
  parentId?: number | null;
  domainCode?: string;
  name?: string;
  province?: { name?: string };
  country?: { domainCode?: string };
  displayNames?: { language?: string; value?: string }[];
}

/**
 * Finds any city Alibaba sells tickets for, using Alibaba's own location data:
 * the domestic airport list (flights), the station list shipped in its website (trains)
 * and its terminal search (buses). The fixed city list is only a spelling helper.
 */
@Injectable()
export class NocheLocationsService {
  private readonly logger = new Logger(NocheLocationsService.name);
  private readonly fetchFn: NocheFetchFn;

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  /** Resolves a typed city name for one travel mode. */
  async resolve(input: string, mode: NocheTravelMode): Promise<PlaceLookup> {
    const raw = normalizeCityKey(input).replace(/^(شهر|استان)\s+/, '');
    if (!raw) return { status: 'not_found' };
    const known = resolveIranCity(raw);
    // Fast path: well-known cities need no lookup.
    const code =
      mode === 'flight' ? known?.iata : mode === 'bus' ? known?.busCode : null;
    if (known && code)
      return {
        status: 'ok',
        place: { nameFa: known.nameFa, searchCode: code, routeCode: code },
      };
    // Known spellings ("تهرون", "Mashhad") become the Persian name Alibaba uses.
    const key = normalizeCityKey(known?.nameFa ?? raw);

    const found = await this.match(key, mode);
    if (found.status !== 'not_found') return found;

    // Not served in this mode: say so if Alibaba knows the city in another mode.
    for (const other of (['flight', 'train', 'bus'] as const).filter(
      (m) => m !== mode,
    )) {
      const elsewhere = await this.match(key, other);
      if (elsewhere.status === 'ok')
        return { status: 'no_service', nameFa: elsewhere.place.nameFa };
      if (elsewhere.status === 'ambiguous') return elsewhere;
    }
    return known
      ? { status: 'no_service', nameFa: known.nameFa }
      : { status: 'not_found' };
  }

  private async match(
    key: string,
    mode: NocheTravelMode,
  ): Promise<PlaceLookup> {
    const candidates = await this.candidates(key, mode);
    return pickPlace(key, candidates);
  }

  private async candidates(
    key: string,
    mode: NocheTravelMode,
  ): Promise<Candidate[]> {
    if (mode === 'train') return trainCandidates();
    if (mode === 'flight') return this.airportCandidates();
    return this.busCandidates(key);
  }

  private async airportCandidates(): Promise<Candidate[]> {
    try {
      const { value } = await this.cache.getOrFetch(
        'noche-loc:airports',
        LOCATIONS_TTL_MS,
        async () => {
          const body = (await this.getJson(
            'https://ws.alibaba.ir/api/v1/basic-info/airports/domestic',
          )) as { result?: AirportRaw[] };
          const list = Array.isArray(body?.result) ? body.result : [];
          return list.flatMap((a): Candidate[] =>
            a.name && a.domainCode
              ? [
                  {
                    name: a.name,
                    names: [
                      a.name,
                      a.domainCode,
                      ...(a.displayName ?? []).map((d) => d.value ?? ''),
                    ],
                    place: {
                      nameFa: a.name,
                      searchCode: a.domainCode,
                      routeCode: a.domainCode,
                    },
                  },
                ]
              : [],
          );
        },
        { cacheIf: (list) => list.length > 0 },
      );
      return value;
    } catch (error) {
      this.logger.warn(`Noche airports list failed: ${String(error)}`);
      return [];
    }
  }

  private async busCandidates(key: string): Promise<Candidate[]> {
    // Alibaba's terminal search matches one name, so "سیرجان کرمان" is looked up word by word.
    const terms = [key, ...key.split(' ').filter((w) => w.length >= 2)];
    const seen = new Set<string>();
    const out: Candidate[] = [];
    for (const term of [...new Set(terms)].slice(0, 4)) {
      for (const c of await this.busSearch(term)) {
        if (seen.has(c.place.searchCode)) continue;
        seen.add(c.place.searchCode);
        out.push(c);
      }
      if (out.length && term === key) break;
    }
    return out;
  }

  private async busSearch(term: string): Promise<Candidate[]> {
    try {
      const { value } = await this.cache.getOrFetch(
        `noche-loc:bus:${term}`,
        LOCATIONS_TTL_MS,
        async () => {
          const filter = `containsall={ct:'${term.replace(/['{}]/g, '')}'}`;
          const body = (await this.getJson(
            `https://ws.alibaba.ir/api/v1/bus/stations?filter=${encodeURIComponent(filter)}`,
          )) as { success?: boolean; result?: { items?: BusStationRaw[] } };
          if (body?.success === false) throw new Error('bus stations refused');
          const items = Array.isArray(body?.result?.items)
            ? body.result.items
            : [];
          return items.flatMap((s): Candidate[] => {
            if (!s.name || !s.domainCode || s.parentId) return [];
            if (s.country?.domainCode && s.country.domainCode !== 'IRN')
              return [];
            const name = s.name.replace(/\(.*$/, '').trim();
            const province = s.province?.name?.replace(/^استان\s*/, '').trim();
            return [
              {
                name,
                names: [
                  name,
                  ...(s.displayNames ?? []).map((d) => d.value ?? ''),
                ],
                province: province || undefined,
                place: {
                  nameFa: name,
                  searchCode: s.domainCode,
                  routeCode: s.domainCode,
                },
              },
            ];
          });
        },
      );
      return value;
    } catch (error) {
      this.logger.warn(`Noche bus stations failed: ${String(error)}`);
      return [];
    }
  }

  private async getJson(url: string): Promise<unknown> {
    const resp = await this.fetchFn(url, {
      headers: ALIBABA_HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return JSON.parse(await resp.text());
  }
}

function trainCandidates(): Candidate[] {
  return ALIBABA_TRAIN_STATIONS.map(([name, routeCode, trainCode]) => ({
    name,
    names: [name, routeCode],
    place: { nameFa: name, searchCode: String(trainCode), routeCode },
  }));
}

/**
 * Picks the city the user meant. An exact name wins; otherwise a single partial match
 * ("کرمانش" → کرمانشاه, "سیرجان کرمان" → سیرجان in Kerman province) is used, and several
 * matches become a short list for the user to choose from.
 */
export function pickPlace(key: string, candidates: Candidate[]): PlaceLookup {
  const norm = (s: string) => normalizeCityKey(s.replace(/\s*\(.*$/, ''));
  const keyTight = key.replace(/\s/g, '');

  const exact = candidates.filter((c) =>
    c.names.some((n) => n && norm(n).replace(/\s/g, '') === keyTight),
  );
  if (exact.length) return choose(exact);

  // The user added the province ("سیرجان کرمان", "سیرجانِ کرمان").
  const withProvince = candidates.filter((c) => {
    const name = norm(c.name);
    if (!c.province || !key.includes(name)) return false;
    const rest = key
      .replace(name, ' ')
      .replace(/استان|شهر|[،,\-()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return rest === normalizeCityKey(c.province);
  });
  if (withProvince.length) return choose(withProvince);

  if (key.length < 2) return { status: 'not_found' };
  const words = ` ${key} `;
  // The city name leads and something follows ("سیرجان کرمان" → سیرجان).
  const leading = candidates.filter((c) =>
    c.names.some((n) => {
      const name = norm(n);
      return name.length >= 2 && words.startsWith(` ${name} `);
    }),
  );
  if (leading.length) return choose(leading);
  // A started name ("کرمانش") or a whole-word name inside a longer phrase.
  const partial = candidates.filter((c) =>
    c.names.some((n) => {
      const name = norm(n);
      return (
        name.length >= 2 &&
        (name.startsWith(key) || words.includes(` ${name} `))
      );
    }),
  );
  if (partial.length) return choose(partial);
  return { status: 'not_found' };
}

function choose(matches: Candidate[]): PlaceLookup {
  const distinct = new Map<string, Candidate>();
  for (const m of matches) {
    // Two airports of one city (or a station listed twice) are the same choice.
    const id = `${normalizeCityKey(m.name)}|${m.province ?? ''}`;
    if (!distinct.has(id)) distinct.set(id, m);
  }
  const list = [...distinct.values()];
  if (list.length === 1) return { status: 'ok', place: list[0].place };
  const sameName =
    new Set(list.map((c) => normalizeCityKey(c.name))).size === 1;
  return {
    status: 'ambiguous',
    options: list
      .slice(0, MAX_OPTIONS)
      .map((c) =>
        sameName && c.province ? `${c.name} ${c.province}` : c.name,
      ),
  };
}

/** The user-facing line for a city that could not be used as typed. */
export function placeMessage(
  lookup: Exclude<PlaceLookup, { status: 'ok' }>,
  typed: string,
  mode: NocheTravelMode,
): string {
  switch (lookup.status) {
    case 'ambiguous':
      return ambiguityQuestion(lookup.options);
    case 'no_service': {
      const others = (['flight', 'train', 'bus'] as const)
        .filter((m) => m !== mode)
        .map((m) => NOCHE_MODE_LABEL[m])
        .join(' یا ');
      return `علی‌بابا برای «${lookup.nameFa}» ${NOCHE_MODE_LABEL[mode]} ندارد؛ ${others} را امتحان کن.`;
    }
    default:
      return `شهر «${typed.trim()}» را در علی‌بابا پیدا نکردم؛ نامش را دقیق‌تر بنویس.`;
  }
}

/** One short question for a city that matched several places. */
export function ambiguityQuestion(options: string[]): string {
  if (options.length === 1) return `منظورت ${options[0]} است؟`;
  return `منظورت کدام است: ${options.join('، ')}؟`;
}
