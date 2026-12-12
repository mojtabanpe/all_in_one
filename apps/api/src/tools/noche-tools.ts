import * as z from 'zod';
import {
  createNocheWatchSchema,
  MAX_NOCHE_DIVAR_PRICE_TOMAN,
  MAX_NOCHE_PRICE_TOMAN,
  MAX_NOCHE_REFRESH_MINUTES,
  MIN_NOCHE_REFRESH_MINUTES,
  NOCHE_DIVAR_CATEGORIES,
  NOCHE_DOMAINS,
  NOCHE_SHOPPING_SOURCES,
  NOCHE_STAY_SOURCES,
  NOCHE_TRAVEL_MODES,
  nocheDivarQuerySchema,
  nocheShoppingQuerySchema,
  nocheStaysQuerySchema,
  nocheTravelQuerySchema,
  nocheWeatherQuerySchema,
  updateNocheWatchSchema,
} from '@all-in-one/shared/schemas';
import type { NocheAccessService } from '../noche/noche-access';
import type { NocheDivarClient } from '../noche/noche-divar.client';
import type { NochePricesClient } from '../noche/noche-prices.client';
import type { NocheShoppingClient } from '../noche/noche-shopping.client';
import type { NocheStaysClient } from '../noche/noche-stays.client';
import type { NocheTravelClient } from '../noche/noche-travel.client';
import type { NocheWatchService } from '../noche/noche-watch.service';
import type { NocheWeatherClient } from '../noche/noche-weather.client';
import { parseWith, type ToolSink } from './tool-kit';

export interface NocheToolDeps {
  access: NocheAccessService;
  shopping: NocheShoppingClient;
  travel: NocheTravelClient;
  watches: NocheWatchService;
  divar: NocheDivarClient;
  prices: NochePricesClient;
  stays?: NocheStaysClient;
  weather?: NocheWeatherClient;
}

const divarQueryInput = {
  query: z.string().min(1).max(120),
  city: z.string().min(2).max(60),
  category: z.enum(NOCHE_DIVAR_CATEGORIES).optional(),
  minPriceToman: z
    .number()
    .int()
    .min(0)
    .max(MAX_NOCHE_DIVAR_PRICE_TOMAN)
    .optional(),
  maxPriceToman: z
    .number()
    .int()
    .min(0)
    .max(MAX_NOCHE_DIVAR_PRICE_TOMAN)
    .optional(),
  limit: z.number().int().min(1).max(20).optional(),
  personalOnly: z.boolean().optional(),
};

/**
 * Assistant and MCP tools for Noocheh ("نوچه"): shopping (Digikala & Torob),
 * travel tickets (flight/train/bus via Alibaba), and pinned watch cards.
 * Registered ONLY for users allowed by NocheAccessService (ADMIN only in Phase 1).
 */
export function nocheTools(sink: ToolSink, deps: NocheToolDeps): void {
  sink.tool(
    'noche_search_shopping',
    {
      description:
        'Search Iranian shopping stores (Digikala and Torob) for products, optionally filtered by budget in Toman. Returns top 5–10 items with Toman prices and direct links.',
      scope: 'noche:read',
      kind: 'read',
      input: {
        query: z.string().min(1).max(120),
        minPriceToman: z
          .number()
          .int()
          .min(0)
          .max(MAX_NOCHE_PRICE_TOMAN)
          .optional(),
        maxPriceToman: z
          .number()
          .int()
          .min(0)
          .max(MAX_NOCHE_PRICE_TOMAN)
          .optional(),
        sources: z
          .array(z.enum(NOCHE_SHOPPING_SOURCES))
          .min(1)
          .max(2)
          .optional(),
        sort: z.enum(['relevance', 'cheapest']).optional(),
        limit: z.number().int().min(1).max(10).optional(),
      },
    },
    async (args) => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.shopping.search(parseWith(nocheShoppingQuerySchema, args));
    },
  );

  sink.tool(
    'noche_search_travel',
    {
      description:
        'Search Iranian travel tickets (flight, train, or bus) between two cities on a Gregorian ISO date (YYYY-MM-DD). Returns cheapest available options with Toman prices and direct booking link.',
      scope: 'noche:read',
      kind: 'read',
      input: {
        mode: z.enum(NOCHE_TRAVEL_MODES),
        origin: z.string().min(2).max(60),
        destination: z.string().min(2).max(60),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        passengers: z.number().int().min(1).max(9).optional(),
        maxPriceToman: z
          .number()
          .int()
          .min(0)
          .max(MAX_NOCHE_PRICE_TOMAN)
          .optional(),
        limit: z.number().int().min(1).max(10).optional(),
      },
    },
    async (args) => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.travel.search(parseWith(nocheTravelQuerySchema, args));
    },
  );

  sink.tool(
    'noche_search_divar',
    {
      description:
        "Search Divar (divar.ir) classified ads in one Iranian city, optionally by category and price range in Toman. Read-only: returns titles, asking prices, place/age and links; never seller phone numbers. personalOnly=true keeps only private sellers (no agencies, car dealers or shops) using Divar's own advertiser filter; personalFilter.status says whether Divar could apply it ('unsupported' = results are not filtered).",
      scope: 'noche:read',
      kind: 'read',
      input: divarQueryInput,
    },
    async (args) => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.divar.search(parseWith(nocheDivarQuerySchema, args));
    },
  );

  sink.tool(
    'noche_prices',
    {
      description:
        'Current Iranian open-market dollar and euro rates, gold coin prices, 18k/24k gold per gram, mesghal and the world gold ounce, with change, source and fetch time. Report numbers only; never give investment advice.',
      scope: 'noche:read',
      kind: 'read',
      input: {},
    },
    async () => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.prices.latest();
    },
  );

  if (deps.stays) {
    const stays = deps.stays;
    sink.tool(
      'noche_search_stays',
      {
        description:
          'Search Iranian tourism stays, villas, suites and eco-lodges on Jabama (جاباما) and Jajiga (جاجیگا) by city or region, with optional ISO check-in/check-out dates, guest count and nightly Toman budget.',
        scope: 'noche:read',
        kind: 'read',
        input: {
          city: z.string().min(2).max(60),
          checkIn: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
          checkOut: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
          guests: z.number().int().min(1).max(20).optional(),
          minPriceToman: z
            .number()
            .int()
            .min(0)
            .max(MAX_NOCHE_PRICE_TOMAN)
            .optional(),
          maxPriceToman: z
            .number()
            .int()
            .min(0)
            .max(MAX_NOCHE_PRICE_TOMAN)
            .optional(),
          sources: z
            .array(z.enum(NOCHE_STAY_SOURCES))
            .min(1)
            .max(NOCHE_STAY_SOURCES.length)
            .optional(),
          sort: z.enum(['relevance', 'cheapest', 'rating']).optional(),
          limit: z.number().int().min(1).max(12).optional(),
        },
      },
      async (args) => {
        await deps.access.assertCanAccessUserId(sink.user);
        return stays.search(parseWith(nocheStaysQuerySchema, args));
      },
    );
  }

  if (deps.weather) {
    const weather = deps.weather;
    sink.tool(
      'noche_search_weather',
      {
        description:
          'Get daily weather forecast for an Iranian city over a Gregorian ISO date window (up to 16 days ahead): min/max °C, Persian condition, rain probability and wind speed.',
        scope: 'noche:read',
        kind: 'read',
        input: {
          city: z.string().min(2).max(60),
          dateFrom: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
          dateTo: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
        },
      },
      async (args) => {
        await deps.access.assertCanAccessUserId(sink.user);
        return weather.forecast(parseWith(nocheWeatherQuerySchema, args));
      },
    );
  }

  sink.tool(
    'noche_list_watches',
    {
      description:
        'List the user’s pinned Noocheh watch cards (shopping and travel monitors) with their latest lowest prices and alert status.',
      scope: 'noche:read',
      kind: 'read',
      input: {},
    },
    async () => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.watches.list(sink.user);
    },
  );

  sink.tool(
    'noche_pin_watch',
    {
      description:
        'Pin a shopping, travel or Divar search as a watch card on the Noocheh dashboard. IMPORTANT: notifyOnChange defaults to false. NEVER set notifyOnChange=true unless the user explicitly asks to be notified (e.g. «خبرم کن» or «اطلاع بده»).',
      scope: 'noche:write',
      kind: 'create',
      input: {
        domain: z.enum(NOCHE_DOMAINS),
        title: z.string().min(1).max(160).optional(),
        shopping: z
          .object({
            query: z.string().min(1).max(120),
            minPriceToman: z
              .number()
              .int()
              .min(0)
              .max(MAX_NOCHE_PRICE_TOMAN)
              .optional(),
            maxPriceToman: z
              .number()
              .int()
              .min(0)
              .max(MAX_NOCHE_PRICE_TOMAN)
              .optional(),
            sources: z
              .array(z.enum(NOCHE_SHOPPING_SOURCES))
              .min(1)
              .max(2)
              .optional(),
            sort: z.enum(['relevance', 'cheapest']).optional(),
            limit: z.number().int().min(1).max(10).optional(),
          })
          .optional(),
        travel: z
          .object({
            mode: z.enum(NOCHE_TRAVEL_MODES),
            origin: z.string().min(2).max(60),
            destination: z.string().min(2).max(60),
            date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            passengers: z.number().int().min(1).max(9).optional(),
            maxPriceToman: z
              .number()
              .int()
              .min(0)
              .max(MAX_NOCHE_PRICE_TOMAN)
              .optional(),
            limit: z.number().int().min(1).max(10).optional(),
          })
          .optional(),
        divar: z.object(divarQueryInput).optional(),
        notifyOnChange: z.boolean().optional(),
        targetPriceToman: z
          .number()
          .int()
          .min(0)
          .max(MAX_NOCHE_PRICE_TOMAN)
          .nullable()
          .optional(),
        refreshIntervalHours: z.number().int().min(1).max(24).optional(),
        refreshIntervalMinutes: z
          .number()
          .int()
          .min(MIN_NOCHE_REFRESH_MINUTES)
          .max(MAX_NOCHE_REFRESH_MINUTES)
          .optional(),
      },
    },
    async (args) => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.watches.create(
        sink.user,
        parseWith(createNocheWatchSchema, args),
      );
    },
  );

  sink.tool(
    'noche_update_watch',
    {
      description:
        'Update a pinned Noocheh watch card (title, targetPriceToman, paused, refreshIntervalMinutes [5..1440], refreshIntervalHours, or notifyOnChange). Enable notifyOnChange ONLY when the user explicitly requests notifications («خبرم کن»).',
      scope: 'noche:write',
      kind: 'update',
      input: {
        id: z.string().uuid(),
        title: z.string().min(1).max(160).optional(),
        notifyOnChange: z.boolean().optional(),
        targetPriceToman: z
          .number()
          .int()
          .min(0)
          .max(MAX_NOCHE_PRICE_TOMAN)
          .nullable()
          .optional(),
        refreshIntervalHours: z.number().int().min(1).max(24).optional(),
        refreshIntervalMinutes: z
          .number()
          .int()
          .min(MIN_NOCHE_REFRESH_MINUTES)
          .max(MAX_NOCHE_REFRESH_MINUTES)
          .optional(),
        paused: z.boolean().optional(),
      },
    },
    async ({ id, ...rest }) => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.watches.update(
        sink.user,
        id,
        parseWith(updateNocheWatchSchema, rest),
      );
    },
  );

  sink.tool(
    'noche_delete_watch',
    {
      description: 'Delete a pinned Noocheh watch card by its id.',
      scope: 'noche:write',
      kind: 'delete',
      input: { id: z.string().uuid() },
    },
    async ({ id }) => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.watches.remove(sink.user, id);
    },
  );

  sink.tool(
    'noche_refresh_watch',
    {
      description:
        'Manually refresh a pinned Noocheh watch card right now to fetch the latest prices or ticket availability.',
      scope: 'noche:read',
      kind: 'read',
      input: { id: z.string().uuid() },
    },
    async ({ id }) => {
      await deps.access.assertCanAccessUserId(sink.user);
      return deps.watches.refreshOne(sink.user, id, {
        force: true,
        triggerAlert: true,
      });
    },
  );
}
