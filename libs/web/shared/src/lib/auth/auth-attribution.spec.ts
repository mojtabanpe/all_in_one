import { DOCUMENT } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { AioLocale } from '@all-in-one/ui';
import { GrowthAnalytics } from '../growth-analytics';
import { authGuard } from './auth.guards';
import { AuthStore } from './auth.store';
import { NativePush } from './native-push';
import { PushSettings } from './push-settings';

@Component({ template: '' })
class DummyComponent {}

@Component({ template: '<router-outlet />', imports: [RouterOutlet] })
class HostComponent {}

const TAG = '/?utm_source=myket&utm_medium=store&utm_campaign=launch';
const COOKIES = [
  'aio_growth_consent',
  'aio_growth_preference',
  'aio_growth_visitor',
  'aio_growth_install',
];

function clearCookies(document: Document): void {
  for (const key of COOKIES) document.cookie = `${key}=; Path=/; Max-Age=0`;
}

/**
 * PG-073: a fresh user the Myket build opens on `/app/?utm_source=myket…` is redirected by authGuard to
 * `/login?redirect=…`, so the address bar loses the tag. The install tag must be persisted on first load
 * (before the redirect) and used at signup (email and SMS) when the URL has no campaign.
 */
describe('Myket install attribution across the authGuard redirect', () => {
  let http: HttpTestingController;
  let router: Router;
  let auth: AuthStore;
  let growth: GrowthAnalytics;
  let document: Document;
  let path: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', canActivate: [authGuard()], component: DummyComponent },
          { path: 'login', component: DummyComponent },
        ]),
        { provide: AioLocale, useValue: { language: () => 'en' } },
        { provide: NativePush, useValue: { setUser: () => undefined } },
        { provide: PushSettings, useValue: { setUser: () => undefined } },
      ],
    });
    document = TestBed.inject(DOCUMENT);
    clearCookies(document);
    path = document.location.pathname;
    history.replaceState(null, '', TAG);
    // The app root injects GrowthAnalytics before the first navigation, so the constructor captures
    // the tag while the URL still carries it (before the redirect drops it).
    growth = TestBed.inject(GrowthAnalytics);
    growth.ready.set(true);
    router = TestBed.inject(Router);
    auth = TestBed.inject(AuthStore);
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    clearCookies(document);
    history.replaceState(null, '', path);
  });

  /** Navigates to the tagged URL as a signed-out visitor; the guard redirects to /login. */
  async function initialSignOut(): Promise<void> {
    const navigating = router.navigateByUrl(TAG);
    for (let i = 0; i < 5; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    http
      .expectOne('/api/auth/me')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    await navigating;
  }

  it('redirects to /login and sends utm_source=myket with both email and SMS signups', async () => {
    await initialSignOut();
    expect(router.url).toMatch(/^\/login\?redirect=/);
    // Post-redirect address bar: only the redirect param remains, no utm at the top level.
    history.replaceState(null, '', router.url);
    expect(
      new URLSearchParams(document.location.search).get('utm_source'),
    ).toBeNull();
    // The tag was persisted on first load, before the redirect.
    expect(growth.campaign()?.utm_source).toBe('myket');

    const registering = auth.register({
      email: 'new@example.com',
      password: 'password123',
    });
    const registerReq = http.expectOne('/api/auth/register');
    expect(registerReq.request.body.acquisition?.campaign?.utm_source).toBe(
      'myket',
    );
    expect(registerReq.request.body.acquisition?.campaign?.utm_medium).toBe(
      'store',
    );
    expect(registerReq.request.body.acquisition?.campaign?.utm_campaign).toBe(
      'launch',
    );
    registerReq.flush({ status: 'verify-email', email: 'new@example.com' });
    await registering;

    const sms = auth.smsLogin('09121234567', '123456');
    const smsReq = http.expectOne('/api/auth/sms-login');
    expect(smsReq.request.body.acquisition?.campaign?.utm_source).toBe('myket');
    smsReq.flush({
      user: {
        id: '0f8fad5b-d9cb-469f-a165-70867728950e',
        email: null,
        phone: '+989121234567',
        hasPassword: false,
        name: null,
        role: 'CUSTOMER',
        createdAt: '2026-12-15T00:00:00.000Z',
      },
      created: true,
    });
    await sms;
  });

  it('keeps the tag on a later load with no utm in the URL', async () => {
    await initialSignOut();
    // The user closes the app and comes back days later to a plain URL.
    history.replaceState(null, '', '/login');
    expect(growth.campaign()).toEqual({
      utm_source: 'myket',
      utm_medium: 'store',
      utm_campaign: 'launch',
    });
    expect(growth.context()?.campaign?.utm_source).toBe('myket');
  });

  it('a campaign in the URL wins over the stored install tag', async () => {
    await initialSignOut();
    history.replaceState(
      null,
      '',
      '/login?utm_source=newsletter&utm_medium=email',
    );
    expect(growth.campaign()?.utm_source).toBe('newsletter');
  });
});

const BAZAAR_TAG =
  '/?utm_source=bazaar&utm_medium=store&utm_campaign=bazaar-cpi';

/**
 * PG-082: same path for the Bazaar build — `/app/?utm_source=bazaar…` must survive the authGuard redirect
 * via the persisted install tag and reach both signup methods.
 */
describe('Bazaar install attribution across the authGuard redirect', () => {
  let http: HttpTestingController;
  let router: Router;
  let auth: AuthStore;
  let growth: GrowthAnalytics;
  let document: Document;
  let path: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', canActivate: [authGuard()], component: DummyComponent },
          { path: 'login', component: DummyComponent },
        ]),
        { provide: AioLocale, useValue: { language: () => 'en' } },
        { provide: NativePush, useValue: { setUser: () => undefined } },
        { provide: PushSettings, useValue: { setUser: () => undefined } },
      ],
    });
    document = TestBed.inject(DOCUMENT);
    clearCookies(document);
    path = document.location.pathname;
    history.replaceState(null, '', BAZAAR_TAG);
    growth = TestBed.inject(GrowthAnalytics);
    growth.ready.set(true);
    router = TestBed.inject(Router);
    auth = TestBed.inject(AuthStore);
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    clearCookies(document);
    history.replaceState(null, '', path);
  });

  it('redirects to /login and sends utm_source=bazaar with both email and SMS signups', async () => {
    const navigating = router.navigateByUrl(BAZAAR_TAG);
    for (let i = 0; i < 5; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    http
      .expectOne('/api/auth/me')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    await navigating;
    expect(router.url).toMatch(/^\/login\?redirect=/);
    history.replaceState(null, '', router.url);
    expect(
      new URLSearchParams(document.location.search).get('utm_source'),
    ).toBeNull();
    expect(growth.campaign()?.utm_source).toBe('bazaar');

    const registering = auth.register({
      email: 'bazaar@example.com',
      password: 'password123',
    });
    const registerReq = http.expectOne('/api/auth/register');
    expect(registerReq.request.body.acquisition?.campaign?.utm_source).toBe(
      'bazaar',
    );
    expect(registerReq.request.body.acquisition?.campaign?.utm_medium).toBe(
      'store',
    );
    expect(registerReq.request.body.acquisition?.campaign?.utm_campaign).toBe(
      'bazaar-cpi',
    );
    registerReq.flush({ status: 'verify-email', email: 'bazaar@example.com' });
    await registering;

    const sms = auth.smsLogin('09121234568', '123456');
    const smsReq = http.expectOne('/api/auth/sms-login');
    expect(smsReq.request.body.acquisition?.campaign?.utm_source).toBe(
      'bazaar',
    );
    smsReq.flush({
      user: {
        id: '0f8fad5b-d9cb-469f-a165-70867728950e',
        email: null,
        phone: '+989121234568',
        hasPassword: false,
        name: null,
        role: 'CUSTOMER',
        createdAt: '2026-12-15T00:00:00.000Z',
      },
      created: true,
    });
    await sms;
  });

  it('keeps the bazaar tag on a later load with no utm in the URL', async () => {
    const navigating = router.navigateByUrl(BAZAAR_TAG);
    for (let i = 0; i < 5; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    http
      .expectOne('/api/auth/me')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    await navigating;
    history.replaceState(null, '', '/login');
    expect(growth.campaign()).toEqual({
      utm_source: 'bazaar',
      utm_medium: 'store',
      utm_campaign: 'bazaar-cpi',
    });
    expect(growth.context()?.campaign?.utm_source).toBe('bazaar');
  });
});
