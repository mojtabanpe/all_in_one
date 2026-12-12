import { OnboardingService } from '../app/onboarding.service';
import { observeFirstActions } from './onboarding-tools';
import * as z from 'zod';
import { ExerciseVideoUploadService } from './exercise-video-upload.service';
import {
  progressNotificationSchema,
  reviewReminderSchema,
} from '@all-in-one/shared/schemas';
import { PushService } from '../push/push.service';
import { Injectable } from '@nestjs/common';
import {
  CardsService,
  DecksService,
  EnglishAiService,
  PracticeScoresService,
  TextsService,
} from '@all-in-one/applets/english-learning/api';
import {
  BodyService,
  HealthAiService,
  HealthService,
  TrainingService,
} from '@all-in-one/applets/health/api';
import {
  CalendarsService,
  CountdownsService,
  FocusService,
  HabitsService,
  ListsService,
  TagsService,
  TasksService,
  TickTickReconciliationService,
} from '@all-in-one/applets/planner/api';
import { ExpensesService } from '@all-in-one/applets/expenses/api';
import { NocheAccessService } from '../noche/noche-access';
import { NocheDivarClient } from '../noche/noche-divar.client';
import { NochePricesClient } from '../noche/noche-prices.client';
import { NocheShoppingClient } from '../noche/noche-shopping.client';
import { NocheStaysClient } from '../noche/noche-stays.client';
import { NocheTravelClient } from '../noche/noche-travel.client';
import { NocheWatchService } from '../noche/noche-watch.service';
import { NocheWeatherClient } from '../noche/noche-weather.client';
import { englishTools } from './english-tools';
import { expensesTools } from './expenses-tools';
import { healthBodyTools } from './health-body-tools';
import { healthCoachTools } from './health-coach-tools';
import { healthTools } from './health-tools';
import { nocheTools } from './noche-tools';
import { plannerTools } from './planner-tools';
import type { ToolSink } from './tool-kit';

/**
 * Every applet's tools, defined once for both the ChatGPT connection (MCP)
 * and the in-app assistant. A new applet capability gets a tool here.
 */
@Injectable()
export class ToolsService {
  constructor(
    private readonly push: PushService,
    private readonly decks: DecksService,
    private readonly cards: CardsService,
    private readonly texts: TextsService,
    private readonly practiceScores: PracticeScoresService,
    private readonly englishAi: EnglishAiService,
    private readonly lists: ListsService,
    private readonly tasks: TasksService,
    private readonly reconciliation: TickTickReconciliationService,
    private readonly tags: TagsService,
    private readonly habits: HabitsService,
    private readonly focus: FocusService,
    private readonly calendars: CalendarsService,
    private readonly countdowns: CountdownsService,
    private readonly health: HealthService,
    private readonly training: TrainingService,
    private readonly healthAi: HealthAiService,
    private readonly body: BodyService,
    private readonly videoUpload: ExerciseVideoUploadService,
    private readonly onboarding: OnboardingService,
    private readonly expenses: ExpensesService,
    private readonly nocheAccess: NocheAccessService,
    private readonly nocheShopping: NocheShoppingClient,
    private readonly nocheTravel: NocheTravelClient,
    private readonly nocheStays: NocheStaysClient,
    private readonly nocheWeather: NocheWeatherClient,
    private readonly nocheWatches: NocheWatchService,
    private readonly nocheDivar: NocheDivarClient,
    private readonly nochePrices: NochePricesClient,
  ) {}

  register(sink: ToolSink): void {
    sink = observeFirstActions(sink, this.onboarding);
    sink.tool(
      'push_status',
      {
        description:
          'Check whether the server supports PWA push notifications. Enabling device permission must be done by the user in account settings.',
        scope: 'planner:read',
        kind: 'read',
        input: {},
      },
      async () => ({ enabled: this.push.status().enabled }),
    );
    sink.tool(
      'push_test',
      {
        description:
          'Send a fixed test notification to this user’s subscribed devices. Only use when the user requests a test notification.',
        scope: 'planner:write',
        kind: 'create',
        input: {},
      },
      async () => this.push.testDevices(sink.user),
    );

    sink.tool(
      'get_review_reminder',
      {
        description:
          'Read the user’s daily language review reminder setting. Time is HH:mm in Asia/Tehran.',
        scope: 'cards:read',
        kind: 'read',
        input: {},
      },
      async () => this.push.reviewSettings(sink.user),
    );
    sink.tool(
      'set_review_reminder',
      {
        description:
          'Set or disable the user’s daily language reminder. Sends only if non-suspended cards are due. Time is HH:mm in Asia/Tehran. Device notification permission is managed by the user.',
        scope: 'cards:write',
        kind: 'update',
        input: {
          enabled: z.boolean(),
          time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        },
      },
      async (args) =>
        this.push.updateReviewSettings(
          sink.user,
          reviewReminderSchema.parse(args),
        ),
    );

    sink.tool(
      'get_progress_notifications',
      {
        description:
          'Read the user’s opt-in notification settings: first-week and weekly progress, and the morning digest of today’s open tasks (dailyTasks, at dailyTasksTime HH:mm in Asia/Tehran), and informational account SMS (sms).',
        scope: 'planner:read',
        kind: 'read',
        input: {},
      },
      async () => this.push.progressSettings(sink.user),
    );
    sink.tool(
      'set_progress_notifications',
      {
        description:
          'Update first-week and weekly progress notifications and the morning digest of today’s open tasks. Enable an option only at the user’s explicit request. Preserve the other options unless they asked to change them. Progress sends at 18:00 Tehran time; the digest at dailyTasksTime (HH:mm, Asia/Tehran) and only on days with open tasks. Subscribed devices only. `sms` turns the informational account SMS (sent only to accounts with a confirmed phone and no notification device) on or off.',
        scope: 'planner:write',
        kind: 'update',
        input: {
          firstWeek: z.boolean(),
          weekly: z.boolean(),
          dailyTasks: z.boolean().optional(),
          sms: z.boolean().optional(),
          dailyTasksTime: z
            .string()
            .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
            .optional(),
        },
      },
      async (args) =>
        this.push.updateProgressSettings(
          sink.user,
          progressNotificationSchema.parse(args),
        ),
    );
    for (const [area, scope, metrics] of [
      ['planner', 'planner:read', ['tasks']],
      ['english', 'cards:read', ['reviews']],
      ['health', 'health:read', ['workouts', 'meals']],
    ] as const) {
      sink.tool(
        `get_${area}_weekly_progress`,
        {
          description: `Read ${area} progress counts for the last complete Saturday–Friday week in Tehran.`,
          scope,
          kind: 'read',
          input: {},
        },
        async () => {
          const progress = await this.push.weeklyProgress(sink.user);
          return {
            from: progress.from,
            to: progress.to,
            ...Object.fromEntries(
              metrics.map((metric) => [metric, progress[metric]]),
            ),
          };
        },
      );
    }

    englishTools(sink, {
      decks: this.decks,
      cards: this.cards,
      texts: this.texts,
      practiceScores: this.practiceScores,
      ai: this.englishAi,
    });
    plannerTools(sink, {
      lists: this.lists,
      tasks: this.tasks,
      reconciliation: this.reconciliation,
      tags: this.tags,
      habits: this.habits,
      focus: this.focus,
      calendars: this.calendars,
      countdowns: this.countdowns,
    });
    healthCoachTools(sink, { health: this.health, training: this.training });
    sink.tool(
      'upload_exercise_video',
      {
        description:
          'Upload an approved MP4 exercise demonstration (max 8 MiB, base64). Replaces the catalog video URL for the given exercise slug. Requires persistent server storage configuration.',
        scope: 'exercise:video:write',
        kind: 'update',
        assistant: false,
        input: {
          slug: z.string().min(1).max(64),
          mp4_base64: z.string().min(16),
        },
      },
      (args) => this.videoUpload.upload(sink.user, args.slug, args.mp4_base64),
    );
    sink.tool(
      'get_exercise_video',
      {
        description: 'Get the current video URL for an exercise.',
        scope: 'health:read',
        kind: 'read',
        input: { slug: z.string().min(1).max(64) },
      },
      async (args) => {
        const exercise = await this.training.exercise(args.slug);
        return { slug: exercise.slug, videoUrl: exercise.videoUrl };
      },
    );
    healthTools(sink, { health: this.health, ai: this.healthAi });
    healthBodyTools(sink, { body: this.body });
    expensesTools(sink, { expenses: this.expenses });
    if (
      this.nocheAccess.canAccessUser(
        sink.role ? { id: sink.user, role: sink.role } : null,
      )
    ) {
      nocheTools(sink, {
        access: this.nocheAccess,
        shopping: this.nocheShopping,
        travel: this.nocheTravel,
        stays: this.nocheStays,
        weather: this.nocheWeather,
        watches: this.nocheWatches,
        divar: this.nocheDivar,
        prices: this.nochePrices,
      });
    }
  }
}
