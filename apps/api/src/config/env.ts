import { z } from 'zod';

export function normalizeHttpProxyUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname ? trimmed : null;
  } catch {
    return null;
  }
}

const httpProxyUrl = (name: string) =>
  z
    .string()
    .trim()
    .refine((value) => value === '' || normalizeHttpProxyUrl(value) !== null, {
      message: `${name} must be an http:// or https:// URL`,
    })
    .optional();

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  API_PORT: z.coerce.number().int().positive().default(3333),
  /** Interface to listen on; 127.0.0.1 behind a reverse proxy. */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  API_HOST: z.string().optional(),
  ZIBAL_MERCHANT: z.string().optional(),
  ZIBAL_SANDBOX: z.enum(['true', 'false']).default('false'),
  ZIBAL_CALLBACK_URL: z.url().optional(),
  BILLING_TELEGRAM_OFFER_ENABLED: z.enum(['true', 'false']).default('false'),
  BILLING_INSTAGRAM_OFFER_ENABLED: z.enum(['true', 'false']).default('false'),
  /** Telegram bot (directive 168): token and username from BotFather, a random webhook secret. */
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_BOT_USERNAME: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().min(24).optional(),
  /** Relay outside Iran (deploy/telegram-relay); defaults to Telegram itself. */
  TELEGRAM_API_URL: z.url().optional(),
  TELEGRAM_RELAY_KEY: z.string().optional(),
  VPN_SERVICE_URL: z
    .url({ protocol: /^https?$/ })
    .refine((value) => {
      const url = new URL(value);
      return (
        !url.username &&
        !url.password &&
        !url.hash &&
        !url.search &&
        (url.protocol === 'https:' ||
          ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
      );
    })
    .optional(),
  VPN_SERVICE_TOKEN: z.union([z.string().min(24), z.literal('')]).optional(),
  /** Channel a user must join to use the bot (directive 170); empty turns it off. */
  TELEGRAM_REQUIRED_CHANNEL: z.string().optional(),
  /** GlitchTip on this server's loopback (directive 184): http://<key>@127.0.0.1:4340/<project id>; empty = log only. */
  GLITCHTIP_DSN: z.string().optional(),
  /** Release id (git sha) stamped on error events. */
  APP_RELEASE: z.string().optional(),
  // First-party acquisition analytics, enabled without an end-user control.
  GROWTH_ANALYTICS_ENABLED: z.enum(['true', 'false']).default('true'),
  DATABASE_URL: z.url(),
  JWT_SECRET: z.string().min(32),

  /** Origins of the web apps (comma-separated); the first is used in email links. */
  APP_ORIGINS: z.string().optional(),
  APP_PUBLIC_URL: z.url().optional(),

  // Managed AI credentials belong only in server configuration.
  AI_KEYS_SECRET: z.string().optional(),
  AI_ALLOW_PRIVATE_URLS: z.enum(['true', 'false']).optional(),
  MANAGED_AI_CHAT_URL: z.string().optional(),
  MANAGED_AI_CHAT_MODEL: z.string().optional(),
  MANAGED_AI_CHAT_KEY: z.string().optional(),
  MANAGED_AI_TTS_PROVIDER: z
    .enum(['', 'openai', 'elevenlabs', 'deepgram'])
    .optional(),
  MANAGED_AI_TTS_URL: z.string().optional(),
  MANAGED_AI_TTS_MODEL: z.string().optional(),
  MANAGED_AI_TTS_SECONDARY_MODEL: z.string().optional(),
  MANAGED_AI_TTS_KEY: z.string().optional(),
  MANAGED_AI_STT_PROVIDER: z
    .enum(['', 'openai', 'elevenlabs', 'deepgram'])
    .optional(),
  MANAGED_AI_STT_URL: z.string().optional(),
  MANAGED_AI_STT_MODEL: z.string().optional(),
  MANAGED_AI_STT_KEY: z.string().optional(),
  TTS_CACHE_TTL_SECONDS: z.coerce.number().int().positive().optional(),
  /** Optional Redis for the speech audio cache. */
  REDIS_URL: z.string().optional(),

  // Email (password reset, verification). Without SMTP_URL, development logs emails.
  SMTP_URL: z.string().optional(),
  SMTP_PROXY_URL: httpProxyUrl('SMTP_PROXY_URL'),
  /** Local HTTP proxy for the Bonbast rate feed. */
  NOCHE_PROXY_URL: httpProxyUrl('NOCHE_PROXY_URL'),
  /** Local HTTP proxy for LearnKit session calls (avoids blocked Cloudflare IPs from Iran). */
  LEARNKIT_PROXY_URL: httpProxyUrl('LEARNKIT_PROXY_URL'),
  MAIL_FROM: z.string().optional(),
  REQUIRE_EMAIL_VERIFICATION: z.enum(['true', 'false']).optional(),

  // ChatGPT connection (MCP)
  MCP_PUBLIC_URL: z.url().optional(),
  MCP_REDIRECT_HOSTS: z.string().optional(),

  /** Planner: let calendar feeds reach private addresses (local testing only). */
  PLANNER_ICS_ALLOW_PRIVATE: z.enum(['true', 'false']).optional(),
  /** Noocheh ("نوچه") rollout gate: defaults to admin_only (Phase 1). */
  NOCHE_ACCESS_MODE: z.enum(['admin_only', 'beta', 'public']).optional(),
  NOCHE_BETA_USER_IDS: z.string().optional(),
  /** LearnKit interactive courses host secret and optional base URL (defaults to https://learnkit.ir). */
  LEARNKIT_SERVER_KEY: z.string().optional(),
  LEARNKIT_BASE_URL: z
    .string()
    .trim()
    .refine(
      (value) => {
        if (!value) return true;
        try {
          const url = new URL(value);
          return (
            !url.username &&
            !url.password &&
            !url.hash &&
            !url.search &&
            (url.protocol === 'https:' ||
              (url.protocol === 'http:' &&
                ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
          );
        } catch {
          return false;
        }
      },
      {
        message:
          'LEARNKIT_BASE_URL must be an https:// URL (or loopback http://)',
      },
    )
    .optional(),
});

export type Env = z.infer<typeof envSchema>;
