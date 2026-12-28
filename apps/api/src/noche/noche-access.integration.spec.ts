import 'reflect-metadata';
import {
  HttpException,
  StandardSchemaValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import {
  AiGateway,
  type AiSettingsService,
  type AiUsageService,
} from '@all-in-one/api/ai';
import { AuthGuard, SESSION_COOKIE } from '@all-in-one/api/auth';
import { PrismaService } from '@all-in-one/api/db';
import {
  defaultNochePricePrefs,
  type BillingAccessState,
} from '@all-in-one/shared/schemas';
import request from 'supertest';
import { NocheAccessGuard, NocheAccessService } from './noche-access';
import { NocheBorderlessService } from './noche-borderless.service';
import { NocheCache } from './noche-cache';
import { NocheController } from './noche.controller';
import { NocheDivarClient } from './noche-divar.client';
import { NocheHistoryService } from './noche-history.service';
import { NocheLocationsService } from './noche-locations';
import { NochePreviewService } from './noche-preview.service';
import { NochePricePrefsService } from './noche-price-prefs.service';
import { NochePricesClient } from './noche-prices.client';
import { NocheShoppingClient } from './noche-shopping.client';
import { NocheStaysClient } from './noche-stays.client';
import { NocheThrottleGuard } from './noche-throttle.guard';
import { NocheTravelClient } from './noche-travel.client';
import { NocheUnderstandService } from './noche-understand.service';
import { NocheWatchService } from './noche-watch.service';
import { NocheWeatherClient } from './noche-weather.client';

let app: INestApplication;
let gate: string | undefined;
const jwt = new JwtService({ secret: 'pg093-ephemeral-test' });
const cookie = (id: string) => `${SESSION_COOKIE}=${jwt.sign({ sub: id })}`;
const shopper = { query: 'گوشی', sources: ['digikala'] };
const provider = vi.fn(async () => ({ items: [], warnings: [] }));
const save = vi.fn(async () => defaultNochePricePrefs());
const reset = vi.fn(async () => defaultNochePricePrefs());
const check = vi.fn(async () => ({
  status: 'blocked',
  reason: 'x-frame-options',
}));
const quota = vi.fn(async (id: string) => {
  if (id === 'quota')
    throw new HttpException({ code: 'AI_QUOTA_REACHED' }, 429);
});

beforeAll(async () => {
  const cache = new NocheCache();
  const config = {
    get: (name: string) => (name === 'NOCHE_ACCESS_MODE' ? gate : undefined),
  } as ConfigService;
  const fakeSearch = { search: async () => ({ items: [], warnings: [] }) };
  const ai = new AiGateway(
    {} as AiSettingsService,
    config,
    {
      access: async (id) =>
        ({
          tier: id === 'paid' || id === 'quota' ? 'paid' : 'free',
        }) as BillingAccessState,
    },
    { check: quota } as unknown as AiUsageService,
  );
  const module = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }])],
    controllers: [NocheController],
    providers: [
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: APP_GUARD, useClass: AuthGuard },
      NocheAccessGuard,
      NocheThrottleGuard,
      NocheAccessService,
      NocheUnderstandService,
      NocheBorderlessService,
      { provide: ConfigService, useValue: config },
      { provide: JwtService, useValue: jwt },
      {
        provide: PrismaService,
        useValue: {
          user: {
            findUnique: async ({ where }: { where: { id: string } }) => ({
              id: where.id,
              role: where.id === 'admin' ? 'ADMIN' : 'CUSTOMER',
              sessionVersion: 0,
            }),
          },
        },
      },
      { provide: AiGateway, useValue: ai },
      {
        provide: NocheShoppingClient,
        useValue: {
          search: async (query: unknown) => {
            const { value, cached } = await cache.getOrFetch(
              `shopping:${JSON.stringify(query)}`,
              60_000,
              provider,
            );
            return { ...value, cached };
          },
        },
      },
      { provide: NocheTravelClient, useValue: fakeSearch },
      { provide: NocheDivarClient, useValue: fakeSearch },
      { provide: NocheStaysClient, useValue: fakeSearch },
      { provide: NocheWeatherClient, useValue: fakeSearch },
      { provide: NocheLocationsService, useValue: {} },
      { provide: NocheWatchService, useValue: { list: async () => [] } },
      {
        provide: NochePricesClient,
        useValue: { latestForPrefs: async () => ({ items: [] }) },
      },
      {
        provide: NochePricePrefsService,
        useValue: { get: async () => defaultNochePricePrefs(), save, reset },
      },
      {
        provide: NocheHistoryService,
        useValue: {
          record: async () => undefined,
          suggestions: async () => ({
            source: 'history',
            suggestions: [],
            historyCount: 0,
          }),
        },
      },
      { provide: NochePreviewService, useValue: { check } },
    ],
  }).compile();
  app = module.createNestApplication({ logger: ['error'] });
  // Use the same Zod-aware Body pipe as the application for these request bodies.
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  await app.init();
});

afterEach(() => {
  gate = undefined;
});
afterAll(async () => app?.close());

it('requires a valid session and retains the admin-only switch', async () => {
  const api = request(app.getHttpServer());
  await api.get('/noche/watches').expect(401);
  gate = 'admin_only';
  await api
    .get('/noche/watches')
    .set('Cookie', cookie('free'))
    .expect(403)
    .expect(({ body }) => {
      expect(body.code).toBe('NOCHE_UNAVAILABLE');
    });
  await api
    .get('/noche/watches')
    .set('Cookie', cookie('admin'))
    .expect(200, []);
});

it('serves manual searches, watch and price settings, and preview for a free customer', async () => {
  const api = request(app.getHttpServer());
  const session = cookie('free');
  for (const [path, body] of [
    ['shopping', shopper],
    [
      'travel',
      {
        mode: 'train',
        origin: 'تهران',
        destination: 'مشهد',
        date: '2027-01-03',
      },
    ],
    ['divar', { query: 'گوشی', city: 'تهران' }],
    ['stays', { city: 'مشهد' }],
  ] as const) {
    await api
      .post(`/noche/search/${path}`)
      .set('Cookie', session)
      .send(body)
      .expect(200);
  }
  await api.get('/noche/watches').set('Cookie', session).expect(200, []);
  await api.get('/noche/suggestions').set('Cookie', session).expect(200);
  await api.get('/noche/prices').set('Cookie', session).expect(200);
  await api
    .put('/noche/prices/prefs')
    .set('Cookie', session)
    .send(defaultNochePricePrefs())
    .expect(200);
  await api.delete('/noche/prices/prefs').set('Cookie', session).expect(200);
  expect(save).toHaveBeenLastCalledWith('free', expect.any(Object));
  expect(reset).toHaveBeenLastCalledWith('free');
  await api
    .post('/noche/preview-check')
    .set('Cookie', session)
    .send({ url: 'https://divar.ir/v/example' })
    .expect(200);
  expect(check).toHaveBeenLastCalledWith('https://divar.ir/v/example');
});

it('applies the existing plan gate to both AI routes, including deterministic Borderless prompts', async () => {
  const api = request(app.getHttpServer());
  const checkPlan = ({ body }: { body: { code: string } }) =>
    expect(body.code).toBe('AI_PLAN_REQUIRED');
  await api
    .post('/noche/understand')
    .set('Cookie', cookie('free'))
    .send({ text: 'گوشی' })
    .expect(402)
    .expect(checkPlan);
  for (const prompt of ['برای سفر راهنمایی کن', 'تو چه کارهایی می‌کنی؟']) {
    await api
      .post('/noche/borderless')
      .set('Cookie', cookie('free'))
      .send({ prompt })
      .expect(402)
      .expect(checkPlan);
  }
  const prompt = 'برای سفر راهنمایی کن';
  await api
    .post('/noche/borderless')
    .set('Cookie', cookie('paid'))
    .send({ prompt })
    .expect(200);
  expect(quota).toHaveBeenCalledWith('paid', 'paid', 'chat', 0);
  await api
    .post('/noche/borderless')
    .set('Cookie', cookie('quota'))
    .send({ prompt })
    .expect(429);
});

it('limits each account separately and reuses an identical query across accounts', async () => {
  const api = request(app.getHttpServer());
  provider.mockClear();
  const body = { ...shopper, query: 'تست اشتراک کش' };
  for (let count = 0; count < 15; count++) {
    await api
      .post('/noche/search/shopping')
      .set('Cookie', cookie('busy'))
      .send(body)
      .expect(200);
  }
  await api
    .post('/noche/search/shopping')
    .set('Cookie', cookie('busy'))
    .send(body)
    .expect(429);
  await api
    .post('/noche/search/shopping')
    .set('Cookie', cookie('other'))
    .send(body)
    .expect(200)
    .expect(({ body }) => {
      expect(body.cached).toBe(true);
    });
  expect(provider).toHaveBeenCalledTimes(1);
});
