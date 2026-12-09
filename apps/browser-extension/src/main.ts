import {
  ApiError,
  type AssistantMessage,
  type CardRating,
  type ExtensionNewTabSummary,
  PoshtetgarmApiClient,
} from './lib/api';
import {
  buildJalaliMonthGrid,
  getTehranNow,
  PERSIAN_MONTHS,
  PERSIAN_WEEKDAYS_SHORT,
  toPersianDigits,
} from './lib/jalali';
import {
  completePomodoro,
  createInitialPomodoro,
  formatTimer,
  getRemainingSeconds,
  normalizePomodoroState,
  pausePomodoro,
  type PomodoroMode,
  type PomodoroState,
  resetPomodoro,
  startPomodoro,
} from './lib/pomodoro';
import { generateConnectState } from './lib/connect';
import { parseExampleLines } from './lib/flashcard';
import { ExtensionTtsController } from './lib/tts';
import {
  formatHabitProgress,
  HABIT_MAX_VALUE,
  isCountableHabit,
  nextHabitValue,
} from './lib/habits';
import {
  onStorageChange,
  readStorage,
  removeStorage,
  type ThemePreference,
  writeStorage,
} from './lib/storage';

interface AppState {
  theme: ThemePreference;
  token: string | null;
  summary: ExtensionNewTabSummary | null;
  loading: boolean;
  statusMessage: string | null;
  calYear: number;
  calMonth: number;
  pomodoro: PomodoroState;
  pomoNote: string | null;
  activeCardId: string | null;
  cardRevealed: boolean;
  cardExamplesOpen: boolean;
  reviewBusy: boolean;
  assistantMessages: AssistantMessage[];
  assistantBusy: boolean;
  assistantError: string | null;
  assistantNeedsPlan: boolean;
}

const api = new PoshtetgarmApiClient();

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(
  href: string,
  className: string,
  text: string,
): HTMLAnchorElement {
  const a = el('a', className, text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function applyTheme(theme: ThemePreference): void {
  document.documentElement.setAttribute('data-theme', theme);
}

export async function mountNewTab(root: HTMLElement): Promise<void> {
  const nowParts = getTehranNow();
  const savedTheme = await readStorage('theme');
  const defaultTheme: ThemePreference =
    savedTheme ??
    (window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light');
  applyTheme(defaultTheme);

  const [savedToken, savedSummary, savedPomodoro] = await Promise.all([
    readStorage('token'),
    readStorage('cachedSummary'),
    readStorage('pomodoro'),
  ]);

  const state: AppState = {
    theme: defaultTheme,
    token: savedToken ?? null,
    summary: savedSummary ?? null,
    loading: Boolean(savedToken),
    statusMessage: null,
    calYear: nowParts.jalali.jy,
    calMonth: nowParts.jalali.jm,
    pomodoro: normalizePomodoroState(savedPomodoro),
    pomoNote: null,
    activeCardId: null,
    cardRevealed: false,
    cardExamplesOpen: false,
    reviewBusy: false,
    assistantMessages: [],
    assistantBusy: false,
    assistantError: null,
    assistantNeedsPlan: false,
  };

  let clockTimeEl: HTMLElement | null = null;
  let pomoTimerEl: HTMLElement | null = null;
  const tts = new ExtensionTtsController({
    onChange: () => render(),
    onUnauthorized: () => {
      void disconnect(
        'نشست شما منقضی شده است؛ لطفاً دوباره به پشتت‌گرم متصل شوید.',
      );
    },
  });

  async function savePomodoro(next: PomodoroState): Promise<void> {
    state.pomodoro = next;
    await writeStorage('pomodoro', next);
  }

  async function refreshSummary(silent = false): Promise<void> {
    if (!state.token) return;
    if (!silent) {
      state.loading = true;
      render();
    }
    try {
      const summary = await api.fetchNewTabSummary(state.token);
      state.summary = summary;
      state.statusMessage = null;
      await writeStorage('cachedSummary', summary);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await disconnect(
          'نشست شما منقضی شده است؛ لطفاً دوباره به پشتت‌گرم متصل شوید.',
        );
        return;
      } else {
        state.statusMessage =
          'امکان به‌روزرسانی از سرور نبود؛ آخرین داده‌های ذخیره‌شده نمایش داده می‌شوند.';
      }
    } finally {
      state.loading = false;
      render();
    }
  }

  async function requestHostPermissionIfNeeded(): Promise<void> {
    const g = globalThis as unknown as {
      browser?: {
        permissions?: {
          request?(perms: { origins: string[] }): Promise<boolean>;
        };
      };
      chrome?: {
        permissions?: {
          request?(perms: { origins: string[] }): Promise<boolean>;
        };
      };
    };
    const perms = g.browser?.permissions ?? g.chrome?.permissions;
    if (!perms?.request) return;
    try {
      await perms.request({ origins: [`${api.origin}/*`] });
    } catch {
      // already granted or unavailable in preview environment
    }
  }

  async function startConnectFlow(): Promise<void> {
    await requestHostPermissionIfNeeded();
    const connectState = generateConnectState();
    await writeStorage('pendingConnect', {
      state: connectState,
      createdAt: Date.now(),
    });
    window.open(api.connectUrl(connectState), '_blank', 'noopener,noreferrer');
    state.statusMessage =
      'صفحهٔ اتصال امن پشتت‌گرم باز شد؛ پس از ورود یا تأیید نشست، این تب به‌طور خودکار متصل می‌شود.';
    render();
  }

  async function checkStoredToken(): Promise<boolean> {
    const latestToken = await readStorage('token');
    if (latestToken && latestToken !== state.token) {
      state.token = latestToken;
      state.statusMessage = null;
      await refreshSummary(false);
      return true;
    }
    return false;
  }

  async function disconnect(message: string | null = null): Promise<void> {
    tts.stop(true, true);
    state.token = null;
    state.summary = null;
    state.activeCardId = null;
    state.cardRevealed = false;
    state.cardExamplesOpen = false;
    state.assistantMessages = [];
    state.statusMessage = message;
    await removeStorage(['token', 'cachedSummary']);
    render();
  }

  function renderHeader(): HTMLElement {
    const header = el('header', 'topbar');

    const brand = el('div', 'brand');
    const logo = el('img', 'brand-logo');
    logo.src = './icons/icon-48.png';
    logo.alt = 'Poshtetgarm';
    const titles = el('div');
    titles.append(
      el('div', 'brand-title', 'Poshtetgarm'),
      el(
        'div',
        'brand-sub',
        state.summary?.user.name
          ? `سلام ${state.summary.user.name}`
          : 'تب جدید پشتت‌گرم',
      ),
    );
    brand.append(logo, titles);

    const actions = el('div', 'topbar-actions');
    actions.append(link(api.appUrl('/app/'), 'btn btn-sm', 'باز کردن وب‌اپ'));

    if (state.token) {
      const refreshBtn = el(
        'button',
        'btn btn-sm',
        state.loading ? 'در حال همگام‌سازی...' : 'به‌روزرسانی',
      );
      refreshBtn.type = 'button';
      refreshBtn.disabled = state.loading;
      refreshBtn.addEventListener('click', () => void refreshSummary(false));
      actions.append(refreshBtn);
    }

    const themeBtn = el(
      'button',
      'btn btn-sm',
      state.theme === 'dark' ? 'حالت روشن' : 'حالت تیره',
    );
    themeBtn.type = 'button';
    themeBtn.setAttribute('aria-label', 'تغییر حالت روشن و تیره');
    themeBtn.addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      applyTheme(state.theme);
      void writeStorage('theme', state.theme);
      render();
    });
    actions.append(themeBtn);

    if (state.token) {
      const outBtn = el('button', 'btn btn-ghost btn-sm', 'قطع اتصال');
      outBtn.type = 'button';
      outBtn.addEventListener('click', () => void disconnect(null));
      actions.append(outBtn);
    }

    header.append(brand, actions);
    return header;
  }

  function renderCalendarCard(extraClass = ''): HTMLElement {
    const card = el('section', `card ${extraClass}`.trim());
    const now = getTehranNow();

    const clockWrap = el('div', 'clock-display');
    const timeEl = el('div', 'clock-time', now.timeLabel);
    clockTimeEl = timeEl;
    const dateBox = el('div');
    dateBox.append(
      el('div', 'clock-date', now.dateLabel),
      el('div', 'clock-weekday', `${now.weekdayLabel}، وقت تهران`),
    );
    clockWrap.append(dateBox, timeEl);

    const calHeader = el('div', 'cal-header');
    calHeader.append(
      el(
        'span',
        undefined,
        `${PERSIAN_MONTHS[state.calMonth - 1]} ${toPersianDigits(state.calYear)}`,
      ),
    );
    const nav = el('div', 'cal-nav');
    const prevBtn = el('button', 'btn btn-ghost btn-sm', '‹');
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'ماه قبل');
    prevBtn.addEventListener('click', () => {
      if (state.calMonth === 1) {
        state.calMonth = 12;
        state.calYear -= 1;
      } else {
        state.calMonth -= 1;
      }
      render();
    });
    const todayBtn = el('button', 'btn btn-ghost btn-sm', 'امروز');
    todayBtn.type = 'button';
    todayBtn.addEventListener('click', () => {
      state.calYear = now.jalali.jy;
      state.calMonth = now.jalali.jm;
      render();
    });
    const nextBtn = el('button', 'btn btn-ghost btn-sm', '›');
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', 'ماه بعد');
    nextBtn.addEventListener('click', () => {
      if (state.calMonth === 12) {
        state.calMonth = 1;
        state.calYear += 1;
      } else {
        state.calMonth += 1;
      }
      render();
    });
    nav.append(prevBtn, todayBtn, nextBtn);
    calHeader.append(nav);

    const grid = el('div', 'cal-grid');
    for (const dow of PERSIAN_WEEKDAYS_SHORT) {
      grid.append(el('div', 'cal-dow', dow));
    }
    const cells = buildJalaliMonthGrid(
      state.calYear,
      state.calMonth,
      now.jalali,
    );
    for (const cell of cells) {
      const classes = ['cal-day'];
      if (cell.isFriday) classes.push('is-friday');
      if (cell.isToday) classes.push('is-today');
      grid.append(
        el(
          'div',
          classes.join(' '),
          cell.day !== null ? toPersianDigits(cell.day) : '',
        ),
      );
    }

    card.append(clockWrap, calHeader, grid);
    return card;
  }

  function renderGuestView(): HTMLElement {
    const grid = el('main', 'guest-grid');

    const connectCard = el('section', 'card connect-card');
    const top = el('div');
    top.append(
      el('h1', 'connect-heading', 'میز کار روزانهٔ پشتت‌گرم در هر تب جدید'),
      el(
        'p',
        'connect-desc',
        'برای نمایش کارهای امروز، عادت‌ها، مرور سریع کارت‌های انگلیسی، خلاصهٔ سلامت و دستیار هوش مصنوعی، به حساب پشتت‌گرم متصل شوید. رمز عبور شما هرگز در افزونه ذخیره نمی‌شود.',
      ),
    );

    const chips = el('div', 'feature-chips');
    for (const label of [
      'تقویم شمسی',
      'برنامه‌ریز و کارهای امروز',
      'عادت‌ها',
      'پومودورو',
      'مرور سریع انگلیسی',
      'خلاصهٔ سلامت',
      'دستیار هوش مصنوعی',
    ]) {
      chips.append(el('span', 'pill', label));
    }
    top.append(chips);

    const actions = el('div', 'connect-actions');
    const connectBtn = el(
      'button',
      'btn btn-primary',
      'ورود و اتصال به پشتت‌گرم',
    );
    connectBtn.type = 'button';
    connectBtn.addEventListener('click', () => {
      void startConnectFlow();
    });

    const retryBtn = el('button', 'btn', 'بررسی مجدد اتصال');
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', async () => {
      const ok = await checkStoredToken();
      if (!ok) {
        await startConnectFlow();
      }
    });

    actions.append(connectBtn, retryBtn);
    connectCard.append(top, actions);

    grid.append(connectCard, renderCalendarCard());
    return grid;
  }

  function renderTasksCard(): HTMLElement {
    const card = el('section', 'card col-4');
    const planner = state.summary?.planner;
    const overdue = planner?.overdueTasks ?? [];
    const today = planner?.todayTasks ?? [];

    const header = el('div', 'card-header');
    const titleGroup = el('div', 'card-title-group');
    const dot = el('span', 'card-dot');
    dot.style.background = 'var(--accent-planner)';
    titleGroup.append(dot, el('h2', 'card-title', 'کارهای امروز و معوق'));
    if (planner) {
      titleGroup.append(
        el(
          'span',
          'pill pill-success',
          `${toPersianDigits(planner.completedTodayCount)} انجام‌شده`,
        ),
      );
    }
    header.append(
      titleGroup,
      link(api.appUrl('/app/planner'), 'card-link', 'برنامه‌ریز ←'),
    );
    card.append(header);

    const form = el('form', 'quick-form');
    const input = el('input', 'input');
    input.type = 'text';
    input.placeholder = 'افزودن سریع کار برای امروز...';
    input.maxLength = 200;
    const addBtn = el('button', 'btn btn-primary btn-sm', 'افزودن');
    addBtn.type = 'submit';
    form.append(input, addBtn);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const title = input.value.trim();
      if (!title || !state.token) return;
      addBtn.disabled = true;
      try {
        const tehranDate = state.summary?.tehranDate ?? getTehranNow().isoDate;
        await api.createTodayTask(state.token, title, tehranDate);
        input.value = '';
        await refreshSummary(true);
      } catch {
        state.statusMessage = 'افزودن کار ناموفق بود.';
        render();
      } finally {
        addBtn.disabled = false;
      }
    });
    card.append(form);

    if (overdue.length === 0 && today.length === 0) {
      card.append(
        el(
          'p',
          'empty-note',
          'کار معوق یا برنامه‌ریزی‌شدهٔ انجام‌نشده‌ای برای امروز ندارید.',
        ),
      );
      return card;
    }

    const appendTaskList = (items: typeof today, isOverdue: boolean) => {
      const ul = el('ul', 'list');
      for (const task of items) {
        const li = el('li', 'row-item');
        const check = el('button', 'check-btn');
        check.type = 'button';
        check.dataset['priority'] = task.priority;
        check.setAttribute('aria-label', `تکمیل کار ${task.title}`);

        const label = el('span', 'row-text', task.title);

        const wontDoBtn = el('button', 'wontdo-btn', 'انجام نمی‌دهم');
        wontDoBtn.type = 'button';
        wontDoBtn.title = 'انجام نمی‌دهم';
        wontDoBtn.setAttribute('aria-label', `انجام نمی‌دهم: ${task.title}`);

        check.addEventListener('click', async () => {
          if (!state.token) return;
          check.disabled = true;
          wontDoBtn.disabled = true;
          check.classList.add('is-done');
          check.textContent = '✓';
          label.classList.add('is-done');
          try {
            await api.setTaskDone(state.token, task.id, true);
            await refreshSummary(true);
          } catch {
            check.disabled = false;
            wontDoBtn.disabled = false;
            check.classList.remove('is-done');
            check.textContent = '';
            label.classList.remove('is-done');
          }
        });

        wontDoBtn.addEventListener('click', async () => {
          if (!state.token) return;
          check.disabled = true;
          wontDoBtn.disabled = true;
          label.classList.add('is-done');
          try {
            await api.setTaskWontDo(state.token, task.id, true);
            await refreshSummary(true);
          } catch {
            check.disabled = false;
            wontDoBtn.disabled = false;
            label.classList.remove('is-done');
          }
        });

        li.append(check, label);
        if (isOverdue) {
          li.append(el('span', 'pill pill-danger', 'معوق'));
        } else if (task.time) {
          li.append(el('span', 'pill', toPersianDigits(task.time)));
        }
        li.append(wontDoBtn);
        ul.append(li);
      }
      card.append(ul);
    };

    if (overdue.length > 0) {
      card.append(
        el('div', 'section-label', `معوق (${toPersianDigits(overdue.length)})`),
      );
      appendTaskList(overdue, true);
    }
    if (today.length > 0) {
      card.append(
        el('div', 'section-label', `امروز (${toPersianDigits(today.length)})`),
      );
      appendTaskList(today, false);
    }

    return card;
  }

  function renderHabitsCard(): HTMLElement {
    const card = el('section', 'card col-4');
    const habits = state.summary?.planner.habits ?? [];

    const header = el('div', 'card-header');
    const titleGroup = el('div', 'card-title-group');
    const dot = el('span', 'card-dot');
    dot.style.background = 'var(--brand-sun)';
    titleGroup.append(dot, el('h2', 'card-title', 'عادت‌های امروز'));
    header.append(
      titleGroup,
      link(api.appUrl('/app/planner/habits'), 'card-link', 'همهٔ عادت‌ها ←'),
    );
    card.append(header);

    if (habits.length === 0) {
      card.append(el('p', 'empty-note', 'هنوز عادت فعالی ثبت نشده است.'));
      return card;
    }

    const ul = el('ul', 'list');
    for (const habit of habits) {
      const tehranDate = state.summary?.tehranDate ?? getTehranNow().isoDate;

      if (isCountableHabit(habit)) {
        const li = el('li', 'row-item habit-row');
        const info = el('div', 'habit-info');
        const text = el(
          'span',
          `row-text${habit.completedToday ? ' is-done' : ''}`,
          habit.name,
        );
        const meta = el('div', 'habit-meta');
        const progress = el(
          'span',
          `habit-progress${habit.completedToday ? ' is-done' : ''}`,
          formatHabitProgress(habit),
        );
        meta.append(progress);
        if (habit.streak > 0) {
          meta.append(
            el('span', 'pill', `${toPersianDigits(habit.streak)} روز`),
          );
        }
        info.append(text, meta);

        const counter = el('div', 'habit-counter');
        const decBtn = el('button', 'counter-btn', '−');
        decBtn.type = 'button';
        decBtn.dataset['action'] = 'decrement';
        decBtn.title = 'کاهش';
        decBtn.setAttribute('aria-label', `کاهش ${habit.name}`);
        decBtn.disabled = habit.todayValue <= 0;

        const valEl = el(
          'span',
          'counter-val',
          toPersianDigits(habit.todayValue),
        );

        const incBtn = el(
          'button',
          `counter-btn counter-btn-inc${habit.completedToday ? ' is-done' : ''}`,
          '+',
        );
        incBtn.type = 'button';
        incBtn.dataset['action'] = 'increment';
        incBtn.title = 'افزایش';
        incBtn.setAttribute('aria-label', `افزایش ${habit.name}`);
        incBtn.disabled = habit.todayValue >= HABIT_MAX_VALUE;

        const updateCount = async (delta: -1 | 1) => {
          if (!state.token) return;
          const nextVal = nextHabitValue(habit, delta);
          if (nextVal === habit.todayValue) return;
          decBtn.disabled = true;
          incBtn.disabled = true;
          try {
            await api.checkinHabit(state.token, habit.id, tehranDate, nextVal);
            await refreshSummary(true);
          } catch {
            decBtn.disabled = habit.todayValue <= 0;
            incBtn.disabled = habit.todayValue >= HABIT_MAX_VALUE;
          }
        };

        decBtn.addEventListener('click', () => {
          void updateCount(-1);
        });
        incBtn.addEventListener('click', () => {
          void updateCount(1);
        });

        counter.append(incBtn, valEl, decBtn);
        li.append(info, counter);
        ul.append(li);
        continue;
      }

      const li = el('li', 'row-item');
      const check = el(
        'button',
        `check-btn${habit.completedToday ? ' is-done' : ''}`,
        habit.completedToday ? '✓' : '',
      );
      check.type = 'button';
      check.setAttribute('aria-label', `ثبت عادت ${habit.name}`);
      check.addEventListener('click', async () => {
        if (!state.token) return;
        check.disabled = true;
        const nextVal = nextHabitValue(habit);
        try {
          await api.checkinHabit(state.token, habit.id, tehranDate, nextVal);
          await refreshSummary(true);
        } catch {
          check.disabled = false;
        }
      });

      const text = el(
        'span',
        `row-text${habit.completedToday ? ' is-done' : ''}`,
        habit.name,
      );
      const streak = el('span', 'pill', `${toPersianDigits(habit.streak)} روز`);
      li.append(check, text, streak);
      ul.append(li);
    }
    card.append(ul);
    return card;
  }

  function renderPomodoroCard(): HTMLElement {
    const card = el('section', 'card col-3 col-4');
    card.className = 'card col-4';

    const header = el('div', 'card-header');
    const titleGroup = el('div', 'card-title-group');
    const dot = el('span', 'card-dot');
    dot.style.background = 'var(--brand-teal)';
    titleGroup.append(
      dot,
      el('h2', 'card-title', 'پومودورو'),
      el(
        'span',
        'pill',
        `${toPersianDigits(state.pomodoro.completedSessions)} جلسه`,
      ),
    );
    header.append(
      titleGroup,
      link(api.appUrl('/app/planner/focus'), 'card-link', 'تمرکز ←'),
    );
    card.append(header);

    const tabs = el('div', 'pomo-tabs');
    const modes: { id: PomodoroMode; label: string }[] = [
      { id: 'focus', label: 'تمرکز ۲۵' },
      { id: 'shortBreak', label: 'استراحت ۵' },
      { id: 'longBreak', label: 'استراحت ۱۵' },
    ];
    for (const m of modes) {
      const btn = el(
        'button',
        `pomo-tab${state.pomodoro.mode === m.id ? ' is-active' : ''}`,
        m.label,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        state.pomoNote = null;
        void savePomodoro(resetPomodoro(state.pomodoro, m.id)).then(render);
      });
      tabs.append(btn);
    }
    card.append(tabs);

    const timer = el(
      'div',
      'pomo-timer',
      formatTimer(getRemainingSeconds(state.pomodoro)),
    );
    pomoTimerEl = timer;
    card.append(timer);

    const controls = el('div', 'pomo-controls');
    const toggleBtn = el(
      'button',
      'btn btn-primary btn-sm',
      state.pomodoro.running ? 'توقف موقت' : 'شروع',
    );
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', () => {
      state.pomoNote = null;
      const next = state.pomodoro.running
        ? pausePomodoro(state.pomodoro)
        : startPomodoro(state.pomodoro);
      void savePomodoro(next).then(render);
    });

    const resetBtn = el('button', 'btn btn-sm', 'بازنشانی');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      state.pomoNote = null;
      void savePomodoro(resetPomodoro(state.pomodoro)).then(render);
    });
    controls.append(toggleBtn, resetBtn);
    card.append(controls);

    if (state.pomoNote) {
      card.append(el('p', 'empty-note', state.pomoNote));
    }
    return card;
  }

  function createSpeakerIcon(): SVGSVGElement {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    const body = document.createElementNS(ns, 'polygon');
    body.setAttribute('points', '11 5 6 9 2 9 2 15 6 15 11 19 11 5');
    const wave1 = document.createElementNS(ns, 'path');
    wave1.setAttribute('d', 'M15.54 8.46a5 5 0 0 1 0 7.07');
    const wave2 = document.createElementNS(ns, 'path');
    wave2.setAttribute('d', 'M19.07 4.93a10 10 0 0 1 0 14.14');

    svg.append(body, wave1, wave2);
    return svg;
  }

  function createSpeakButton(
    key: string,
    text: string,
    idleLabel: string,
    compact = false,
  ): HTMLButtonElement {
    const snap = tts.snapshot;
    const isCurrent = snap.activeKey === key && snap.status !== 'idle';
    const isLoading = isCurrent && snap.status === 'loading';
    const isPlaying = isCurrent && snap.status === 'playing';

    const btn = el(
      'button',
      `btn btn-sm flashcard-speak-btn${compact ? ' flashcard-speak-btn-sm' : ''}${isLoading ? ' is-loading' : ''}${isPlaying ? ' is-playing' : ''}`,
    );
    btn.type = 'button';
    const ariaLabel = isLoading
      ? 'در حال آماده‌سازی تلفظ'
      : isPlaying
        ? 'توقف تلفظ'
        : idleLabel;
    btn.setAttribute('aria-label', ariaLabel);
    btn.title = ariaLabel;
    btn.setAttribute('aria-pressed', String(isCurrent));
    btn.append(createSpeakerIcon());
    if (!compact) {
      btn.append(
        el(
          'span',
          'flashcard-speak-label',
          isLoading ? 'در حال پخش...' : isPlaying ? 'توقف' : 'تلفظ',
        ),
      );
    }
    btn.addEventListener('click', () => {
      const token = state.token;
      if (!token) return;
      void tts.toggle(key, text, () => api.fetchSpeech(token, text));
    });
    return btn;
  }

  function renderEnglishCard(): HTMLElement {
    const card = el('section', 'card col-4');
    const eng = state.summary?.english;

    const header = el('div', 'card-header');
    const titleGroup = el('div', 'card-title-group');
    const dot = el('span', 'card-dot');
    dot.style.background = 'var(--accent-english)';
    titleGroup.append(dot, el('h2', 'card-title', 'انگلیسی (Recall)'));
    if (eng) {
      titleGroup.append(
        el(
          'span',
          `pill${eng.dueCount > 0 ? ' pill-warning' : ' pill-success'}`,
          `${toPersianDigits(eng.dueCount)} سررسید`,
        ),
      );
    }
    header.append(
      titleGroup,
      link(api.appUrl('/app/english/study'), 'card-link', 'جلسهٔ مرور ←'),
    );
    card.append(header);

    const current = eng?.nextCards[0];
    if (!current) {
      tts.stop(true, true);
      state.activeCardId = null;
      state.cardRevealed = false;
      state.cardExamplesOpen = false;
      card.append(
        el(
          'p',
          'empty-note',
          eng
            ? `همهٔ کارت‌های امروز مرور شده‌اند! زنجیره: ${toPersianDigits(eng.streakDays)} روز`
            : 'در حال بارگذاری کارت‌ها...',
        ),
      );
      return card;
    }

    if (state.activeCardId !== current.id) {
      tts.stop(true, true);
      state.activeCardId = current.id;
      state.cardRevealed = false;
      state.cardExamplesOpen = false;
    }

    const examples = parseExampleLines(current.examples);

    const box = el('div', 'flashcard-box');
    const frontRow = el('div', 'flashcard-front-row');
    const frontEl = el('div', 'flashcard-front', current.front);
    frontEl.setAttribute('dir', 'ltr');
    frontEl.setAttribute('lang', 'en');
    const speakFrontBtn = createSpeakButton(
      `card:${current.id}`,
      current.front,
      'شنیدن تلفظ',
    );
    frontRow.append(frontEl, speakFrontBtn);
    box.append(el('div', 'flashcard-deck', current.deckName), frontRow);

    if (tts.snapshot.error) {
      const errEl = el('p', 'flashcard-tts-error', tts.snapshot.error);
      errEl.setAttribute('role', 'alert');
      box.append(errEl);
    }

    if (state.cardRevealed) {
      const back = el('div', 'flashcard-back', current.back);
      back.setAttribute('dir', 'auto');
      box.append(back);
    }

    if (examples.length > 0) {
      const examplesToggle = el(
        'button',
        'btn btn-sm flashcard-examples-btn',
        state.cardExamplesOpen ? 'مخفی کردن جمله‌های کمکی' : 'جمله‌های کمکی',
      );
      examplesToggle.type = 'button';
      examplesToggle.setAttribute(
        'aria-expanded',
        String(state.cardExamplesOpen),
      );
      examplesToggle.addEventListener('click', () => {
        state.cardExamplesOpen = !state.cardExamplesOpen;
        render();
      });

      const actionsRow = el('div', 'flashcard-actions');
      if (!state.cardRevealed) {
        const revealBtn = el('button', 'btn btn-primary btn-sm', 'نمایش پاسخ');
        revealBtn.type = 'button';
        revealBtn.addEventListener('click', () => {
          state.cardRevealed = true;
          render();
        });
        actionsRow.append(revealBtn, examplesToggle);
      } else {
        actionsRow.append(examplesToggle);
      }
      box.append(actionsRow);

      if (state.cardExamplesOpen) {
        const examplesList = el('ul', 'flashcard-examples');
        examplesList.setAttribute('dir', 'ltr');
        examplesList.setAttribute('lang', 'en');
        for (const [index, line] of examples.entries()) {
          const item = el('li', 'flashcard-example-item');
          item.append(
            el('span', 'flashcard-example-text', line),
            createSpeakButton(
              `example:${current.id}:${index}`,
              line,
              'شنیدن تلفظ جملهٔ کمکی',
              true,
            ),
          );
          examplesList.append(item);
        }
        box.append(examplesList);
      }
    } else if (!state.cardRevealed) {
      const revealBtn = el('button', 'btn btn-primary btn-sm', 'نمایش پاسخ');
      revealBtn.type = 'button';
      revealBtn.addEventListener('click', () => {
        state.cardRevealed = true;
        render();
      });
      box.append(revealBtn);
    }

    if (state.cardRevealed) {
      const ratings = el('div', 'rating-row');
      const items: { id: CardRating; label: string }[] = [
        { id: 'again', label: 'دوباره' },
        { id: 'hard', label: 'سخت' },
        { id: 'good', label: 'خوب' },
        { id: 'easy', label: 'آسان' },
      ];
      for (const r of items) {
        const b = el('button', 'btn btn-sm', r.label);
        b.type = 'button';
        b.disabled = state.reviewBusy;
        b.addEventListener('click', async () => {
          if (!state.token) return;
          tts.stop(true, true);
          state.reviewBusy = true;
          render();
          try {
            await api.reviewCard(state.token, current.id, r.id);
            state.cardRevealed = false;
            state.cardExamplesOpen = false;
            await refreshSummary(true);
          } finally {
            state.reviewBusy = false;
            render();
          }
        });
        ratings.append(b);
      }
      box.append(ratings);
    }

    card.append(box);
    return card;
  }

  function renderHealthCard(): HTMLElement {
    const card = el('section', 'card col-4');
    const health = state.summary?.health;

    const header = el('div', 'card-header');
    const titleGroup = el('div', 'card-title-group');
    const dot = el('span', 'card-dot');
    dot.style.background = 'var(--accent-health)';
    titleGroup.append(dot, el('h2', 'card-title', 'خلاصهٔ سلامت'));
    header.append(
      titleGroup,
      link(api.appUrl('/app/health'), 'card-link', 'بخش سلامت ←'),
    );
    card.append(header);

    if (!health) {
      card.append(el('p', 'empty-note', 'در حال بارگذاری خلاصهٔ سلامت...'));
      return card;
    }

    const calPct = Math.min(
      100,
      Math.round(
        (health.todayCalories / Math.max(1, health.calorieTarget)) * 100,
      ),
    );
    const stats = el('div', 'health-stats');

    const calTile = el('div', 'stat-tile');
    calTile.append(
      el('span', 'stat-label', 'کالری امروز'),
      el(
        'span',
        'stat-value',
        `${toPersianDigits(health.todayCalories)} / ${toPersianDigits(health.calorieTarget)}`,
      ),
      el(
        'span',
        'stat-label',
        `${toPersianDigits(health.mealsCount)} وعده ثبت‌شده`,
      ),
    );

    const fitTile = el('div', 'stat-tile');
    fitTile.append(
      el('span', 'stat-label', 'تمرین این هفته'),
      el(
        'span',
        'stat-value',
        `${toPersianDigits(health.workoutsThisWeek)} جلسه`,
      ),
      el(
        'span',
        'stat-label',
        `${toPersianDigits(health.weekWorkoutMinutes)} از ${toPersianDigits(health.weekGoalMinutes)} دقیقه`,
      ),
    );

    stats.append(calTile, fitTile);

    const track = el('div', 'progress-track');
    const fill = el('div', 'progress-fill');
    fill.style.width = `${calPct}%`;
    track.append(fill);

    card.append(stats, track);
    return card;
  }

  function renderAssistantCard(): HTMLElement {
    const card = el('section', 'card col-12');

    const header = el('div', 'card-header');
    const titleGroup = el('div', 'card-title-group');
    const dot = el('span', 'card-dot');
    dot.style.background = 'var(--brand-teal)';
    titleGroup.append(
      dot,
      el('h2', 'card-title', 'دستیار هوش مصنوعی پشتت‌گرم'),
    );
    header.append(
      titleGroup,
      link(api.appUrl('/app/'), 'card-link', 'باز کردن اپ ←'),
    );
    card.append(header);

    if (state.assistantMessages.length > 0) {
      const log = el('div', 'assistant-log');
      for (const m of state.assistantMessages) {
        log.append(
          el(
            'div',
            `msg ${m.role === 'user' ? 'msg-user' : 'msg-assistant'}`,
            m.content,
          ),
        );
      }
      card.append(log);
    }

    if (state.assistantError) {
      const note = el('div', 'status-banner', state.assistantError);
      if (state.assistantNeedsPlan) {
        note.append(
          ' ',
          link(api.appUrl('/app/billing'), 'card-link', 'مشاهدهٔ اشتراک ←'),
        );
      }
      card.append(note);
    }

    const form = el('form', 'quick-form');
    const input = el('input', 'input');
    input.type = 'text';
    input.placeholder =
      'مثلاً: «کار فردا ساعت ۱۰ جلسهٔ تیم را ثبت کن» یا «ناهار امروز چقدر کالری داشت؟»';
    input.maxLength = 1000;
    input.disabled = state.assistantBusy;
    const sendBtn = el(
      'button',
      'btn btn-primary btn-sm',
      state.assistantBusy ? 'در حال پاسخ...' : 'ارسال',
    );
    sendBtn.type = 'submit';
    sendBtn.disabled = state.assistantBusy;
    form.append(input, sendBtn);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = input.value.trim();
      if (!text || !state.token || state.assistantBusy) return;
      state.assistantMessages = [
        ...state.assistantMessages.slice(-10),
        { role: 'user', content: text },
      ];
      state.assistantBusy = true;
      state.assistantError = null;
      state.assistantNeedsPlan = false;
      input.value = '';
      render();
      try {
        const reply = await api.sendAssistantChat(
          state.token,
          state.assistantMessages,
        );
        state.assistantMessages = [
          ...state.assistantMessages,
          { role: 'assistant', content: reply.reply, log: reply.log },
        ];
        if (reply.changed) {
          await refreshSummary(true);
        }
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.status === 402 || err.status === 403)
        ) {
          state.assistantNeedsPlan = true;
          state.assistantError =
            'استفاده از دستیار هوش مصنوعی نیازمند دورهٔ آزمایشی فعال یا اشتراک پشتت‌گرم است.';
        } else {
          state.assistantError =
            err instanceof Error
              ? err.message
              : 'خطا در ارتباط با دستیار هوش مصنوعی.';
        }
      } finally {
        state.assistantBusy = false;
        render();
      }
    });

    card.append(form);
    return card;
  }

  function render(): void {
    root.innerHTML = '';
    clockTimeEl = null;
    pomoTimerEl = null;

    root.append(renderHeader());

    if (state.statusMessage) {
      root.append(el('div', 'status-banner', state.statusMessage));
    }

    if (!state.token) {
      root.append(renderGuestView());
      return;
    }

    const grid = el('main', 'dashboard-grid');
    grid.append(
      renderCalendarCard('col-4'),
      renderTasksCard(),
      renderHabitsCard(),
      renderPomodoroCard(),
      renderEnglishCard(),
      renderHealthCard(),
      renderAssistantCard(),
    );
    root.append(grid);
  }

  render();

  if (state.token) {
    void refreshSummary(Boolean(state.summary));
  }

  // Pick up token saved by background.js immediately after first-party connect handoff
  onStorageChange('token', (newToken) => {
    if (newToken && newToken !== state.token) {
      state.token = newToken;
      state.statusMessage = null;
      void refreshSummary(false);
    } else if (!newToken && state.token) {
      state.token = null;
      tts.stop(true, true);
      state.summary = null;
      render();
    }
  });

  window.addEventListener('pagehide', () => {
    tts.stop(true, true);
  });

  // Re-check stored token or refresh summary when returning to the tab
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (!state.token) {
        void checkStoredToken();
      } else {
        void refreshSummary(true);
      }
    }
  });

  // Live Tehran clock & Pomodoro tick every second
  window.setInterval(() => {
    const now = getTehranNow();
    if (clockTimeEl) {
      clockTimeEl.textContent = now.timeLabel;
    }
    if (state.pomodoro.running) {
      const remaining = getRemainingSeconds(state.pomodoro);
      if (pomoTimerEl) {
        pomoTimerEl.textContent = formatTimer(remaining);
      }
      if (remaining <= 0) {
        const { nextState, loggedFocus } = completePomodoro(state.pomodoro);
        state.pomoNote = loggedFocus
          ? 'جلسهٔ تمرکز به پایان رسید و در پشتت‌گرم ثبت شد.'
          : 'زمان استراحت به پایان رسید.';
        void savePomodoro(nextState).then(render);
        if (loggedFocus && state.token) {
          void api
            .logFocusSession(
              state.token,
              loggedFocus.startAt,
              loggedFocus.endAt,
            )
            .catch(() => {
              state.pomoNote =
                'جلسهٔ تمرکز پایان یافت (ثبت خودکار روی سرور ناموفق بود).';
              render();
            });
        }
      }
    }
  }, 1000);
}

const appRoot = document.getElementById('app');
if (appRoot) {
  void mountNewTab(appRoot);
}
