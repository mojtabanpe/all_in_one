import { Injectable, signal } from '@angular/core';
import type { NocheDivarRequest } from './noche-divar';
import type {
  NocheDivarCategory,
  NocheDivarResult,
  NochePriceId,
  NocheShoppingResult,
  NocheShoppingSource,
  NocheTab,
  NocheTravelMode,
  NocheTravelRangeResult,
  NocheTravelResult,
} from '@all-in-one/shared/schemas';

function tomorrowIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + 86_400_000));
}

/** Everything a Noche search leaves on screen: forms, the AI step and the last results. */
export class NocheSessionState {
  readonly activeTab = signal<NocheTab>('shopping');
  readonly showDetails = signal(false);

  readonly prompt = signal('');
  readonly conversation = signal('');
  readonly question = signal<string | null>(null);
  readonly answer = signal('');
  readonly understood = signal<string | null>(null);
  readonly notice = signal<string | null>(null);

  readonly shopQuery = signal('');
  readonly shopMaxBudget = signal('');
  readonly shopSource = signal<'all' | NocheShoppingSource>('all');
  readonly shopSort = signal<'relevance' | 'cheapest'>('relevance');
  readonly shoppingResult = signal<NocheShoppingResult | null>(null);

  readonly travelMode = signal<NocheTravelMode>('flight');
  readonly travelOrigin = signal('تهران');
  readonly travelDest = signal('مشهد');
  readonly travelDate = signal(tomorrowIso());
  readonly travelPassengers = signal('1');
  readonly travelResult = signal<NocheTravelResult | null>(null);
  readonly travelDateTo = signal('');
  readonly travelRange = signal<NocheTravelRangeResult | null>(null);

  readonly divarRequest = signal<NocheDivarRequest | null>(null);
  readonly priceHighlight = signal<NochePriceId[] | null>(null);

  // Divar panel (its own form and last result)
  readonly divarQuery = signal('');
  readonly divarCity = signal('تهران');
  readonly divarCategory = signal<NocheDivarCategory | ''>('');
  readonly divarMinPrice = signal('');
  readonly divarMaxPrice = signal('');
  readonly divarResult = signal<NocheDivarResult | null>(null);
  /** The last AI request the Divar panel already ran, so coming back does not search again. */
  divarHandled: NocheDivarRequest | null = null;
  requestSeq = 0;
}

/**
 * Keeps the Noche page state while the user visits other tabs (PG-051): the page component is
 * destroyed on every tab switch, so its search would otherwise be lost. Memory only, never stored,
 * and dropped when another account signs in.
 */
@Injectable({ providedIn: 'root' })
export class NocheSession {
  private owner: string | null = null;
  private state = new NocheSessionState();

  /** The state for this user; a different (or no) user starts from a clean page. */
  for(userId: string | null | undefined): NocheSessionState {
    const id = userId ?? null;
    if (id !== this.owner) {
      this.owner = id;
      this.state = new NocheSessionState();
    }
    return this.state;
  }
}
