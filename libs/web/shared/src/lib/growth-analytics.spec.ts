import { DOCUMENT } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AioLocale } from '@all-in-one/ui';
import { GrowthAnalytics } from './growth-analytics';

describe('Optional acquisition analytics', () => {
  let service: GrowthAnalytics;
  let http: HttpTestingController;
  let document: Document;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AioLocale, useValue: { language: () => 'en' } },
      ],
    });
    document = TestBed.inject(DOCUMENT);
    for (const key of [
      'aio_growth_consent',
      'aio_growth_preference',
      'aio_growth_visitor',
      'aio_growth_install',
    ])
      document.cookie = `${key}=; Path=/; Max-Age=0`;
    service = TestBed.inject(GrowthAnalytics);
    http = TestBed.inject(HttpTestingController);
    service.ready.set(true);
  });
  afterEach(() => {
    http.verify();
    service.choose('denied');
    document.cookie = 'aio_growth_preference=; Path=/; Max-Age=0';
  });

  it('keeps the landing visit ID a store build passes after install, and only a valid one', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const path = document.location.pathname;
    try {
      history.replaceState(null, '', `${path}?aio_vid=not-an-id`);
      const fresh = service.context()?.visitorId;
      expect(fresh).toBeDefined();
      expect(fresh).not.toBe('not-an-id');
      document.cookie = 'aio_growth_visitor=; Path=/; Max-Age=0';
      history.replaceState(null, '', `${path}?aio_vid=${id}`);
      expect(service.context()?.visitorId).toBe(id);
      // An existing visitor keeps its own ID.
      history.replaceState(
        null,
        '',
        `${path}?aio_vid=1f8fad5b-d9cb-469f-a165-70867728950e`,
      );
      expect(service.context()?.visitorId).toBe(id);
    } finally {
      history.replaceState(null, '', path);
    }
  });

  it('makes no request or ID after opting out', async () => {
    service.choose('denied');
    await service.track('signup_started');
    http.expectNone('/api/growth/events');
    expect(document.cookie).not.toContain('aio_growth_visitor=');
  });

  it('records automatically with only the allowlisted body and suppresses repeated sends', async () => {
    const pending = service.track('landing_view');
    const req = http.expectOne('/api/growth/events');
    expect(Object.keys(req.request.body).sort()).toEqual([
      'campaign',
      'language',
      'name',
      'visitorId',
    ]);
    expect(req.request.body).toMatchObject({
      language: 'en',
      name: 'landing_view',
    });
    expect(req.request.body.visitorId).toMatch(/^[a-f0-9-]{36}$/);
    req.flush(null);
    await pending;
    await service.track('landing_view');
    http.expectNone('/api/growth/events');
  });

  it('revoking consent deletes the ID and prevents subsequent events', async () => {
    service.choose('granted');
    const pending = service.track('landing_view');
    http.expectOne('/api/growth/events').flush(null);
    await pending;
    service.choose('denied');
    await service.track('signup_started');
    expect(document.cookie).not.toContain('aio_growth_visitor=');
    http.expectNone('/api/growth/events');
  });

  it('does not trust stale tab state when another page revokes permission', async () => {
    service.choose('granted');
    document.cookie = 'aio_growth_preference=denied; Path=/';
    await service.track('landing_view');
    expect(service.choice()).toBe('denied');
    http.expectNone('/api/growth/events');
  });

  it('records a store version once without changing campaign attribution or sending the raw agent', () => {
    const agent = vi
      .spyOn(window.navigator, 'userAgent', 'get')
      .mockReturnValue(
        'Mozilla/5.0 (Linux; Android 14; wv) PoshtetgarmStore/myket',
      );
    try {
      const campaign = service.campaign();
      service.startClientTracking();
      const req = http.expectOne('/api/growth/client-visits');
      expect(req.request.body).toEqual({
        visitorId: expect.any(String),
        client: 'myket',
      });
      req.flush(null);
      service.startClientTracking();
      http.expectNone('/api/growth/client-visits');
      expect(service.campaign()).toEqual(campaign);
    } finally {
      agent.mockRestore();
    }
  });

  it('persists only the Myket install tag from the URL and serves it when the URL has no campaign', () => {
    const path = document.location.pathname;
    try {
      history.replaceState(
        null,
        '',
        `${path}?utm_source=myket&utm_medium=store&utm_campaign=launch`,
      );
      expect(service.campaign()).toEqual({
        utm_source: 'myket',
        utm_medium: 'store',
        utm_campaign: 'launch',
      });
      // The authGuard redirect drops the query from the address bar.
      history.replaceState(null, '', `${path}?redirect=%2F`);
      expect(service.campaign()).toEqual({
        utm_source: 'myket',
        utm_medium: 'store',
        utm_campaign: 'launch',
      });
    } finally {
      history.replaceState(null, '', path);
    }
  });

  it('persists the Bazaar install tag too and serves it when the URL has no campaign', () => {
    const path = document.location.pathname;
    try {
      history.replaceState(
        null,
        '',
        `${path}?utm_source=bazaar&utm_medium=store&utm_campaign=bazaar-cpi`,
      );
      expect(service.campaign()).toEqual({
        utm_source: 'bazaar',
        utm_medium: 'store',
        utm_campaign: 'bazaar-cpi',
      });
      // The authGuard redirect drops the query from the address bar.
      history.replaceState(null, '', `${path}?redirect=%2F`);
      expect(service.campaign()).toEqual({
        utm_source: 'bazaar',
        utm_medium: 'store',
        utm_campaign: 'bazaar-cpi',
      });
    } finally {
      history.replaceState(null, '', path);
    }
  });

  it('does not persist a bazaar tag that is not the store install tag', () => {
    const path = document.location.pathname;
    try {
      history.replaceState(
        null,
        '',
        `${path}?utm_source=bazaar&utm_medium=email`,
      );
      expect(service.campaign()?.utm_source).toBe('bazaar');
      expect(document.cookie).not.toContain('aio_growth_install=');
    } finally {
      history.replaceState(null, '', path);
    }
  });

  it('does not persist a campaign link that is not a store install tag', () => {
    const path = document.location.pathname;
    try {
      history.replaceState(
        null,
        '',
        `${path}?utm_source=newsletter&utm_medium=email`,
      );
      expect(service.campaign()?.utm_source).toBe('newsletter');
      expect(document.cookie).not.toContain('aio_growth_install=');
      history.replaceState(null, '', path);
      expect(service.campaign()).toBeUndefined();
    } finally {
      history.replaceState(null, '', path);
    }
  });

  it('stores nothing and clears the previous tag when analytics is denied', () => {
    document.cookie = `aio_growth_install=${encodeURIComponent(
      JSON.stringify({ utm_source: 'myket', utm_medium: 'store' }),
    )}; Path=/`;
    const path = document.location.pathname;
    try {
      document.cookie = 'aio_growth_preference=denied; Path=/';
      history.replaceState(
        null,
        '',
        `${path}?utm_source=myket&utm_medium=store`,
      );
      expect(service.campaign()?.utm_source).toBe('myket'); // URL campaign still reads
      expect(document.cookie).not.toContain('aio_growth_install=');
      history.replaceState(null, '', path);
      expect(service.campaign()).toBeUndefined(); // stored tag was cleared
    } finally {
      document.cookie = 'aio_growth_preference=; Path=/; Max-Age=0';
      history.replaceState(null, '', path);
    }
  });

  it('ignores a corrupt stored install tag (re-validated with growthCampaignSchema)', () => {
    const path = document.location.pathname;
    try {
      document.cookie = 'aio_growth_install=not-json; Path=/';
      expect(service.campaign()).toBeUndefined();
      document.cookie = `aio_growth_install=${encodeURIComponent(
        JSON.stringify({ utm_source: 'other', utm_medium: 'email' }),
      )}; Path=/`;
      expect(service.campaign()).toBeUndefined();
    } finally {
      history.replaceState(null, '', path);
    }
  });

  it('respects opt-out and retries failed client observations', async () => {
    service.choose('denied');
    service.startClientTracking();
    http.expectNone('/api/growth/client-visits');
    service.choose('granted');
    http
      .expectOne('/api/growth/client-visits')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await Promise.resolve();
    service.startClientTracking();
    http.expectOne('/api/growth/client-visits').flush(null);
    service.choose('denied');
    service.startClientTracking();
    http.expectNone('/api/growth/client-visits');
  });
});
