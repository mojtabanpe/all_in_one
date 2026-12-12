import { Injectable, signal } from '@angular/core';
import type {
  NocheCatalogResult,
  NocheSearchSource,
  NocheTripResult,
} from './noche-search';
import type {
  NocheBorderlessResponse,
  NocheDivarCategory,
  NochePriceId,
  NocheStaySource,
  NocheStaysResult,
  NocheTab,
  NocheTravelMode,
  NocheWeatherResult,
} from '@all-in-one/shared/schemas';

export interface NocheBorderlessEntry {
  id: string;
  prompt: string;
  response: NocheBorderlessResponse;
}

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
  readonly activeTab = signal<Exclude<NocheTab, 'divar'>>('shopping');
  readonly searching = signal(false);
  readonly showDetails = signal(false);

  readonly prompt = signal('');
  readonly conversation = signal('');
  readonly question = signal<string | null>(null);
  readonly answer = signal('');
  readonly understood = signal<string | null>(null);
  readonly notice = signal<string | null>(null);

  readonly shopQuery = signal('');
  readonly shopMaxBudget = signal('');
  readonly shopSources = signal<NocheSearchSource[]>([
    'digikala',
    'torob',
    'divar',
  ]);
  readonly shopMinBudget = signal('');
  readonly shopSort = signal<'relevance' | 'cheapest'>('relevance');
  readonly catalogResult = signal<NocheCatalogResult | null>(null);

  readonly travelMode = signal<NocheTravelMode>('flight');
  readonly travelOrigin = signal('');
  readonly travelDest = signal('');
  readonly travelDate = signal(tomorrowIso());
  readonly travelPassengers = signal('1');
  readonly travelResult = signal<NocheTripResult | null>(null);
  readonly travelDateTo = signal('');

  // Iranian tourism stays (Jabama & Jajiga) + city weather (PG-063)
  readonly stayCity = signal('کیش');
  readonly stayCheckIn = signal('');
  readonly stayCheckOut = signal('');
  readonly stayGuests = signal('2');
  readonly stayMaxBudget = signal('');
  readonly staySources = signal<NocheStaySource[]>(['jabama', 'jajiga']);
  readonly staySort = signal<'relevance' | 'cheapest' | 'rating'>('relevance');
  readonly staysResult = signal<NocheStaysResult | null>(null);
  readonly staysWeather = signal<NocheWeatherResult | null>(null);

  // «بدون مرز» autonomous Iranian AI orchestrator state (PG-063)
  readonly borderlessPrompt = signal('');
  readonly pendingBorderlessPrompt = signal<string | null>(null);
  readonly borderlessRunning = signal(false);
  readonly borderlessTurns = signal<NocheBorderlessEntry[]>([]);

  readonly priceHighlight = signal<NochePriceId[] | null>(null);

  // Filters specific to classified listings.
  readonly divarCity = signal('تهران');
  readonly divarCategory = signal<NocheDivarCategory | ''>('');
  /** PG-062: Divar «آگهی‌دهنده: شخصی» (no agencies, dealers or shops). */
  readonly divarPersonalOnly = signal(false);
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
