export const DEFAULT_APP_ORIGIN = 'https://poshtetgarm.ir';

export interface ExtensionUser {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
}

export interface ExtensionTaskItem {
  id: string;
  title: string;
  date: string | null;
  time: string | null;
  priority: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
  done: boolean;
}

export interface ExtensionHabitItem {
  id: string;
  name: string;
  goal: number;
  unit: string;
  todayValue: number;
  completedToday: boolean;
  streak: number;
}

export interface ExtensionDueCard {
  id: string;
  deckId: string;
  deckName: string;
  front: string;
  back: string;
  examples: string;
}

export interface ExtensionNewTabSummary {
  tehranDate: string;
  user: ExtensionUser;
  planner: {
    overdueTasks: ExtensionTaskItem[];
    todayTasks: ExtensionTaskItem[];
    completedTodayCount: number;
    habits: ExtensionHabitItem[];
  };
  english: {
    dueCount: number;
    reviewedToday: number;
    streakDays: number;
    nextCards: ExtensionDueCard[];
  };
  health: {
    todayCalories: number;
    calorieTarget: number;
    mealsCount: number;
    workoutsThisWeek: number;
    weekWorkoutMinutes: number;
    weekGoalMinutes: number;
    todayWorkoutMinutes: number;
  };
}

export type CardRating = 'again' | 'hard' | 'good' | 'easy';

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
  log?: string;
}

export interface AssistantReply {
  reply: string;
  actions: { tool: string; ok: boolean; kind: string }[];
  log?: string;
  changed: boolean;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class PoshtetgarmApiClient {
  constructor(
    public readonly origin = DEFAULT_APP_ORIGIN,
    private readonly fetchFn?: typeof fetch,
  ) {}

  private doFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const fn = this.fetchFn ?? globalThis.fetch.bind(globalThis);
    return fn(input, init);
  }

  appUrl(path: string): string {
    return `${this.origin}${path.startsWith('/') ? path : `/${path}`}`;
  }

  /** First-party top-level handoff URL that works with `SameSite=Lax` session cookies. */
  connectUrl(state: string): string {
    return `${this.origin}/api/extension/connect?state=${encodeURIComponent(state)}`;
  }

  /**
   * Exchanges a short-lived single-use connect code from `/api/extension/connect`
   * for a scoped extension Bearer token. Never sends cookies.
   */
  async exchangeConnectCode(
    code: string,
    state: string,
  ): Promise<{ user: ExtensionUser; token: string }> {
    const response = await this.doFetch(
      `${this.origin}/api/extension/exchange`,
      {
        method: 'POST',
        credentials: 'omit',
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': 'fa',
        },
        body: JSON.stringify({ code, state }),
      },
    );
    if (!response.ok) {
      throw new ApiError(response.status, 'خطا در تکمیل اتصال امن پشتت‌گرم');
    }
    return (await response.json()) as { user: ExtensionUser; token: string };
  }

  /**
   * Refreshes an existing extension Bearer token via `/api/extension/session`.
   * Returns null when the token is no longer valid.
   */
  async exchangeSession(existingToken?: string): Promise<{
    user: ExtensionUser;
    token: string;
  } | null> {
    const headers: Record<string, string> = { 'Accept-Language': 'fa' };
    if (existingToken) {
      headers['Authorization'] = `Bearer ${existingToken}`;
    }
    const response = await this.doFetch(
      `${this.origin}/api/extension/session`,
      {
        method: 'GET',
        credentials: existingToken ? 'omit' : 'include',
        headers,
      },
    );
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) {
      throw new ApiError(response.status, 'خطا در بررسی نشست پشتت‌گرم');
    }
    return (await response.json()) as { user: ExtensionUser; token: string };
  }

  async fetchNewTabSummary(token: string): Promise<ExtensionNewTabSummary> {
    return this.request<ExtensionNewTabSummary>(
      'GET',
      '/api/extension/newtab',
      token,
    );
  }

  async createTodayTask(
    token: string,
    title: string,
    tehranDate: string,
  ): Promise<ExtensionTaskItem> {
    return this.request<ExtensionTaskItem>(
      'POST',
      '/api/planner/tasks',
      token,
      {
        title,
        date: tehranDate,
      },
    );
  }

  async setTaskDone(
    token: string,
    taskId: string,
    done: boolean,
  ): Promise<ExtensionTaskItem> {
    return this.request<ExtensionTaskItem>(
      'PATCH',
      `/api/planner/tasks/${encodeURIComponent(taskId)}`,
      token,
      { done },
    );
  }

  async setTaskWontDo(
    token: string,
    taskId: string,
    wontDo = true,
  ): Promise<ExtensionTaskItem> {
    return this.request<ExtensionTaskItem>(
      'PATCH',
      `/api/planner/tasks/${encodeURIComponent(taskId)}`,
      token,
      { wontDo },
    );
  }

  async checkinHabit(
    token: string,
    habitId: string,
    tehranDate: string,
    value: number,
  ): Promise<unknown> {
    return this.request(
      'POST',
      `/api/planner/habits/${encodeURIComponent(habitId)}/checkins`,
      token,
      { date: tehranDate, value },
    );
  }

  async logFocusSession(
    token: string,
    startAt: string,
    endAt: string,
    note = 'پومودورو تب جدید',
  ): Promise<unknown> {
    return this.request('POST', '/api/planner/focus', token, {
      kind: 'POMODORO',
      startAt,
      endAt,
      note,
    });
  }

  async reviewCard(
    token: string,
    cardId: string,
    rating: CardRating,
  ): Promise<unknown> {
    return this.request(
      'POST',
      `/api/english/cards/${encodeURIComponent(cardId)}/review`,
      token,
      { rating },
    );
  }

  async fetchSpeech(
    token: string,
    text: string,
    voice: 'primary' | 'secondary' = 'primary',
  ): Promise<Blob> {
    const response = await this.doFetch(`${this.origin}/api/english/speech`, {
      method: 'POST',
      credentials: 'omit',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept-Language': 'fa',
      },
      body: JSON.stringify({ text, voice }),
    });
    if (!response.ok) {
      let message =
        response.status === 429
          ? 'سهمیهٔ روزانهٔ پخش تلفظ امروز تمام شده است.'
          : 'امکان پخش تلفظ وجود ندارد.';
      try {
        const data = (await response.json()) as { message?: string | string[] };
        if (typeof data.message === 'string' && data.message.trim()) {
          message = data.message;
        } else if (Array.isArray(data.message) && data.message[0]) {
          message = data.message[0];
        }
      } catch {
        // keep default Persian message
      }
      throw new ApiError(response.status, message);
    }
    return await response.blob();
  }

  async sendAssistantChat(
    token: string,
    messages: AssistantMessage[],
  ): Promise<AssistantReply> {
    return this.request<AssistantReply>('POST', '/api/assistant/chat', token, {
      language: 'fa',
      context: 'home',
      messages,
    });
  }

  private async request<T>(
    method: string,
    path: string,
    token: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Accept-Language': 'fa',
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await this.doFetch(`${this.origin}${path}`, {
      method,
      credentials: 'omit',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      let message = 'خطا در ارتباط با سرور پشتت‌گرم';
      try {
        const data = (await response.json()) as { message?: string | string[] };
        if (typeof data.message === 'string') message = data.message;
        else if (Array.isArray(data.message) && data.message[0]) {
          message = data.message[0];
        }
      } catch {
        // keep default Persian message
      }
      throw new ApiError(response.status, message);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
}
