import { Prisma } from '@all-in-one/api/db';

/** Tehran days on which the account saved or reviewed something, or used the AI. */
export function accountActionDays(userId: string) {
  return Prisma.sql`
    SELECT (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date AS d FROM planner_tasks WHERE "userId" = ${userId}::uuid
    UNION SELECT (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date FROM english_cards WHERE "userId" = ${userId}::uuid
    UNION SELECT date::date FROM english_review_days WHERE "userId" = ${userId}::uuid
    UNION SELECT (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date FROM meal_logs WHERE "userId" = ${userId}::uuid
    UNION SELECT (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date FROM workout_logs WHERE "userId" = ${userId}::uuid
    UNION SELECT c.date::date FROM planner_habit_checkins c JOIN planner_habits h ON h.id = c."habitId" WHERE h."userId" = ${userId}::uuid
    UNION SELECT day::date FROM ai_usage_days WHERE "userId" = ${userId}::uuid
  `;
}
