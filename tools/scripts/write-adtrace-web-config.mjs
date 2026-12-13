import { readFile, writeFile } from 'node:fs/promises';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;
const VALID_ENVIRONMENTS = new Set(['production', 'sandbox']);
const TARGET_HTML_FILES = [
  'apps/public/src/index.html',
  'apps/customer/src/index.html',
];

const root = new URL('../../', import.meta.url);
const rawToken = (process.env.ADTRACE_APP_TOKEN ?? '').trim();
const rawEnv = (process.env.ADTRACE_ENVIRONMENT ?? '').trim().toLowerCase();
// Event tokens are not secret (Ads creates them in the panel; PG-069).
const EVENT_TOKENS = {
  'adtrace-event-signup': (process.env.ADTRACE_EVENT_SIGNUP ?? '').trim(),
  'adtrace-event-checkout': (process.env.ADTRACE_EVENT_CHECKOUT ?? '').trim(),
  'adtrace-event-purchase': (process.env.ADTRACE_EVENT_PURCHASE ?? '').trim(),
};

if (!rawToken) {
  console.log(
    'ADTRACE_APP_TOKEN is empty; AdTrace Web/PWA SDK stays disabled.',
  );
  process.exit(0);
}

if (!TOKEN_PATTERN.test(rawToken)) {
  throw new Error('ADTRACE_APP_TOKEN contains invalid characters.');
}

if (rawEnv && !VALID_ENVIRONMENTS.has(rawEnv)) {
  throw new Error(
    'ADTRACE_ENVIRONMENT must be "production", "sandbox", or empty.',
  );
}

for (const [name, value] of Object.entries(EVENT_TOKENS)) {
  if (value && !TOKEN_PATTERN.test(value)) {
    throw new Error(`${name} contains invalid characters.`);
  }
}

function replaceMeta(html, name, value) {
  const pattern = new RegExp(
    `(<meta\\s+name="${name}"\\s+content=")[^"]*("\\s*/?>)`,
  );
  if (!pattern.test(html)) {
    throw new Error(`Missing <meta name="${name}"> placeholder.`);
  }
  return html.replace(pattern, `$1${value}$2`);
}

for (const relPath of TARGET_HTML_FILES) {
  const fileUrl = new URL(relPath, root);
  const original = await readFile(fileUrl, 'utf8');
  let updated = replaceMeta(original, 'adtrace-app-token', rawToken);
  if (rawEnv) {
    updated = replaceMeta(updated, 'adtrace-environment', rawEnv);
  }
  for (const [name, value] of Object.entries(EVENT_TOKENS)) {
    if (value) updated = replaceMeta(updated, name, value);
  }
  await writeFile(fileUrl, updated, 'utf8');
}

const stampedEvents = Object.entries(EVENT_TOKENS)
  .filter(([, value]) => value)
  .map(([name]) => name)
  .join(', ');
console.log(
  `Stamped AdTrace Web/PWA config (environment=${rawEnv || 'auto'}${
    stampedEvents ? `, events=${stampedEvents}` : ''
  }) into ${TARGET_HTML_FILES.length} HTML files.`,
);
