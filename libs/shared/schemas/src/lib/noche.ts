import * as z from 'zod/mini';
import type { Role } from './user';

/** Access rollout stages for Noocheh ("نوچه"): starts strictly admin-only, expandable to beta/public later. */
export const NOCHE_ACCESS_MODES = ['admin_only', 'beta', 'public'] as const;
export type NocheAccessMode = (typeof NOCHE_ACCESS_MODES)[number];

/** Role-based gate for Phase 1 (admin-only by default). */
export function canAccessNocheRole(
  role: Role | undefined | null,
  mode: NocheAccessMode = 'admin_only',
): boolean {
  if (mode === 'public') return role === 'ADMIN' || role === 'CUSTOMER';
  return role === 'ADMIN';
}

export const NOCHE_DOMAINS = ['shopping', 'travel'] as const;
export type NocheDomain = (typeof NOCHE_DOMAINS)[number];

export const NOCHE_SHOPPING_SOURCES = ['digikala', 'torob'] as const;
export type NocheShoppingSource = (typeof NOCHE_SHOPPING_SOURCES)[number];

export const NOCHE_TRAVEL_MODES = ['flight', 'train', 'bus'] as const;
export type NocheTravelMode = (typeof NOCHE_TRAVEL_MODES)[number];

export const NOCHE_WATCH_STATUSES = ['idle', 'ok', 'empty', 'error'] as const;
export type NocheWatchStatus = (typeof NOCHE_WATCH_STATUSES)[number];

export const MAX_NOCHE_PRICE_TOMAN = 2_000_000_000;
export const MAX_NOCHE_WATCHES_PER_USER = 20;

const priceTomanField = z
  .number()
  .check(z.int(), z.minimum(0), z.maximum(MAX_NOCHE_PRICE_TOMAN));

export const nocheShoppingQuerySchema = z.object({
  query: z.string().check(z.trim(), z.minLength(1), z.maxLength(120)),
  minPriceToman: z.optional(priceTomanField),
  maxPriceToman: z.optional(priceTomanField),
  sources: z.optional(
    z
      .array(z.enum(NOCHE_SHOPPING_SOURCES))
      .check(z.minLength(1), z.maxLength(2)),
  ),
  sort: z.optional(z.enum(['relevance', 'cheapest'])),
  limit: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(10))),
});
export type NocheShoppingQuery = z.infer<typeof nocheShoppingQuerySchema>;

export const nocheTravelQuerySchema = z.object({
  mode: z.enum(NOCHE_TRAVEL_MODES),
  origin: z.string().check(z.trim(), z.minLength(2), z.maxLength(60)),
  destination: z.string().check(z.trim(), z.minLength(2), z.maxLength(60)),
  /** Gregorian ISO date YYYY-MM-DD (Tehran calendar day). */
  date: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  passengers: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(9))),
  maxPriceToman: z.optional(priceTomanField),
  limit: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(10))),
});
export type NocheTravelQuery = z.infer<typeof nocheTravelQuerySchema>;

export const createNocheWatchSchema = z.object({
  domain: z.enum(NOCHE_DOMAINS),
  title: z.optional(
    z.string().check(z.trim(), z.minLength(1), z.maxLength(160)),
  ),
  shopping: z.optional(nocheShoppingQuerySchema),
  travel: z.optional(nocheTravelQuerySchema),
  /** Strict owner rule: OFF by default; must be explicitly requested by user ("خبرم کن"). */
  notifyOnChange: z.optional(z.boolean()),
  targetPriceToman: z.optional(z.nullable(priceTomanField)),
  refreshIntervalHours: z.optional(
    z.number().check(z.int(), z.minimum(2), z.maximum(6)),
  ),
});
export type CreateNocheWatchInput = z.infer<typeof createNocheWatchSchema>;

export const updateNocheWatchSchema = z.object({
  title: z.optional(
    z.string().check(z.trim(), z.minLength(1), z.maxLength(160)),
  ),
  notifyOnChange: z.optional(z.boolean()),
  targetPriceToman: z.optional(z.nullable(priceTomanField)),
  refreshIntervalHours: z.optional(
    z.number().check(z.int(), z.minimum(2), z.maximum(6)),
  ),
  paused: z.optional(z.boolean()),
});
export type UpdateNocheWatchInput = z.infer<typeof updateNocheWatchSchema>;

export interface NocheShoppingItem {
  id: string;
  source: NocheShoppingSource;
  title: string;
  priceToman: number;
  url: string;
  imageUrl?: string;
  rating?: number;
  shopText?: string;
  inStock: boolean;
}

export interface NocheShoppingResult {
  query: NocheShoppingQuery;
  items: NocheShoppingItem[];
  lowestPriceToman: number | null;
  cached: boolean;
  warnings: string[];
  fetchedAt: string;
}

export interface NocheTravelItem {
  id: string;
  provider: 'alibaba';
  mode: NocheTravelMode;
  title: string;
  carrier: string;
  origin: string;
  destination: string;
  departureTime: string;
  arrivalTime?: string;
  priceToman: number;
  seatsLeft?: number;
  className?: string;
  isCharter?: boolean;
  url: string;
}

export interface NocheTravelResult {
  query: NocheTravelQuery;
  originName: string;
  destinationName: string;
  jalaliDate: string;
  items: NocheTravelItem[];
  lowestPriceToman: number | null;
  cached: boolean;
  warnings: string[];
  fetchedAt: string;
}

export interface NocheWatchSnapshotItem {
  title: string;
  priceToman: number;
  source: string;
  url: string;
  meta?: string;
}

export interface NocheWatchDto {
  id: string;
  domain: NocheDomain;
  title: string;
  query: NocheShoppingQuery | NocheTravelQuery;
  notifyOnChange: boolean;
  targetPriceToman: number | null;
  refreshIntervalHours: number;
  paused: boolean;
  lowestPriceToman: number | null;
  previousLowestPriceToman: number | null;
  resultCount: number;
  topItems: NocheWatchSnapshotItem[];
  lastStatus: NocheWatchStatus;
  lastError: string | null;
  lastCheckedAt: string | null;
  lastNotifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Natural-language request for Noocheh's own AI step (PG-044). The model turns it into a clean shopping or
 * travel query, or one short clarifying question; raw user text never reaches Digikala, Torob or Alibaba.
 */
export const nocheUnderstandSchema = z.object({
  text: z.string().check(z.trim(), z.minLength(1), z.maxLength(600)),
  /** The open tab, a hint only. */
  domain: z.optional(z.enum(NOCHE_DOMAINS)),
});
export type NocheUnderstandInput = z.infer<typeof nocheUnderstandSchema>;

export type NocheUnderstanding =
  | { kind: 'shopping'; summary: string; shopping: NocheShoppingQuery }
  | { kind: 'travel'; summary: string; travel: NocheTravelQuery }
  | { kind: 'clarify'; question: string; domain?: NocheDomain }
  | { kind: 'unsupported'; message: string };
