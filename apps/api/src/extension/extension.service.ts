import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AuthService, toUser } from '@all-in-one/api/auth';
import {
  CardsService,
  DecksService,
  StarterDecksService,
} from '@all-in-one/applets/english-learning/api';
import { HealthService } from '@all-in-one/applets/health/api';
import { HabitsService, TasksService } from '@all-in-one/applets/planner/api';
import {
  isoDateIn,
  type PlannerTask,
  type TaskPriority,
} from '@all-in-one/applets/planner/contracts';
import type { User } from '@all-in-one/shared/schemas';

export interface ExtensionTaskItem {
  id: string;
  title: string;
  date: string | null;
  time: string | null;
  priority: TaskPriority;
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
  user: User;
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

const PRIORITY_RANK: Record<TaskPriority, number> = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
  NONE: 3,
};

function toTaskItem(task: PlannerTask): ExtensionTaskItem {
  return {
    id: task.id,
    title: task.title,
    date: task.date,
    time: task.time,
    priority: task.priority,
    done: task.done,
  };
}

function sortTasks(tasks: PlannerTask[]): PlannerTask[] {
  return [...tasks].sort((a, b) => {
    const pa = PRIORITY_RANK[a.priority] ?? 3;
    const pb = PRIORITY_RANK[b.priority] ?? 3;
    if (pa !== pb) return pa - pb;
    return (a.time ?? '99:99').localeCompare(b.time ?? '99:99');
  });
}

const CONNECT_STATE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const CONNECT_CODE_TTL_MS = 2 * 60_000;
const MAX_PENDING_CONNECT_CODES = 5_000;

interface PendingConnectCode {
  userId: string;
  state: string;
  expiresAt: number;
}

export function isValidConnectState(
  state: string | undefined,
): state is string {
  return typeof state === 'string' && CONNECT_STATE_RE.test(state);
}

function hashConnectCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

@Injectable()
export class ExtensionService {
  private readonly pendingCodes = new Map<string, PendingConnectCode>();

  constructor(
    private readonly auth: AuthService,
    private readonly tasks: TasksService,
    private readonly habits: HabitsService,
    private readonly decks: DecksService,
    private readonly cards: CardsService,
    private readonly starters: StarterDecksService,
    private readonly health: HealthService,
  ) {}

  async session(userId: string): Promise<{ user: User; token: string }> {
    const dbUser = await this.auth.findById(userId);
    if (!dbUser) throw new NotFoundException();
    const token = await this.auth.signExtensionToken(dbUser);
    return { user: toUser(dbUser), token };
  }

  /**
   * Mints a short-lived (120s), single-use connect code bound to the user and CSRF `state`
   * nonce for first-party extension handoff (compatible with `SameSite=Lax` session cookies).
   */
  createConnectCode(userId: string, state: string, nowMs = Date.now()): string {
    if (!isValidConnectState(state)) {
      throw new BadRequestException('پارامتر اتصال معتبر نیست.');
    }
    this.pruneExpiredCodes(nowMs);
    if (this.pendingCodes.size >= MAX_PENDING_CONNECT_CODES) {
      const oldest = this.pendingCodes.keys().next().value;
      if (oldest) this.pendingCodes.delete(oldest);
    }
    const code = randomBytes(32).toString('base64url');
    this.pendingCodes.set(hashConnectCode(code), {
      userId,
      state,
      expiresAt: nowMs + CONNECT_CODE_TTL_MS,
    });
    return code;
  }

  /**
   * Consumes a single-use connect code once and issues a scoped extension Bearer token.
   * Always deletes the code on lookup, even if expired or state-mismatched.
   */
  async exchangeConnectCode(
    code: string,
    state: string,
    nowMs = Date.now(),
  ): Promise<{ user: User; token: string }> {
    const trimmedCode = code.trim();
    if (!trimmedCode || !isValidConnectState(state)) {
      throw new UnauthorizedException('کد اتصال نامعتبر یا منقضی شده است.');
    }
    const key = hashConnectCode(trimmedCode);
    const entry = this.pendingCodes.get(key);
    this.pendingCodes.delete(key);
    if (!entry || entry.expiresAt <= nowMs || entry.state !== state) {
      throw new UnauthorizedException('کد اتصال نامعتبر یا منقضی شده است.');
    }
    return this.session(entry.userId);
  }

  private pruneExpiredCodes(nowMs: number): void {
    for (const [key, entry] of this.pendingCodes) {
      if (entry.expiresAt <= nowMs) {
        this.pendingCodes.delete(key);
      }
    }
  }

  async newTabSummary(
    userId: string,
    now = new Date(),
  ): Promise<ExtensionNewTabSummary> {
    const tehranDate = isoDateIn(now);
    const [
      dbUser,
      undoneTasks,
      completedToday,
      habits,
      englishStats,
      dueCards,
      decks,
      nutritionDay,
      fitnessWeek,
      todayWorkouts,
    ] = await Promise.all([
      this.auth.findById(userId),
      this.tasks.filter(userId, { status: 'open' }),
      this.tasks.filter(userId, {
        completedFrom: tehranDate,
        completedTo: tehranDate,
      }),
      this.habits.all(userId, { from: tehranDate, to: tehranDate }, false),
      this.starters.stats(userId),
      this.cards.list(userId, undefined, true),
      this.decks.list(userId),
      this.health.nutritionDay(userId, tehranDate),
      this.health.week(userId, tehranDate),
      this.health.workouts(userId, tehranDate, tehranDate),
    ]);

    if (!dbUser) throw new NotFoundException();

    const overdueTasks = sortTasks(
      undoneTasks.filter((t) => t.date !== null && t.date < tehranDate),
    )
      .slice(0, 10)
      .map(toTaskItem);

    const todayTasks = sortTasks(
      undoneTasks.filter((t) => t.date === tehranDate),
    )
      .slice(0, 20)
      .map(toTaskItem);

    const habitItems: ExtensionHabitItem[] = habits.slice(0, 12).map((h) => {
      const todayCheckin = h.checkins.find((c) => c.date === tehranDate);
      const todayValue = todayCheckin?.value ?? 0;
      const goal = Math.max(1, h.goal || 1);
      return {
        id: h.id,
        name: h.name,
        goal,
        unit: h.unit,
        todayValue,
        completedToday: todayValue >= goal,
        streak: h.streak,
      };
    });

    const deckNames = new Map(decks.map((d) => [d.id, d.name]));
    const nextCards: ExtensionDueCard[] = dueCards
      .filter((c) => !c.suspended)
      .slice(0, 5)
      .map((c) => ({
        id: c.id,
        deckId: c.deckId,
        deckName: deckNames.get(c.deckId) ?? 'English',
        front: c.front,
        back: c.back,
        examples: c.examples,
      }));

    const todayWorkoutMinutes = todayWorkouts.reduce(
      (sum, w) => sum + (w.durationMin || 0),
      0,
    );

    return {
      tehranDate,
      user: toUser(dbUser),
      planner: {
        overdueTasks,
        todayTasks,
        completedTodayCount: completedToday.length,
        habits: habitItems,
      },
      english: {
        dueCount: englishStats.due,
        reviewedToday: englishStats.reviewedToday,
        streakDays: englishStats.streakDays,
        nextCards,
      },
      health: {
        todayCalories: nutritionDay.calories,
        calorieTarget: nutritionDay.calorieTarget,
        mealsCount: nutritionDay.meals.length,
        workoutsThisWeek: fitnessWeek.sessions,
        weekWorkoutMinutes: fitnessWeek.minutes,
        weekGoalMinutes: fitnessWeek.goalMinutes,
        todayWorkoutMinutes,
      },
    };
  }
}
