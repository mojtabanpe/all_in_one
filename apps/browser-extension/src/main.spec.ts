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
});
