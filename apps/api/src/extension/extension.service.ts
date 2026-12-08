import { Injectable, NotFoundException } from '@nestjs/common';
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

@Injectable()
export class ExtensionService {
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
