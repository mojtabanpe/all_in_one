ALTER TABLE "telegram_links" ADD COLUMN "lastSummaryNoticeDay" VARCHAR(10);
ALTER TABLE "comeback_activity" ADD COLUMN "lastNoticeDay" VARCHAR(10);

-- Seed established accounts from the same saved actions used by the in-app prompts.
-- Foreground visits take over as soon as the updated app reports one.
WITH actions AS (
    SELECT "userId", (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date AS day, true AS owns_data
    FROM "planner_tasks" WHERE "seriesId" IS NULL
    UNION ALL
    -- A task stores its creator, not who completed it. Only the author's own Inbox
    -- is private by design, since other lists can be shared and membership can be removed.
    SELECT t."userId", ((t."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date, false
    FROM "planner_tasks" t
    JOIN "planner_lists" l ON l.id = t."listId" AND l."ownerId" = t."userId"
    WHERE t."completedAt" IS NOT NULL AND l."isInbox"
    UNION ALL
    SELECT "userId", (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date, true FROM "english_cards"
    UNION ALL
    SELECT "userId", (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date, true FROM "meal_logs"
    UNION ALL
    SELECT "userId", (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date, true FROM "workout_logs"
    UNION ALL
    SELECT "userId", COALESCE((("firstReviewAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date, date), false
    FROM "english_review_days"
    UNION ALL
    SELECT "userId", (("lastReviewAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date, false
    FROM "english_review_days" WHERE "lastReviewAt" IS NOT NULL
    UNION ALL
    SELECT h."userId", c.date, false FROM "planner_habit_checkins" c JOIN "planner_habits" h ON h.id = c."habitId"
    UNION ALL
    SELECT "userId", day, false FROM "ai_usage_days"
), established AS (
    SELECT "userId", MAX(day) AS last_day
    FROM actions
    WHERE day <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tehran')::date
    GROUP BY "userId"
    HAVING BOOL_OR(owns_data) OR COUNT(DISTINCT day) >= 2
)
INSERT INTO "comeback_activity" ("userId", "lastDay", "established", "language")
SELECT e."userId", TO_CHAR(e.last_day, 'YYYY-MM-DD'), true,
    CASE WHEN COALESCE(device.language, bot.language) = 'en' THEN 'en' ELSE 'fa' END
FROM established e
LEFT JOIN "telegram_links" bot ON bot."userId" = e."userId"
LEFT JOIN LATERAL (
    SELECT language FROM "push_subscriptions" p WHERE p."userId" = e."userId"
    ORDER BY "createdAt" DESC, id LIMIT 1
) device ON true
ON CONFLICT ("userId") DO NOTHING;
