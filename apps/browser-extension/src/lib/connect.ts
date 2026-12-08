import { PoshtetgarmApiClient } from './api';
import {
  type PendingConnectState,
  readStorage,
  removeStorage,
  writeStorage,
} from './storage';

export const CONNECT_MESSAGE_TYPE = 'POSHTETGARM_CONNECT_CODE';
export const CONNECT_STATE_TTL_MS = 10 * 60_000;

export interface ConnectCodeMessage {
  type: typeof CONNECT_MESSAGE_TYPE;
  code: string;
  state: string;
}

export interface ConnectCodeResult {
  ok: boolean;
  error?: string;
}

export function isConnectCodeMessage(
  value: unknown,
): value is ConnectCodeMessage {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate['type'] === CONNECT_MESSAGE_TYPE &&
    typeof candidate['code'] === 'string' &&
    typeof candidate['state'] === 'string' &&
    candidate['code'].length >= 16 &&
    candidate['state'].length >= 16
  );
}

/** Generates a 32-character URL-safe random state nonce for extension connect handoff. */
export function generateConnectState(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export interface ConnectHandlerDeps {
  api: Pick<PoshtetgarmApiClient, 'exchangeConnectCode'>;
  readPending: () => Promise<PendingConnectState | null | undefined>;
  clearPending: () => Promise<void>;
  saveToken: (token: string) => Promise<void>;
  nowMs?: () => number;
}

export async function handleConnectCodeMessage(
  message: ConnectCodeMessage,
  deps: ConnectHandlerDeps = {
    api: new PoshtetgarmApiClient(),
    readPending: () => readStorage('pendingConnect'),
    clearPending: () => removeStorage(['pendingConnect']),
    saveToken: (token) => writeStorage('token', token),
  },
): Promise<ConnectCodeResult> {
  const now = (deps.nowMs ?? Date.now)();
  const pending = await deps.readPending();
  await deps.clearPending();

  if (
    !pending ||
    pending.state !== message.state ||
    now - pending.createdAt > CONNECT_STATE_TTL_MS
  ) {
    return {
      ok: false,
      error:
        'درخواست اتصال منقضی شده یا معتبر نیست. لطفاً از تب جدید دوباره تلاش کنید.',
    };
  }

  try {
    const exchanged = await deps.api.exchangeConnectCode(
      message.code,
      message.state,
    );
    await deps.saveToken(exchanged.token);
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'تکمیل اتصال به پشتت‌گرم ناموفق بود. لطفاً دوباره تلاش کنید.',
    };
  }
}
