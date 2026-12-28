import { onboardingGoalSchema } from './onboarding';
import { canAccessNocheRole } from './noche';
// zod/mini keeps browser bundles small: schemas here ship to every Angular app.
import * as z from 'zod/mini';
import {
  GROWTH_CLIENTS,
  growthAttributionSchema,
  growthCampaignSchema,
} from './growth';

// Mirrors the Role enum in apps/api/prisma/schema.prisma.
export const roleSchema = z.enum(['ADMIN', 'CUSTOMER']);
export type Role = z.infer<typeof roleSchema>;

/** Customer-facing app applets that a user can toggle in their profile. */
export const appAppletSchema = z.enum([
  'planner',
  'english',
  'health',
  'expenses',
]);
export type AppApplet = z.infer<typeof appAppletSchema>;

/** Every account may turn on every applet (expenses opened to customers on 2026-11-17, directive 160). */
export const CUSTOMER_APPLETS: readonly AppApplet[] = [
  'planner',
  'english',
  'health',
  'expenses',
];

export const ADMIN_APPLETS: readonly AppApplet[] = CUSTOMER_APPLETS;

/** Experimental applets: off until the user turns them on, and labelled «آزمایشی» in the picker. */
export const EXPERIMENTAL_APPLETS: readonly AppApplet[] = ['expenses'];

/** What a customer starts with; admins start with everything, as before. */
export const DEFAULT_CUSTOMER_APPLETS: readonly AppApplet[] =
  CUSTOMER_APPLETS.filter((item) => !EXPERIMENTAL_APPLETS.includes(item));

/** The applets a user has on: their saved list, or the defaults for their role when nothing is saved. */
export function resolveEnabledApplets(
  enabledApplets: readonly string[] | undefined | null,
  role: Role | undefined | null,
): AppApplet[] {
  if (!enabledApplets)
    return [...(role === 'ADMIN' ? ADMIN_APPLETS : DEFAULT_CUSTOMER_APPLETS)];
  const set = new Set(enabledApplets);
  return CUSTOMER_APPLETS.filter((item) => set.has(item));
}

export const MOBILE_NAV_LIMIT = 3;
const mobileNavSectionSchema = z.enum([
  ...appAppletSchema.options,
  'noche',
  'learnkit',
]);
export type MobileNavSection = z.infer<typeof mobileNavSectionSchema>;

export const mobileNavSectionsSchema = z.array(mobileNavSectionSchema).check(
  z.maxLength(MOBILE_NAV_LIMIT),
  z.refine((sections) => new Set(sections).size === sections.length),
);
export const updateMobileNavSchema = z.object({
  mobileNavSections: mobileNavSectionsSchema,
});

export function availableMobileNavSections(
  enabledApplets: readonly string[] | undefined | null,
  role: Role | undefined | null,
  nocheAvailable = canAccessNocheRole(role),
): MobileNavSection[] {
  const sections: MobileNavSection[] = resolveEnabledApplets(
    enabledApplets,
    role,
  );
  if (nocheAvailable) sections.push('noche');
  sections.push('learnkit');
  return sections;
}

/** Missing preferences get the approved defaults. An explicitly empty list stays empty. */
export function resolveMobileNavSections(
  saved: readonly MobileNavSection[] | undefined,
  available: readonly MobileNavSection[],
): MobileNavSection[] {
  const defaults: readonly MobileNavSection[] = ['planner', 'english', 'noche'];
  return [...new Set(saved ?? defaults)]
    .filter((section) => available.includes(section))
    .slice(0, MOBILE_NAV_LIMIT);
}

/** A user as the api returns it: never includes the password hash. */
export const userSchema = z.object({
  id: z.uuid(),
  /** Null for an account made with a phone number alone (directive 119). */
  email: z.nullable(z.email()),
  /** Confirmed Iranian mobile in E.164, or null. */
  phone: z.nullable(z.string()),
  /** False for a phone-only account that never set a password. */
  hasPassword: z.boolean(),
  name: z.nullable(z.string()),
  role: roleSchema,
  enabledApplets: z.optional(z.array(appAppletSchema)),
  mobileNavSections: z.optional(mobileNavSectionsSchema),
  nocheAvailable: z.optional(z.boolean()),
  createdAt: z.iso.datetime(),
});
export type User = z.infer<typeof userSchema>;

export const loginSchema = z.object({
  email: z.email(),
  password: z.string().check(z.minLength(8)),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const SAMPLE_CARDS_PATH = '/saved-sample-cards';
const sampleCardsRedirect = z.optional(z.literal(SAMPLE_CARDS_PATH));

export const registerSchema = z.object({
  redirect: sampleCardsRedirect,
  acquisition: z.optional(growthAttributionSchema),
  client: z.optional(z.enum(GROWTH_CLIENTS)),
  goal: z.optional(onboardingGoalSchema),
  email: z.email(),
  password: z.string().check(z.minLength(8), z.maxLength(128)),
  name: z.optional(z.string().check(z.trim(), z.minLength(1), z.maxLength(80))),
});
export type RegisterInput = z.infer<typeof registerSchema>;

/** The account's display name; phone-only accounts have none until they set it here. */
export const updateProfileSchema = z.object({
  name: z.string().check(z.trim(), z.minLength(1), z.maxLength(80)),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/** Which app sections (applets) the user wants visible in their workspace (at least 1). */
export const updateEnabledAppletsSchema = z.object({
  enabledApplets: z.array(appAppletSchema).check(z.minLength(1)),
});
export type UpdateEnabledAppletsInput = z.infer<
  typeof updateEnabledAppletsSchema
>;

const password = z.string().check(z.minLength(8), z.maxLength(128));

/** Signed-in password change; other sessions are signed out. */
export const changePasswordSchema = z.object({
  /** Required when the account already has a password. */
  currentPassword: z.optional(z.string().check(z.maxLength(128))),
  newPassword: password,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** "Forgot password" and "resend confirmation": always answered the same way. */
export const emailOnlySchema = z.object({ email: z.email() });
export type EmailOnlyInput = z.infer<typeof emailOnlySchema>;
export const resendVerificationSchema = z.object({
  redirect: sampleCardsRedirect,
  email: z.email(),
  campaign: z.optional(growthCampaignSchema),
});
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;

/** Single-use tokens from emailed links (43-char base64url). */
const linkToken = z.string().check(z.regex(/^[A-Za-z0-9_-]{43}$/));

export const resetPasswordSchema = z.object({ token: linkToken, password });
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const verifyEmailSchema = z.object({ token: linkToken });
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/** Sign-up either starts a session or waits for the emailed confirmation link. */
export type RegisterResult =
  | { status: 'signed-in'; user: User }
  | { status: 'verify-email'; email: string };

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * An Iranian mobile number in E.164 (`+989121234567`), from what people type: `09121234567`, `9121234567`,
 * `+98 912 123 4567`, `00989121234567`, Persian or Arabic digits. Null when it is not an Iranian mobile.
 */
export function iranMobile(input: string): string | null {
  const latin = input.replace(/[۰-۹٠-٩]/g, (d) =>
    String(
      PERSIAN_DIGITS.includes(d)
        ? PERSIAN_DIGITS.indexOf(d)
        : ARABIC_DIGITS.indexOf(d),
    ),
  );
  const digits = latin.replace(/[\s\-().]/g, '');
  const match = /^(?:\+98|0098|98|0)?(9\d{9})$/.exec(digits);
  return match ? `+98${match[1]}` : null;
}

const mobile = z.string().check(
  z.maxLength(24),
  z.refine((value) => iranMobile(value) !== null, 'شمارهٔ موبایل درست نیست.'),
);
const smsCode = z.string().check(z.regex(/^\d{6}$/));

/** Start confirming a mobile number for the signed-in account (a 6-digit code by SMS). */
export const phoneStartSchema = z.object({ phone: mobile });
export type PhoneStartInput = z.infer<typeof phoneStartSchema>;
export const phoneConfirmSchema = z.object({ code: smsCode });
export type PhoneConfirmInput = z.infer<typeof phoneConfirmSchema>;

/** «Forgot password» by SMS: always answered the same way, whether the number belongs to an account or not. */
export const phoneResetRequestSchema = z.object({ phone: mobile });
export type PhoneResetRequestInput = z.infer<typeof phoneResetRequestSchema>;
export const phoneResetSchema = z.object({
  phone: mobile,
  code: smsCode,
  password,
});
export type PhoneResetInput = z.infer<typeof phoneResetSchema>;

/** Sign in or sign up with an SMS code (directive 119): one request, one 6-digit code, the same answer for any number. */
export const smsLoginRequestSchema = z.object({ phone: mobile });
export type SmsLoginRequestInput = z.infer<typeof smsLoginRequestSchema>;
export const smsLoginSchema = z.object({
  acquisition: z.optional(growthAttributionSchema),
  client: z.optional(z.enum(GROWTH_CLIENTS)),
  goal: z.optional(onboardingGoalSchema),
  phone: mobile,
  code: smsCode,
});
export type SmsLoginInput = z.infer<typeof smsLoginSchema>;
/** `created`: the code made a new account (a phone alone is enough). */
export interface SmsLoginResult {
  user: User;
  created: boolean;
}

/** The account's number; `enabled` is false while SMS sending is switched off on the server. */
export interface PhoneState {
  enabled: boolean;
  phone: string | null;
  /** A code was sent to this number and waits for confirmation. */
  pending: string | null;
  /** Set by a confirmation that earned the second-contact week (directive 121). */
  rewardedWeek?: boolean;
}
