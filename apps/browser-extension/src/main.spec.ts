import { mountNewTab } from './main';

describe('New Tab UI (mountNewTab)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    document.documentElement.setAttribute('data-theme', 'light');
  });

  it('renders clean signed-out view with Jalali calendar, theme toggle, and no non-app widgets', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;

    const root = document.getElementById('app') as HTMLElement;
    await mountNewTab(root);

    const text = root.textContent ?? '';
    expect(text).toContain('Poshtetgarm');
    expect(text).toContain('ورود و اتصال به پشتت‌گرم');
    expect(text).toContain('وقت تهران');
    // Strictly no non-Poshtetgarm widgets
    expect(text).not.toContain('آب‌وهوا');
    expect(text).not.toContain('قیمت ارز');
    expect(text).not.toContain('اوقات شرعی');

    const themeBtn = Array.from(root.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('حالت تیره'),
    );
    expect(themeBtn).toBeDefined();
    themeBtn?.click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('renders all Poshtetgarm widgets when signed in', async () => {
    localStorage.setItem('poshtetgarm_ext_token', JSON.stringify('ext-token'));
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            tehranDate: '2026-12-08',
            user: {
              id: 'u1',
              name: 'نیما',
              email: 'nima@example.com',
              phone: null,
            },
            planner: {
              overdueTasks: [
                {
                  id: 't1',
                  title: 'ارسال گزارش دیروز',
                  date: '2026-12-07',
                  time: null,
                  priority: 'HIGH',
                  done: false,
                },
              ],
              todayTasks: [
                {
                  id: 't2',
                  title: 'مرور برنامهٔ هفته',
                  date: '2026-12-08',
                  time: '14:00',
                  priority: 'MEDIUM',
                  done: false,
                },
              ],
              completedTodayCount: 2,
              habits: [
                {
                  id: 'h1',
                  name: 'پیاده‌روی',
                  goal: 1,
                  unit: 'بار',
                  todayValue: 0,
                  completedToday: false,
                  streak: 5,
                },
              ],
            },
            english: {
              dueCount: 4,
              reviewedToday: 1,
              streakDays: 6,
              nextCards: [
                {
                  id: 'c1',
                  deckId: 'd1',
                  deckName: 'Core Vocabulary',
                  front: 'perseverance',
                  back: 'پشتکار',
                  examples: '',
                },
              ],
            },
            health: {
              todayCalories: 1200,
              calorieTarget: 2000,
              mealsCount: 2,
              workoutsThisWeek: 3,
              weekWorkoutMinutes: 90,
              weekGoalMinutes: 150,
              todayWorkoutMinutes: 30,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    ) as unknown as typeof fetch;

    const root = document.getElementById('app') as HTMLElement;
    await mountNewTab(root);
    // Allow async refreshSummary microtasks to complete
    await new Promise((r) => setTimeout(r, 20));

    const text = root.textContent ?? '';
    expect(text).toContain('سلام نیما');
    expect(text).toContain('ارسال گزارش دیروز');
    expect(text).toContain('مرور برنامهٔ هفته');
    expect(text).toContain('پیاده‌روی');
    expect(text).toContain('پومودورو');
    expect(text).toContain('perseverance');
    expect(text).toContain('خلاصهٔ سلامت');
    expect(text).toContain('دستیار هوش مصنوعی پشتت‌گرم');

    const revealBtn = Array.from(root.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('نمایش پاسخ'),
    );
    revealBtn?.click();
    expect(root.textContent).toContain('پشتکار');
  });

  it('supports countable habit increment/decrement and wont-do on tasks', async () => {
    localStorage.setItem('poshtetgarm_ext_token', JSON.stringify('ext-token'));

    let waterCount = 2;
    let tasks = [
      {
        id: 't-over',
        title: 'کار معوق',
        date: '2026-12-07',
        time: null,
        priority: 'HIGH' as const,
        done: false,
      },
      {
        id: 't-today',
        title: 'کار امروز',
        date: '2026-12-08',
        time: '15:00',
        priority: 'MEDIUM' as const,
        done: false,
      },
    ];
    const mutations: { url: string; method: string; body: unknown }[] = [];

    globalThis.fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;

        if (url.endsWith('/api/extension/newtab')) {
          return new Response(
            JSON.stringify({
              tehranDate: '2026-12-08',
              user: { id: 'u1', name: 'نیما', email: null, phone: null },
              planner: {
                overdueTasks: tasks.filter((t) => t.id === 't-over'),
                todayTasks: tasks.filter((t) => t.id === 't-today'),
                completedTodayCount: 0,
                habits: [
                  {
                    id: 'h-simple',
                    name: 'مدیتیشن',
                    goal: 1,
                    unit: 'بار',
                    todayValue: 0,
                    completedToday: false,
                    streak: 3,
                  },
                  {
                    id: 'h-count',
                    name: 'نوشیدن آب',
                    goal: 8,
                    unit: 'لیوان',
                    todayValue: waterCount,
                    completedToday: waterCount >= 8,
                    streak: 4,
                  },
                ],
              },
              english: {
                dueCount: 0,
                reviewedToday: 0,
                streakDays: 0,
                nextCards: [],
              },
              health: {
                todayCalories: 0,
                calorieTarget: 2000,
                mealsCount: 0,
                workoutsThisWeek: 0,
                weekWorkoutMinutes: 0,
                weekGoalMinutes: 150,
                todayWorkoutMinutes: 0,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (
          url.endsWith('/api/planner/habits/h-count/checkins') &&
          method === 'POST'
        ) {
          mutations.push({ url, method, body });
          waterCount = (body as { value: number }).value;
          return new Response(JSON.stringify({ id: 'h-count' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url.includes('/api/planner/tasks/') && method === 'PATCH') {
          mutations.push({ url, method, body });
          const id = url.split('/').pop();
          tasks = tasks.filter((t) => t.id !== id);
          return new Response(JSON.stringify({ id, done: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response(null, { status: 404 });
      },
    ) as unknown as typeof fetch;

    const root = document.getElementById('app') as HTMLElement;
    await mountNewTab(root);
    await new Promise((r) => setTimeout(r, 20));

    // Countable habit renders Persian progress & stepper, simple habit keeps check button
    expect(root.textContent).toContain('۲ از ۸ لیوان');
    expect(
      root.querySelector('button[aria-label="ثبت عادت مدیتیشن"]'),
    ).not.toBeNull();

    const incBtn = root.querySelector(
      'button[aria-label="افزایش نوشیدن آب"]',
    ) as HTMLButtonElement | null;
    expect(incBtn).not.toBeNull();
    incBtn?.click();
    await new Promise((r) => setTimeout(r, 25));

    expect(mutations[0]).toEqual({
      url: 'https://poshtetgarm.ir/api/planner/habits/h-count/checkins',
      method: 'POST',
      body: { date: '2026-12-08', value: 3 },
    });
    expect(root.textContent).toContain('۳ از ۸ لیوان');

    const decBtn = root.querySelector(
      'button[aria-label="کاهش نوشیدن آب"]',
    ) as HTMLButtonElement | null;
    expect(decBtn).not.toBeNull();
    decBtn?.click();
    await new Promise((r) => setTimeout(r, 25));

    expect(mutations[1]).toEqual({
      url: 'https://poshtetgarm.ir/api/planner/habits/h-count/checkins',
      method: 'POST',
      body: { date: '2026-12-08', value: 2 },
    });
    expect(root.textContent).toContain('۲ از ۸ لیوان');

    // Both overdue and today tasks have a wont-do button
    const wontDoOverdue = root.querySelector(
      'button[aria-label="انجام نمی‌دهم: کار معوق"]',
    ) as HTMLButtonElement | null;
    const wontDoToday = root.querySelector(
      'button[aria-label="انجام نمی‌دهم: کار امروز"]',
    ) as HTMLButtonElement | null;
    expect(wontDoOverdue).not.toBeNull();
    expect(wontDoToday).not.toBeNull();

    wontDoToday?.click();
    await new Promise((r) => setTimeout(r, 25));

    expect(mutations[2]).toEqual({
      url: 'https://poshtetgarm.ir/api/planner/tasks/t-today',
      method: 'PATCH',
      body: { wontDo: true },
    });
    expect(root.textContent).not.toContain('کار امروز');
    expect(root.textContent).toContain('کار معوق');
  });

  it('toggles English card helper sentences (examples) in LTR before and after reveal and resets on next card', async () => {
    localStorage.setItem('poshtetgarm_ext_token', JSON.stringify('ext-token'));

    let cards = [
      {
        id: 'c1',
        deckId: 'd1',
        deckName: 'Core Vocabulary',
        front: 'perseverance',
        back: 'پشتکار',
        examples:
          '- Her perseverance paid off in the end.\n- Learning a language takes perseverance.',
      },
      {
        id: 'c2',
        deckId: 'd1',
        deckName: 'Core Vocabulary',
        front: 'serene',
        back: 'آرام',
        examples: '',
      },
    ];

    globalThis.fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url.endsWith('/api/extension/newtab')) {
          return new Response(
            JSON.stringify({
              tehranDate: '2026-12-08',
              user: { id: 'u1', name: 'نیما', email: null, phone: null },
              planner: {
                overdueTasks: [],
                todayTasks: [],
                completedTodayCount: 0,
                habits: [],
              },
              english: {
                dueCount: cards.length,
                reviewedToday: 0,
                streakDays: 3,
                nextCards: cards,
              },
              health: {
                todayCalories: 0,
                calorieTarget: 2000,
                mealsCount: 0,
                workoutsThisWeek: 0,
                weekWorkoutMinutes: 0,
                weekGoalMinutes: 150,
                todayWorkoutMinutes: 0,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.endsWith('/api/english/cards/c1/review') && method === 'POST') {
          cards = cards.slice(1);
          return new Response(JSON.stringify({ id: 'c1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response(null, { status: 404 });
      },
    ) as unknown as typeof fetch;

    const root = document.getElementById('app') as HTMLElement;
    await mountNewTab(root);
    await new Promise((r) => setTimeout(r, 20));

    // Helper sentences button is shown before reveal, collapsed by default
    const toggleBtn = root.querySelector(
      '.flashcard-examples-btn',
    ) as HTMLButtonElement | null;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('.flashcard-examples')).toBeNull();

    // Open helper sentences on front of card
    toggleBtn?.click();
    const list = root.querySelector('.flashcard-examples');
    expect(list).not.toBeNull();
    expect(list?.getAttribute('dir')).toBe('ltr');
    expect(list?.getAttribute('lang')).toBe('en');
    const items = Array.from(list?.querySelectorAll('li') ?? []).map(
      (li) => li.textContent,
    );
    expect(items).toEqual([
      'Her perseverance paid off in the end.',
      'Learning a language takes perseverance.',
    ]);

    // Reveal answer: answer appears and helper sentences remain accessible/toggleable
    const revealBtn = Array.from(root.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('نمایش پاسخ'),
    );
    revealBtn?.click();
    expect(root.textContent).toContain('پشتکار');
    expect(root.querySelector('.flashcard-examples')).not.toBeNull();

    // Hide helper sentences on back
    const hideBtn = root.querySelector(
      '.flashcard-examples-btn',
    ) as HTMLButtonElement | null;
    expect(hideBtn?.getAttribute('aria-expanded')).toBe('true');
    hideBtn?.click();
    expect(root.querySelector('.flashcard-examples')).toBeNull();

    // Rate card -> moves to c2 (which has no examples -> no helper button)
    const goodBtn = Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent === 'خوب',
    );
    goodBtn?.click();
    await new Promise((r) => setTimeout(r, 25));

    expect(root.textContent).toContain('serene');
    expect(root.querySelector('.flashcard-examples-btn')).toBeNull();
  });
});
