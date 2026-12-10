import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import {
  canAccessNocheRole,
  type NocheWatchDto,
} from '@all-in-one/shared/schemas';
import {
  API_BASE_URL,
  AssistantStore,
  AuthStore,
} from '@all-in-one/web/shared';
import { nocheGuard } from './noche.guard';
import { NochePage } from './noche';

describe('nocheGuard', () => {
  afterEach(() => TestBed.resetTestingModule());

  function runGuard(user: { role: 'ADMIN' | 'CUSTOMER' } | null) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthStore,
          useValue: { load: vi.fn().mockResolvedValue(user) },
        },
      ],
    });
    const router = TestBed.inject(Router);
    return TestBed.runInInjectionContext(async () => {
      const res = await nocheGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/noche' } as RouterStateSnapshot,
      );
      return { res, router };
    });
  }

  it('allows ADMIN users', async () => {
    const { res } = await runGuard({ role: 'ADMIN' });
    expect(res).toBe(true);
    expect(canAccessNocheRole('ADMIN')).toBe(true);
  });

  it('redirects CUSTOMER users to home', async () => {
    const { res, router } = await runGuard({ role: 'CUSTOMER' });
    expect(res).toBeInstanceOf(UrlTree);
    expect(router.serializeUrl(res as UrlTree)).toBe('/');
    expect(canAccessNocheRole('CUSTOMER')).toBe(false);
  });

  it('redirects unauthenticated users to login', async () => {
    const { res, router } = await runGuard(null);
    expect(res).toBeInstanceOf(UrlTree);
    expect(router.serializeUrl(res as UrlTree)).toContain('/login');
  });
});

describe('NochePage', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('pins shopping watch with notifyOnChange=false by default and toggles opt-in alert explicitly', async () => {
    const ask = vi.fn();
    TestBed.configureTestingModule({
      imports: [NochePage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: AssistantStore, useValue: { ask } },
      ],
    });
    const fixture = TestBed.createComponent(NochePage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    const sampleWatch: NocheWatchDto = {
      id: '11111111-1111-1111-1111-111111111111',
      domain: 'shopping',
      title: 'گوشی سامسونگ',
      query: { query: 'گوشی سامسونگ', sort: 'cheapest' },
      notifyOnChange: false,
      targetPriceToman: null,
      refreshIntervalHours: 4,
      paused: false,
      lowestPriceToman: 25_000_000,
      previousLowestPriceToman: null,
      resultCount: 2,
      topItems: [],
      lastStatus: 'ok',
      lastError: null,
      lastCheckedAt: new Date().toISOString(),
      lastNotifiedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    http.expectOne('/api/noche/watches').flush([sampleWatch]);
    await fixture.whenStable();
    fixture.detectChanges();

    // Verify pinning sends notifyOnChange: false
    const comp = fixture.componentInstance as unknown as {
      pinShopping: (r: unknown) => Promise<void>;
      toggleNotify: (w: NocheWatchDto, enabled: boolean) => Promise<void>;
    };
    const pinPromise = comp.pinShopping({
      query: { query: 'گوشی سامسونگ', sort: 'cheapest' },
      items: [],
      lowestPriceToman: null,
      cached: false,
      warnings: [],
      fetchedAt: new Date().toISOString(),
    });
    const pinReq = http.expectOne('/api/noche/watches');
    expect(pinReq.request.method).toBe('POST');
    expect(pinReq.request.body.notifyOnChange).toBe(false);
    pinReq.flush(sampleWatch);
    await pinPromise;

    // Verify explicit opt-in toggle sends PATCH { notifyOnChange: true }
    const togglePromise = comp.toggleNotify(sampleWatch, true);
    const patchReq = http.expectOne(`/api/noche/watches/${sampleWatch.id}`);
    expect(patchReq.request.method).toBe('PATCH');
    expect(patchReq.request.body).toEqual({ notifyOnChange: true });
    patchReq.flush({ ...sampleWatch, notifyOnChange: true });
    await togglePromise;
  });
});
