import {
  ForbiddenException,
  Logger,
  type ExecutionContext,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AiGateway } from '@all-in-one/api/ai';
import type { PrismaService } from '@all-in-one/api/db';
import { NocheAccessGuard, NocheAccessService } from './noche-access';
import {
  buildCandidates,
  historyKey,
  MAX_NOCHE_HISTORY_ROWS,
  NocheHistoryService,
  normalizeSearchText,
  suggestionText,
  tomanText,
  travelWhen,
  type HistoryRow,
  type NocheHistoryEntry,
} from './noche-history.service';

// Quiet expected warnings (failed saves, model failures).
vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

const NOW = new Date('2026-12-10T18:00:00Z'); // Thursday 21:30 Tehran
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const daysAgo = (d: number) => hoursAgo(d * 24);

interface StoredRow extends HistoryRow {
  id: string;
  userId: string;
}

/** In-memory stand-in for the two Noche tables, recording every `where` it gets. */
function fakePrisma(
  watches: { userId: string; domain: string; queryJson: unknown }[] = [],
) {
  const rows: StoredRow[] = [];
  const wheres: { userId?: string }[] = [];
  let seq = 0;
  let failCreate = false;
  const byDateDesc = (a: StoredRow, b: StoredRow) =>
    b.createdAt.getTime() - a.createdAt.getTime();
  const matches = (
    row: StoredRow,
    where: {
      userId: string;
      createdAt?: { gte?: Date; lt?: Date; lte?: Date };
      OR?: { createdAt: { lt?: Date; lte?: Date } }[];
    },
  ) => {
    if (row.userId !== where.userId) return false;
    const at = row.createdAt.getTime();
    const inRange = (c: { gte?: Date; lt?: Date; lte?: Date }) =>
      (!c.gte || at >= c.gte.getTime()) &&
      (!c.lt || at < c.lt.getTime()) &&
      (!c.lte || at <= c.lte.getTime());
    if (where.createdAt && !inRange(where.createdAt)) return false;
    if (where.OR && !where.OR.some((o) => inRange(o.createdAt))) return false;
    return true;
  };
  const prisma = {
    nocheSearch: {
      create: vi.fn(
        async ({
          data,
        }: {
          data: Omit<StoredRow, 'id' | 'createdAt'> & { createdAt?: Date };
        }) => {
          if (failCreate) throw new Error('db down');
          wheres.push({ userId: data.userId });
          const row: StoredRow = {
            id: `r${++seq}`,
            createdAt: data.createdAt ?? new Date(NOW.getTime() + seq),
            ...data,
          } as StoredRow;
          rows.push(row);
          return row;
        },
      ),
      findMany: vi.fn(
        async ({
          where,
          skip = 0,
          take,
        }: {
          where: Parameters<typeof matches>[1];
          skip?: number;
          take?: number;
        }) => {
          wheres.push(where);
          const found = rows.filter((r) => matches(r, where)).sort(byDateDesc);
          return found.slice(
            skip,
            take === undefined ? undefined : skip + take,
          );
        },
      ),
      deleteMany: vi.fn(
        async ({ where }: { where: Parameters<typeof matches>[1] }) => {
          wheres.push(where);
          const gone = rows.filter((r) => matches(r, where));
          for (const g of gone) rows.splice(rows.indexOf(g), 1);
          return { count: gone.length };
        },
      ),
    },
    nocheWatch: {
      findMany: vi.fn(async ({ where }: { where: { userId: string } }) => {
        wheres.push(where);
        return watches.filter((w) => w.userId === where.userId);
      }),
    },
  };
  return {
    prisma: prisma as unknown as PrismaService,
    raw: prisma,
    rows,
    wheres,
    seed(
      userId: string,
      entry: NocheHistoryEntry,
      createdAt: Date,
      resultCount: number | null = 3,
    ) {
      rows.push({
        id: `r${++seq}`,
        userId,
        domain: entry.domain,
        key: historyKey(entry),
        queryJson: entry.query,
        resultCount,
        createdAt,
      });
    },
    failNextCreate() {
      failCreate = true;
    },
  };
}

function gatewayReplying(reply: unknown | Error) {
  const chat = vi.fn(async () => {
    if (reply instanceof Error) throw reply;
    return {
      content: typeof reply === 'string' ? reply : JSON.stringify(reply),
      toolCalls: [],
    };
  });
  return { gateway: { chat } as unknown as AiGateway, chat };
}

const sirjanRange: NocheHistoryEntry = {
  domain: 'travel',
  query: {
    mode: 'flight',
    origin: 'تهران',
    destination: 'سیرجان',
    date: '2026-12-10',
    dateTo: '2026-12-14',
    passengers: 1,
  },
};
const phone: NocheHistoryEntry = {
  domain: 'shopping',
  query: { query: 'گوشی سامسونگ A55', maxPriceToman: 20_000_000 },
};
const peugeot: NocheHistoryEntry = {
  domain: 'divar',
  query: { query: 'پژو ۲۰۷', city: 'سیرجان', maxPriceToman: 700_000_000 },
};
const gold: NocheHistoryEntry = { domain: 'prices', query: { ids: ['usd'] } };

describe('Noche search history texts (PG-050)', () => {
  it('builds request texts that point to days ahead, never to a past date', () => {
    expect(suggestionText(sirjanRange, '2026-12-10')).toBe(
      'پرواز تهران به سیرجان از امروز تا ۴ روز دیگه',
    );
    expect(travelWhen({ date: '2026-12-11' }, '2026-12-10')).toBe('فردا');
    expect(travelWhen({ date: '2026-12-12' }, '2026-12-10')).toBe('پس‌فردا');
    expect(travelWhen({ date: '2026-12-15' }, '2026-12-10')).toBe('۵ روز دیگه');
    expect(
      travelWhen({ date: '2026-12-13', dateTo: '2026-12-15' }, '2026-12-10'),
    ).toBe('۳ تا ۵ روز دیگه');
    expect(travelWhen({ date: '2026-12-01' }, '2026-12-10')).toBe('امروز');
    expect(suggestionText(phone, '2026-12-10')).toBe(
      'گوشی سامسونگ A55 تا ۲۰ میلیون',
    );
    expect(suggestionText(peugeot, '2026-12-10')).toBe(
      'پژو ۲۰۷ در سیرجان تا ۷۰۰ میلیون',
    );
    expect(suggestionText(gold, '2026-12-10')).toBe('قیمت طلا و دلار امروز');
    expect(tomanText(2_000_000_000)).toBe('۲ میلیارد');
    expect(tomanText(1_500)).toBe('۱۵۰۰ تومان');
  });

  it('groups two spellings and other days of the same search under one key', () => {
    expect(
      historyKey({
        domain: 'travel',
        query: { ...sirjanRange.query, date: '2026-12-20' } as never,
      }),
    ).toBe(historyKey(sirjanRange));
    expect(
      historyKey({
        domain: 'shopping',
        query: { query: 'گوشي  سامسونگ a55', maxPriceToman: 20_000_000 },
      }),
    ).toBe(historyKey(phone));
    expect(normalizeSearchText('پژو ۲۰۷')).toBe('پژو 207');
  });
});

describe('NocheHistoryService suggestions (PG-050)', () => {
  it('shows nothing at all for a user with no history, and does not call the model', async () => {
    const db = fakePrisma();
    const { gateway, chat } = gatewayReplying({ suggestions: [] });
    const service = new NocheHistoryService(db.prisma, gateway);
    await expect(service.suggestions('u1', NOW)).resolves.toEqual({
      suggestions: [],
      historyCount: 0,
      source: 'none',
    });
    expect(chat).not.toHaveBeenCalled();
  });

  it('turns a single search into one suggestion without the model', async () => {
    const db = fakePrisma();
    const { gateway, chat } = gatewayReplying({ suggestions: [] });
    const service = new NocheHistoryService(db.prisma, gateway);
    await service.record('u1', sirjanRange, 12, NOW);
    const result = await service.suggestions('u1', NOW);
    expect(result.source).toBe('history');
    expect(result.historyCount).toBe(1);
    expect(result.suggestions).toEqual([
      {
        id: 'c1',
        domain: 'travel',
        text: 'پرواز تهران به سیرجان از امروز تا ۴ روز دیگه',
        reason: 'جست‌وجوی اخیرت',
        search: {
          kind: 'travel',
          summary: 'پرواز تهران به سیرجان از امروز تا ۴ روز دیگه',
          travel: {
            mode: 'flight',
            origin: 'تهران',
            destination: 'سیرجان',
            date: '2026-12-10',
            passengers: 1,
          },
          dateTo: '2026-12-14',
        },
      },
    ]);
    expect(chat).not.toHaveBeenCalled();
  });

  it('ranks frequent and recent searches first, at most five, with reasons from behavior', () => {
    const rows: HistoryRow[] = [];
    const add = (
      entry: NocheHistoryEntry,
      at: Date,
      count: number | null = 3,
    ) =>
      rows.push({
        domain: entry.domain,
        key: historyKey(entry),
        queryJson: entry.query,
        resultCount: count,
        createdAt: at,
      });
    add(sirjanRange, hoursAgo(2));
    add(sirjanRange, daysAgo(1));
    add(sirjanRange, daysAgo(3));
    add(phone, daysAgo(40));
    add(gold, hoursAgo(1));
    add(peugeot, daysAgo(2), 0);
    for (let i = 0; i < 6; i++)
      add(
        { domain: 'shopping', query: { query: `کالا ${i}` } },
        daysAgo(60 + i),
      );
    const candidates = buildCandidates(rows, new Set(), NOW);
    expect(candidates[0].text).toBe(
      'پرواز تهران به سیرجان از امروز تا ۴ روز دیگه',
    );
    expect(candidates[0].reason).toBe('این هفته ۳ بار گشتی');
    expect(candidates[1].domain).toBe('prices');
    // the old phone search ranks below the recent ones
    expect(
      candidates.findIndex(
        (c) => c.domain === 'shopping' && c.text.includes('A55'),
      ),
    ).toBeGreaterThan(2);
    expect(candidates.map((c) => c.id)).toEqual(
      candidates.map((_, i) => `c${i + 1}`),
    );
  });

  it('lets the model order and smooth the texts but never swap the item, route or day', async () => {
    const db = fakePrisma();
    db.seed('u1', sirjanRange, hoursAgo(3));
    db.seed('u1', sirjanRange, daysAgo(1));
    db.seed('u1', phone, daysAgo(2));
    db.seed('u1', gold, daysAgo(5));
    const { gateway, chat } = gatewayReplying(
      '```json\n' +
        JSON.stringify({
          suggestions: [
            {
              id: 'c3',
              text: 'قیمت طلا و دلار رو ببین',
              reason: 'هفتهٔ پیش هم دیدی',
            },
            { id: 'c9', text: 'آیفون ۱۶ تا ۹۰ میلیون', reason: 'invented' },
            { id: 'c1', text: 'پرواز تهران به کیش فردا', reason: 'x' },
            {
              id: 'c2',
              text: 'سامسونگ A55 گوشی تا ۲۰ میلیون',
              reason: 'باز هم بگرد',
            },
            { id: 'c2', text: 'duplicate', reason: 'dup' },
          ],
        }) +
        '\n```',
    );
    const service = new NocheHistoryService(db.prisma, gateway);
    const result = await service.suggestions('u1', NOW);
    expect(result.source).toBe('ai');
    expect(result.suggestions.map((s) => s.text)).toEqual([
      'قیمت طلا و دلار رو ببین',
      // changed city: the plain text is kept
      'پرواز تهران به سیرجان از امروز تا ۴ روز دیگه',
      'سامسونگ A55 گوشی تا ۲۰ میلیون',
    ]);
    expect(result.suggestions[0].reason).toBe('هفتهٔ پیش هم دیدی');
    expect(JSON.stringify(result)).not.toContain('آیفون');
    const [, messages, options] = chat.mock.calls[0] as unknown as [
      string,
      { content: string }[],
      { meter?: boolean },
    ];
    expect(options.meter).toBe(false);
    // only this user's own items go to the model
    expect(messages[1].content).toContain('سیرجان');
    expect(messages[0].content).toContain('Never invent');
  });

  it('keeps the plain day words when the model changes the travel days', async () => {
    const db = fakePrisma();
    db.seed('u1', sirjanRange, hoursAgo(3));
    db.seed('u1', gold, hoursAgo(5));
    const { gateway } = gatewayReplying({
      suggestions: [
        { id: 'c1', text: 'پرواز تهران به سیرجان فردا', reason: 'x' },
        { id: 'c2', text: 'قیمت طلا و دلار امروز', reason: 'y' },
      ],
    });
    const service = new NocheHistoryService(db.prisma, gateway);
    const result = await service.suggestions('u1', NOW);
    expect(result.suggestions[0].text).toBe(
      'پرواز تهران به سیرجان از امروز تا ۴ روز دیگه',
    );
  });

  it('falls back to the plain order when the model fails or answers nonsense', async () => {
    for (const reply of [
      new Error('AI down'),
      'not json',
      { suggestions: [{ id: 'zz' }] },
    ]) {
      const db = fakePrisma();
      db.seed('u1', sirjanRange, hoursAgo(3));
      db.seed('u1', sirjanRange, daysAgo(1));
      db.seed('u1', phone, daysAgo(4));
      const { gateway } = gatewayReplying(reply);
      const service = new NocheHistoryService(db.prisma, gateway);
      const result = await service.suggestions('u1', NOW);
      expect(result.source).toBe('history');
      expect(result.suggestions.map((s) => s.domain)).toEqual([
        'travel',
        'shopping',
      ]);
    }
  });

  it('changes with behavior: a new search shows up right away (cache dropped on save)', async () => {
    const db = fakePrisma();
    const { gateway } = gatewayReplying(new Error('no model'));
    const service = new NocheHistoryService(db.prisma, gateway);
    await service.record('u1', phone, 4, NOW);
    const first = await service.suggestions('u1', NOW);
    expect(first.suggestions.map((s) => s.domain)).toEqual(['shopping']);
    // cached while nothing changes
    expect(await service.suggestions('u1', NOW)).toBe(first);
    await service.record('u1', peugeot, 9, NOW);
    await service.record('u1', peugeot, 9, NOW);
    const second = await service.suggestions('u1', NOW);
    expect(second.suggestions[0].text).toBe('پژو ۲۰۷ در سیرجان تا ۷۰۰ میلیون');
    expect(second.historyCount).toBe(3);
  });

  it('keeps every user private: no other user ever sees or deletes these searches', async () => {
    const db = fakePrisma([
      { userId: 'u2', domain: 'shopping', queryJson: phone.query },
    ]);
    const { gateway } = gatewayReplying(new Error('no model'));
    const service = new NocheHistoryService(db.prisma, gateway);
    await service.record('u1', sirjanRange, 3, NOW);
    await service.record('u1', phone, 3, NOW);
    const other = await service.suggestions('u2', NOW);
    expect(other).toEqual({ suggestions: [], historyCount: 0, source: 'none' });
    await expect(service.clear('u2')).resolves.toEqual({
      ok: true,
      deleted: 0,
    });
    expect((await service.suggestions('u1', NOW)).historyCount).toBe(2);
    for (const where of db.wheres) expect(where.userId).toMatch(/^u[12]$/);
    await expect(service.clear('u1')).resolves.toEqual({
      ok: true,
      deleted: 2,
    });
    expect((await service.suggestions('u1', NOW)).suggestions).toEqual([]);
  });

  it('marks a search that already has a watch card and ranks it lower', () => {
    const rows: HistoryRow[] = [phone, gold].map((entry) => ({
      domain: entry.domain,
      key: historyKey(entry),
      queryJson: entry.query,
      resultCount: 2,
      createdAt: hoursAgo(1),
    }));
    const candidates = buildCandidates(rows, new Set([historyKey(phone)]), NOW);
    expect(candidates.map((c) => c.domain)).toEqual(['prices', 'shopping']);
    expect(candidates[1].watched).toBe(true);
  });

  it('never fails a search when saving fails, and keeps only the newest rows', async () => {
    const db = fakePrisma();
    const { gateway } = gatewayReplying(new Error('no model'));
    const service = new NocheHistoryService(db.prisma, gateway);
    db.failNextCreate();
    await expect(service.record('u1', phone, 1, NOW)).resolves.toBeUndefined();

    const fresh = fakePrisma();
    const keep = new NocheHistoryService(fresh.prisma, gateway);
    fresh.seed('u1', phone, daysAgo(200));
    for (let i = 0; i < MAX_NOCHE_HISTORY_ROWS + 5; i++)
      fresh.seed('u1', gold, hoursAgo(1 + i / 100));
    fresh.seed('u2', phone, daysAgo(1));
    await keep.record('u1', sirjanRange, 2, NOW);
    const mine = fresh.rows.filter((r) => r.userId === 'u1');
    expect(mine).toHaveLength(MAX_NOCHE_HISTORY_ROWS);
    expect(mine.some((r) => r.domain === 'travel')).toBe(true);
    expect(mine.some((r) => r.domain === 'shopping')).toBe(false);
    expect(fresh.rows.filter((r) => r.userId === 'u2')).toHaveLength(1);
  });
});

describe('NocheController keeps searches and history account-scoped', () => {
  it('keeps suggestions and history behind the Noche guard', async () => {
    const { NocheController } = await import('./noche.controller');
    expect(Reflect.getMetadata('__guards__', NocheController)).toContain(
      NocheAccessGuard,
    );
    const proto = NocheController.prototype as unknown as Record<
      string,
      object
    >;
    expect(Reflect.getMetadata('path', proto['suggestions'])).toBe(
      'suggestions',
    );
    expect(Reflect.getMetadata('path', proto['clearHistory'])).toBe('history');

    const access = new NocheAccessService(
      { get: () => undefined } as unknown as ConfigService,
      {} as PrismaService,
    );
    const guard = new NocheAccessGuard(access);
    const ctx = (user: unknown) =>
      ({
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as unknown as ExecutionContext;
    expect(guard.canActivate(ctx({ id: 'c', role: 'CUSTOMER' }))).toBe(true);
    expect(() => guard.canActivate(ctx(undefined))).toThrow(ForbiddenException);
    expect(guard.canActivate(ctx({ id: 'a', role: 'ADMIN' }))).toBe(true);
  });

  it('saves each search for the signed-in user with its result count', async () => {
    const { NocheController } = await import('./noche.controller');
    const record = vi.fn(async () => undefined);
    const items = [{}, {}];
    const controller = new NocheController(
      { search: vi.fn(async () => ({ items })) } as never,
      {
        search: vi.fn(async () => ({ items: [{}] })),
        searchRange: vi.fn(async () => ({
          days: [{ items: [{}] }, { items: [] }, { items: [{}, {}] }],
        })),
      } as never,
      {} as never,
      {
        understand: vi.fn(async () => ({
          kind: 'prices',
          summary: 'x',
          ids: ['usd'],
        })),
      } as never,
      { search: vi.fn(async () => ({ items: [] })) } as never,
      {} as never,
      { record } as never,
      {} as never,
    );
    const user = { id: 'admin-1', role: 'ADMIN' } as never;
    await controller.searchShopping(user, phone.query as never);
    await controller.searchTravelRange(user, sirjanRange.query as never);
    await controller.searchDivar(user, peugeot.query as never);
    await controller.understand(user, { text: 'قیمت دلار' });
    expect(record.mock.calls).toEqual([
      ['admin-1', { domain: 'shopping', query: phone.query }, 2],
      ['admin-1', { domain: 'travel', query: sirjanRange.query }, 3],
      ['admin-1', { domain: 'divar', query: peugeot.query }, 0],
      ['admin-1', { domain: 'prices', query: { ids: ['usd'] } }],
    ]);
  });
});
