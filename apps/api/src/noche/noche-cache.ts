import { Injectable } from '@nestjs/common';

interface CacheEntry<T> {
  value: T;
  storedAt: number;
  expiresAt: number;
}

const MAX_ENTRIES = 500;

/**
 * Shared in-memory TTL cache with in-flight request deduplication.
 * Prevents hammering Digikala, Torob, and Alibaba when multiple queries or watch cards
 * ask for the same product or route within the cache window (15–60 minutes).
 */
@Injectable()
export class NocheCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  async getOrFetch<T>(
    key: string,
    ttlMs: number,
    fetcher: () => Promise<T>,
    options?: {
      force?: boolean;
      maxAgeMs?: number;
      cacheIf?: (value: T) => boolean;
    },
  ): Promise<{ value: T; cached: boolean }> {
    const now = Date.now();
    if (!options?.force) {
      const existing = this.store.get(key);
      if (existing && existing.expiresAt > now) {
        const freshEnough =
          options?.maxAgeMs === undefined ||
          now - existing.storedAt < options.maxAgeMs;
        if (freshEnough) {
          return { value: existing.value as T, cached: true };
        }
      } else if (existing) {
        this.store.delete(key);
      }

      const pending = this.inFlight.get(key);
      if (pending) {
        return { value: (await pending) as T, cached: true };
      }
    }

    const promise = (async () => {
      const value = await fetcher();
      if (!options?.cacheIf || options.cacheIf(value)) {
        this.set(key, value, ttlMs);
      }
      return value;
    })();

    this.inFlight.set(key, promise);
    try {
      const value = await promise;
      return { value, cached: false };
    } finally {
      if (this.inFlight.get(key) === promise) {
        this.inFlight.delete(key);
      }
    }
  }

  private set<T>(key: string, value: T, ttlMs: number): void {
    if (this.store.size >= MAX_ENTRIES) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    const now = Date.now();
    this.store.set(key, { value, storedAt: now, expiresAt: now + ttlMs });
  }

  clear(): void {
    this.store.clear();
    this.inFlight.clear();
  }
}
