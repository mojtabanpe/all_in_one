import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Faraz SMS's own API (https://docs.iranpayamak.com/send-pattern-based-sms-13925177e0.md). Faraz keys are refused
 * by IPPanel Edge, which this client used before (2026-11-08).
 */
export const FARAZ_API = 'https://api.iranpayamak.com/ws/v1/sms/pattern';
/**
 * Faraz's plain-text SMS (no pattern), as in the Gam project. New informational SMS features use it instead of a
 * new pattern (directive 210); the pattern flows above (OTP, password, subscription) stay.
 */
export const FARAZ_SIMPLE_API = 'https://api.iranpayamak.com/ws/v1/sms/simple';
/** Faraz send-request status & per-recipient delivery items API. */
export const FARAZ_SEND_REQUEST_API =
  'https://api.iranpayamak.com/ws/v1/send_request';
/**
 * Faraz's public service line (directive 117). The account's own line 20002178584475 is not a service line, so
 * operators never delivered its codes. `FARAZ_SMS_SENDER` can replace it.
 */
export const FARAZ_SENDER = '3000505';

/** Approved pattern codes (directives 88 and 119) and the variables each was submitted with. */
export const SMS_TEMPLATES = {
  AUTH_CODE: { code: '55qc3IG5ba', params: ['code', 'minutes'] },
  /** Sign in / sign up with an SMS code (directive 119). */
  LOGIN_CODE: { code: '8WrT7o0zjD', params: ['code', 'minutes'] },
  PASSWORD_RESET: { code: 'N7zuaY8kHN', params: ['code', 'minutes'] },
  SUBSCRIPTION_ACTIVATED: {
    code: 'K1pz92FHPc',
    params: ['plan', 'expiry_date'],
  },
  SUBSCRIPTION_EXPIRING: {
    code: '5O4Ya9gB3f',
    params: ['plan', 'expiry_date'],
  },
  /**
   * Informational notices for accounts with a phone and no push device (directives 148, 150, 178). Rewritten
   * texts approved in Faraz on 2026-12-07 (PG-034 / PG-035).
   */
  ACCOUNT_READY: { code: 'EkV3od7vUW', params: [] },
  DAILY_SUMMARY: { code: 'eICfcvBClP', params: ['count'] },
  TRIAL_ENDING: { code: 'am2ahldXzr', params: ['days'] },
  FIRST_STEP: { code: 'F2bVOXrsTw', params: [] },
  // PG-091: remains unavailable until Faraz approves the account comeback pattern.
  COMEBACK: { code: '', params: ['days'] },
} as const;

/** A template whose Faraz pattern ID is known; one without an ID is never sent. */
export function smsTemplateReady(template: SmsTemplate): boolean {
  // Widened: a template waiting for its ID is listed with an empty code.
  const code: string = SMS_TEMPLATES[template].code;
  return code !== '';
}
export type SmsTemplate = keyof typeof SMS_TEMPLATES;
type Params<T extends SmsTemplate> = Record<
  (typeof SMS_TEMPLATES)[T]['params'][number],
  string
>;

/** `YYYY/MM/DD` in the Solar Hijri calendar with Latin digits, Tehran day (the `%expiry_date%` format). */
export function smsDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    numberingSystem: 'latn',
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}/${part('month')}/${part('day')}`;
}

/** Persian (۰-۹) and Arabic (٠-٩) digits as Latin ones. */
export function latinDigits(value: string): string {
  return value
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/**
 * The local form Faraz wants for a recipient: Latin digits, no spaces or dashes, `+98`/`0098`/`98` → `0`
 * (`+98 912 123 4567` → `09121234567`, `9121234567` → `09121234567`).
 */
export function smsRecipient(to: string): string {
  const digits = latinDigits(to).replace(/[\s\-().]/g, '');
  const local = digits.replace(/^(\+98|0098)/, '0');
  if (/^98\d{10}$/.test(local)) return `0${local.slice(2)}`;
  if (/^9\d{9}$/.test(local)) return `0${local}`;
  return local;
}

export type SmsDeliveryStatus = 'PENDING' | 'DELIVERED' | 'FAILED' | 'UNKNOWN';
export interface SmsDeliveryResult {
  status: SmsDeliveryStatus;
  deliveredAt: Date | null;
}

/** Extracts the Faraz send_request id from a successful send response (`data: 123` or `data: { id: 123 }`). */
export function extractFarazMessageId(data: unknown): string | null {
  if (typeof data === 'number' && Number.isFinite(data)) return String(data);
  if (typeof data === 'string' && data.trim()) return data.trim();
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    for (const key of ['id', 'send_request_id']) {
      const val = obj[key];
      if (typeof val === 'number' && Number.isFinite(val)) return String(val);
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
  }
  return null;
}

/** Maps a Faraz per-recipient item status (`GET /ws/v1/send_request/{id}/items`) to our normalized status. */
export function mapFarazItemStatus(raw: unknown): SmsDeliveryStatus {
  switch (raw) {
    case 'delivered':
      return 'DELIVERED';
    case 'send-failure':
    case 'delivery-failure':
    case 'system-error':
    case 'blacklist':
      return 'FAILED';
    case 'not-started':
    case 'in-queue':
    case 'sent':
      return 'PENDING';
    case 'delivery-undetermined':
    default:
      return 'UNKNOWN';
  }
}

/** Maps a Faraz top-level send_request status when no recipient item exists yet. */
export function mapFarazRequestStatus(raw: unknown): SmsDeliveryStatus | null {
  switch (raw) {
    case 'cancelled':
    case 'rejected':
    case 'insufficient-balance':
      return 'FAILED';
    case 'init':
    case 'pending-approval':
    case 'in-queue':
    case 'sent':
      return 'PENDING';
    default:
      return null;
  }
}

/**
 * Faraz's error text for the log: field names only for validation errors, digits masked so no number or code leaks.
 * With `fieldsOnly` (plain-text SMS, whose error text could quote the message) free text is dropped too.
 */
function smsFailure(message: unknown, fieldsOnly = false): string {
  const fields =
    message && typeof message === 'object' && !Array.isArray(message);
  const text = fields
    ? Object.keys(message).join(',')
    : fieldsOnly
      ? ''
      : String(message ?? '');
  return text.replace(/\d/g, '#').slice(0, 120);
}

/**
 * Sends pattern and plain-text SMS through Faraz. Off unless `SMS_ENABLED=true` and `FARAZ_SMS_API_KEY` is set (the key lives
 * only in server secrets). Codes, numbers and the key are never logged.
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(private readonly config: ConfigService) {}

  private get key(): string {
    return this.config.get<string>('FARAZ_SMS_API_KEY')?.trim() ?? '';
  }

  get enabled(): boolean {
    return this.config.get<string>('SMS_ENABLED') === 'true' && !!this.key;
  }

  private get sender(): string {
    return (
      this.config.get<string>('FARAZ_SMS_SENDER')?.trim() || FARAZ_SENDER
    ).replace(/^(\+98|0098)/, '');
  }

  /**
   * The line for plain-text SMS: `FARAZ_SMS_SIMPLE_SENDER`, else `FARAZ_SMS_SENDER`, else `FARAZ_SENDER`. A
   * dedicated line is better here: service lines refuse repeated or code-like texts.
   */
  private get simpleSender(): string {
    const line =
      this.config.get<string>('FARAZ_SMS_SIMPLE_SENDER')?.trim() ||
      this.config.get<string>('FARAZ_SMS_SENDER')?.trim() ||
      FARAZ_SENDER;
    return latinDigits(line)
      .replace(/\s/g, '')
      .replace(/^(\+98|0098)/, '');
  }

  /** POSTs to Faraz; returns the provider message id on 2xx with `status: 'success'`. Never logs the key, number or text. */
  private async post(
    url: string,
    payload: Record<string, unknown>,
    label: string,
    fieldsOnly = false,
  ): Promise<string | null> {
    let ok = false;
    let reason = 'unreachable';
    let messageId: string | null = null;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Api-Key': this.key,
        },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await response.json().catch(() => null)) as {
        status?: unknown;
        data?: unknown;
        message?: unknown;
        messages?: unknown;
      } | null;
      ok = response.ok && body?.status === 'success';
      if (ok) messageId = extractFarazMessageId(body?.data);
      reason = `HTTP ${response.status} ${smsFailure(body?.messages ?? body?.message, fieldsOnly)}`;
    } catch {
      // The provider's error text could echo the request; only the kind of failure is kept.
    }
    if (!ok) {
      this.logger.warn(`SMS ${label} failed: ${reason.trim()}`);
      throw new ServiceUnavailableException(
        'پیامک ارسال نشد. کمی بعد دوباره امتحان کن.',
      );
    }
    return messageId;
  }

  /** Throws 503 when SMS is off or Faraz refuses or cannot be reached. Returns the Faraz send_request id when present. */
  async send<T extends SmsTemplate>(
    template: T,
    to: string,
    params: Params<T>,
  ): Promise<string | null> {
    if (!this.enabled || !smsTemplateReady(template))
      throw new ServiceUnavailableException('ارسال پیامک فعلاً فعال نیست.');
    return this.post(
      FARAZ_API,
      {
        code: SMS_TEMPLATES[template].code,
        attributes: params,
        // Faraz wants the local form: +989121234567 -> 09121234567.
        recipient: to.replace(/^\+98/, '0'),
        line_number: this.sender,
        number_format: 'english',
      },
      template,
    );
  }

  /** For notices: a failed SMS must never undo what it reports. */
  notify<T extends SmsTemplate>(
    template: T,
    to: string | null | undefined,
    params: Params<T>,
  ): void {
    if (!to || !this.enabled) return;
    this.send(template, to, params).catch(() => undefined);
  }

  /**
   * Plain-text SMS without a pattern (directive 210), for informational notices. Throws 503 when SMS is off, the
   * text or number is empty, or Faraz refuses or cannot be reached. Returns the Faraz send_request id when present.
   */
  async sendText(to: string, text: string): Promise<string | null> {
    const message = text?.trim() ?? '';
    const recipient = smsRecipient(to ?? '');
    if (!this.enabled || !message || !recipient)
      throw new ServiceUnavailableException('ارسال پیامک فعلاً فعال نیست.');
    return this.post(
      FARAZ_SIMPLE_API,
      {
        text: message,
        line_number: this.simpleSender,
        recipients: [recipient],
        number_format: 'english',
        schedule: null,
      },
      'text',
      true,
    );
  }

  /** Fire-and-forget {@link sendText} for notices: a failed SMS must never undo what it reports. */
  notifyText(to: string | null | undefined, text: string): void {
    if (!to || !this.enabled || !text?.trim()) return;
    this.sendText(to, text).catch(() => undefined);
  }

  /**
   * Reads the delivery status of a single-recipient Faraz send_request. Returns null when SMS is off, the id is
   * invalid, or Faraz cannot be reached (never throws, never logs the key, recipient or text).
   */
  async checkDelivery(
    providerMessageId: string,
  ): Promise<SmsDeliveryResult | null> {
    const id = providerMessageId?.trim() ?? '';
    if (!this.enabled || !id || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
    const headers = { Accept: 'application/json', 'Api-Key': this.key };
    try {
      const itemsRes = await fetch(
        `${FARAZ_SEND_REQUEST_API}/${encodeURIComponent(id)}/items`,
        {
          method: 'GET',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!itemsRes.ok) {
        this.logger.warn(`SMS delivery check failed: HTTP ${itemsRes.status}`);
        return null;
      }
      const itemsBody = (await itemsRes.json().catch(() => null)) as {
        status?: unknown;
        data?: { data?: { status?: unknown; updated_at?: unknown }[] };
      } | null;
      if (itemsBody?.status !== 'success') return null;
      const item = itemsBody.data?.data?.[0];
      if (item) {
        const status = mapFarazItemStatus(item.status);
        const parsed =
          status === 'DELIVERED' && typeof item.updated_at === 'string'
            ? new Date(item.updated_at)
            : null;
        const deliveredAt =
          parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
        return { status, deliveredAt };
      }
      const reqRes = await fetch(
        `${FARAZ_SEND_REQUEST_API}/${encodeURIComponent(id)}`,
        {
          method: 'GET',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!reqRes.ok) return null;
      const reqBody = (await reqRes.json().catch(() => null)) as {
        status?: unknown;
        data?: { sendRequest?: { status?: unknown } };
      } | null;
      if (reqBody?.status !== 'success') return null;
      const mapped = mapFarazRequestStatus(reqBody.data?.sendRequest?.status);
      return mapped ? { status: mapped, deliveredAt: null } : null;
    } catch {
      this.logger.warn('SMS delivery check failed: unreachable');
      return null;
    }
  }
}
