import { ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  applyExtensionCors,
  isAllowedSessionOrigin,
  isExtensionBearerRequest,
  isExtensionOrigin,
} from './extension-cors';
import { ExtensionController } from './extension.controller';
import { ExtensionService } from './extension.service';

describe('extension-cors', () => {
  it('allows only chrome-extension and moz-extension origins', () => {
    expect(isExtensionOrigin('chrome-extension://abcdefghijklmnop')).toBe(true);
    expect(
      isExtensionOrigin('moz-extension://12345678-1234-1234-1234-1234567890ab'),
    ).toBe(true);
    expect(isExtensionOrigin('https://poshtetgarm.ir')).toBe(false);
    expect(isExtensionOrigin('https://evil.example')).toBe(false);
    expect(isExtensionOrigin('chrome-extension://abc/path')).toBe(false);
    expect(isExtensionOrigin('*')).toBe(false);
    expect(isExtensionOrigin(undefined)).toBe(false);
  });

  it('detects Bearer requests for CSRF exemption', () => {
    expect(
      isExtensionBearerRequest({
        headers: { authorization: 'Bearer abc.def.ghi' },
      }),
    ).toBe(true);
    expect(
      isExtensionBearerRequest({ headers: { authorization: 'Basic xyz' } }),
    ).toBe(false);
    expect(
      isExtensionBearerRequest({ headers: { authorization: 'Bearer ' } }),
    ).toBe(false);
    expect(isExtensionBearerRequest({ headers: {} })).toBe(false);
  });

  it('restricts session origins to absent, extension, or same-host', () => {
    expect(isAllowedSessionOrigin(undefined, 'poshtetgarm.ir')).toBe(true);
    expect(
      isAllowedSessionOrigin(
        'chrome-extension://abcdefghijklmnop',
        'poshtetgarm.ir',
      ),
    ).toBe(true);
    expect(
      isAllowedSessionOrigin('https://poshtetgarm.ir', 'poshtetgarm.ir'),
    ).toBe(true);
    expect(
      isAllowedSessionOrigin('https://evil.example', 'poshtetgarm.ir'),
    ).toBe(false);
  });

  it('sets narrow CORS headers for extension preflight and ignores web origins', () => {
    const headers: Record<string, string> = {};
    let statusCode = 0;
    let ended = false;
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k] = v;
      },
      status: (code: number) => {
        statusCode = code;
        return res;
      },
      end: () => {
        ended = true;
      },
    } as unknown as Response;

    let nextCalled = false;
    applyExtensionCors(
      {
        path: '/api/extension/newtab',
        method: 'OPTIONS',
        headers: { origin: 'chrome-extension://abcdefgh' },
      } as unknown as Request,
      res,
      () => {
        nextCalled = true;
      },
    );
    expect(statusCode).toBe(204);
    expect(ended).toBe(true);
    expect(nextCalled).toBe(false);
    expect(headers['Access-Control-Allow-Origin']).toBe(
      'chrome-extension://abcdefgh',
    );
    expect(headers['Access-Control-Allow-Credentials']).toBeUndefined();

    const webHeaders: Record<string, string> = {};
    let webNext = false;
    applyExtensionCors(
      {
        path: '/api/extension/newtab',
        method: 'GET',
        headers: { origin: 'https://evil.example' },
      } as unknown as Request,
      {
        setHeader: (k: string, v: string) => {
          webHeaders[k] = v;
        },
      } as unknown as Response,
      () => {
        webNext = true;
      },
    );
    expect(webNext).toBe(true);
    expect(webHeaders['Access-Control-Allow-Origin']).toBeUndefined();
  });
});

describe('ExtensionController & ExtensionService', () => {
  const dbUser = {
    id: 'u1',
    email: 'test@example.com',
    phone: null,
    passwordHash: 'hash',
    name: 'کاربر آزمایشی',
    role: 'CUSTOMER' as const,
    enabledApplets: null,
    sessionVersion: 2,
    createdAt: new Date('2026-12-01T00:00:00Z'),
  };

  function makeService() {
    const auth = {
      findById: async (id: string) => (id === 'u1' ? dbUser : null),
      signExtensionToken: async () => 'signed-ext-token',
    };
    const tasks = {
      filter: async (_userId: string, filter: { status?: string }) =>
        filter.status !== 'open'
          ? [{ id: 'done-1', title: 'Done' }]
          : [
              {
                id: 't-over',
                title: 'کار معوق',
                date: '2026-12-07',
                time: null,
                priority: 'HIGH',
                done: false,
              },
              {
                id: 't-today-low',
                title: 'کار دوم امروز',
                date: '2026-12-08',
                time: '15:00',
                priority: 'LOW',
                done: false,
              },
              {
                id: 't-today-high',
                title: 'کار مهم امروز',
                date: '2026-12-08',
                time: '10:00',
                priority: 'HIGH',
                done: false,
              },
              {
                id: 't-tomorrow',
                title: 'کار فردا',
                date: '2026-12-09',
                time: null,
                priority: 'NONE',
                done: false,
              },
            ],
    };
    const habits = {
      all: async () => [
        {
          id: 'h1',
          name: 'مطالعه روزانه',
          goal: 1,
          unit: 'بار',
          streak: 4,
          checkins: [{ date: '2026-12-08', value: 1 }],
        },
        {
          id: 'h2',
          name: 'نوشیدن آب',
          goal: 8,
          unit: 'لیوان',
          streak: 2,
          checkins: [],
        },
      ],
    };
    const decks = {
      list: async () => [{ id: 'd1', name: 'Daily Phrases' }],
    };
    const cards = {
      list: async () => [
        {
          id: 'c1',
          deckId: 'd1',
          front: 'resilient',
          back: 'تاب‌آور',
          examples: 'She is very resilient.',
          suspended: false,
        },
        {
          id: 'c2',
          deckId: 'd1',
          front: 'hidden',
          back: 'مخفی',
          examples: '',
          suspended: true,
        },
      ],
    };
    const starters = {
      stats: async () => ({
        due: 7,
        total: 40,
        mature: 12,
        reviewedToday: 5,
        streakDays: 3,
      }),
    };
    const health = {
      nutritionDay: async () => ({
        date: '2026-12-08',
        calorieTarget: 2100,
        calories: 1350,
        proteinG: 80,
        carbsG: 140,
        fatG: 45,
        meals: [{ id: 'm1' }, { id: 'm2' }],
      }),
      week: async () => ({
        from: '2026-12-05',
        to: '2026-12-11',
        sessions: 3,
        minutes: 95,
        calories: 600,
        goalMinutes: 150,
      }),
      workouts: async () => [{ id: 'w1', durationMin: 35 }],
    };
    return new ExtensionService(
      auth as never,
      tasks as never,
      habits as never,
      decks as never,
      cards as never,
      starters as never,
      health as never,
    );
  }

  it('rejects /session from untrusted web origins', () => {
    const controller = new ExtensionController(makeService());
    expect(() =>
      controller.session({ id: 'u1', role: 'CUSTOMER' }, {
        headers: { origin: 'https://evil.example', host: 'poshtetgarm.ir' },
      } as unknown as Request),
    ).toThrow(ForbiddenException);
  });

  it('aggregates planner, habits, english, and health into a single newtab payload', async () => {
    const service = makeService();
    const summary = await service.newTabSummary(
      'u1',
      new Date('2026-12-08T10:00:00Z'),
    );

    expect(summary.tehranDate).toBe('2026-12-08');
    expect(summary.planner.overdueTasks.map((t) => t.id)).toEqual(['t-over']);
    expect(summary.planner.todayTasks.map((t) => t.id)).toEqual([
      't-today-high',
      't-today-low',
    ]);
    expect(summary.planner.completedTodayCount).toBe(1);
    expect(summary.planner.habits).toEqual([
      {
        id: 'h1',
        name: 'مطالعه روزانه',
        goal: 1,
        unit: 'بار',
        todayValue: 1,
        completedToday: true,
        streak: 4,
      },
      {
        id: 'h2',
        name: 'نوشیدن آب',
        goal: 8,
        unit: 'لیوان',
        todayValue: 0,
        completedToday: false,
        streak: 2,
      },
    ]);
    expect(summary.english.dueCount).toBe(7);
    expect(summary.english.nextCards).toHaveLength(1);
    expect(summary.english.nextCards[0]).toMatchObject({
      id: 'c1',
      deckName: 'Daily Phrases',
      front: 'resilient',
    });
    expect(summary.health).toEqual({
      todayCalories: 1350,
      calorieTarget: 2100,
      mealsCount: 2,
      workoutsThisWeek: 3,
      weekWorkoutMinutes: 95,
      weekGoalMinutes: 150,
      todayWorkoutMinutes: 35,
    });
  });
});
