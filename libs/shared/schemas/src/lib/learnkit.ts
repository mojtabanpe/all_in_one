import * as z from 'zod/mini';

export const LEARNKIT_ORIGIN = 'https://learnkit.ir';
export const LEARNKIT_SESSION_TTL_SECONDS = 1800;
export const LEARNKIT_PLAN_REQUIRED_CODE = 'LEARNKIT_PLAN_REQUIRED';
export const LEARNKIT_UID_PATTERN = /^[a-z0-9_-]{1,48}$/;

export const learnkitCourseIdSchema = /* @__PURE__ */ z.enum([
  'ml',
  'k8s',
  'backend',
]);
export type LearnkitCourseId = z.infer<typeof learnkitCourseIdSchema>;

export const learnkitViewIdSchema = /* @__PURE__ */ z.enum([
  'ml',
  'k8s',
  'backend',
  'playground',
]);
export type LearnkitViewId = z.infer<typeof learnkitViewIdSchema>;

export const learnkitSessionResponseSchema = /* @__PURE__ */ z.object({
  token: /* @__PURE__ */ z.string().check(/* @__PURE__ */ z.minLength(1)),
  expiresIn: /* @__PURE__ */ z
    .number()
    .check(/* @__PURE__ */ z.int(), /* @__PURE__ */ z.minimum(1)),
});
export type LearnkitSessionResponse = z.infer<
  typeof learnkitSessionResponseSchema
>;

export function isLearnkitViewId(value: unknown): value is LearnkitViewId {
  return (
    value === 'ml' ||
    value === 'k8s' ||
    value === 'backend' ||
    value === 'playground'
  );
}

/**
 * Builds the LearnKit embed URL for the requested course or the Kubernetes Playground.
 * Course views carry the session token in the URL fragment so LearnKit strips it after reading.
 */
export function learnkitViewerUrl(
  target: LearnkitViewId,
  token: string,
  origin = LEARNKIT_ORIGIN,
): string {
  const base = origin.replace(/\/+$/, '');
  if (target === 'playground') {
    return `${base}/playground`;
  }
  const cleanToken = token.trim();
  if (!cleanToken || /[\s#]/.test(cleanToken)) {
    throw new Error('Invalid LearnKit session token');
  }
  return `${base}/view?course=${encodeURIComponent(target)}#${encodeURIComponent(cleanToken)}`;
}
