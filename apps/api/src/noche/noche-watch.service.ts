import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@all-in-one/api/db';
import type { Prisma } from '@all-in-one/api/db';
import {
  DEFAULT_NOCHE_REFRESH_MINUTES,
  MAX_NOCHE_REFRESH_MINUTES,
  MAX_NOCHE_WATCHES_PER_USER,
  MIN_NOCHE_REFRESH_MINUTES,
  type CreateNocheWatchInput,
  type NocheDivarQuery,
  type NocheDomain,
  type NocheShoppingQuery,
  type NocheTravelQuery,
  type NocheWatchDto,
  type NocheWatchSnapshotItem,
  type NocheWatchStatus,
  type UpdateNocheWatchInput,
} from '@all-in-one/shared/schemas';
import { PushService } from '../push/push.service';
import { TelegramApi } from '../telegram/telegram-api';
import { NocheDivarClient } from './noche-divar.client';
import { NocheShoppingClient } from './noche-shopping.client';
import { NocheTravelClient } from './noche-travel.client';

export const NOCHE_ALERT_SENDER = Symbol('NOCHE_ALERT_SENDER');
export interface NocheAlertSender {
  send(userId: string, text: string, url?: string): Promise<boolean>;
}

const SWEEP_INTERVAL_MS = 60_000;
const ALERT_COOLDOWN_MS = 6 * 3_600_000;
/** The price columns are 32-bit; Divar homes and cars can cost more. */
const MAX_STORED_PRICE = 2_147_483_647;

interface WatchRow {
  id: string;
  userId: string;
  domain: string;
  title: string;
  queryJson: unknown;
  notifyOnChange: boolean;
  targetPriceToman: number | null;
  refreshIntervalHours: number;
  refreshIntervalMinutes: number;
  paused: boolean;
  lowestPriceToman: number | null;
  previousLowestPriceToman: number | null;
  resultCount: number;
  previousResultCount: number | null;
  topItemsJson: unknown;
  lastStatus: string;
  lastError: string | null;
  lastCheckedAt: Date | null;
  lastNotifiedAt: Date | null;
  lastNotifiedPriceToman: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AlertDecision {
  send: boolean;
  reason?: 'price_drop' | 'target_reached' | 'availability_opened';
}

/**
 * Pure opt-in alert rule (owner directive PG-043):
 * - NEVER notifies when `notifyOnChange` is false.
 * - Notifies only when the user explicitly opted in ("خبرم کن") AND a real drop/target/opening occurred.
 */
export function evaluateWatchAlert(
  watch: Pick<
    WatchRow,
    | 'notifyOnChange'
    | 'targetPriceToman'
    | 'lowestPriceToman'
    | 'resultCount'
    | 'lastCheckedAt'
    | 'lastNotifiedAt'
    | 'lastNotifiedPriceToman'
  >,
  nextLowest: number | null,
  nextCount: number,
  now = new Date(),
): AlertDecision {
  if (!watch.notifyOnChange) return { send: false };

  const recentlyNotified =
    watch.lastNotifiedAt !== null &&
    now.getTime() - watch.lastNotifiedAt.getTime() < ALERT_COOLDOWN_MS;

  // Ticket/stock opened after previously being empty
  if (
    watch.lastCheckedAt !== null &&
    watch.resultCount === 0 &&
    nextCount > 0
  ) {
    if (!recentlyNotified) return { send: true, reason: 'availability_opened' };
  }

  if (nextLowest === null) return { send: false };

  // Explicit target price reached
  if (
    watch.targetPriceToman !== null &&
    nextLowest <= watch.targetPriceToman &&
    (watch.lastNotifiedPriceToman === null ||
      nextLowest < watch.lastNotifiedPriceToman)
  ) {
    return { send: true, reason: 'target_reached' };
  }

  // Price dropped compared to previous check
  if (
    watch.lowestPriceToman !== null &&
    nextLowest < watch.lowestPriceToman &&
    (watch.lastNotifiedPriceToman === null ||
      nextLowest < watch.lastNotifiedPriceToman)
  ) {
    return { send: true, reason: 'price_drop' };
  }

  return { send: false };
}

@Injectable()
export class NocheWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NocheWatchService.name);
  private readonly telegram: TelegramApi;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly shopping: NocheShoppingClient,
    private readonly travel: NocheTravelClient,
    private readonly push: PushService,
    private readonly divar: NocheDivarClient,
    config: ConfigService,
    @Optional()
    @Inject(NOCHE_ALERT_SENDER)
    private readonly customSender?: NocheAlertSender,
  ) {
    this.telegram = new TelegramApi(config);
  }

  onModuleInit(): void {
    if (process.env['NODE_ENV'] === 'test') return;
    this.timer = setInterval(() => void this.sweepDue(), SWEEP_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async list(userId: string): Promise<NocheWatchDto[]> {
    const rows = await this.prisma.nocheWatch.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toDto);
  }

  async create(
    userId: string,
    input: CreateNocheWatchInput,
  ): Promise<NocheWatchDto> {
    const count = await this.prisma.nocheWatch.count({ where: { userId } });
    if (count >= MAX_NOCHE_WATCHES_PER_USER) {
      throw new BadRequestException(
        `حداکثر ${MAX_NOCHE_WATCHES_PER_USER} کارت رصد فعال مجاز است. ابتدا یکی از کارت‌های قدیمی را حذف کنید.`,
      );
    }

    const query =
      input.domain === 'shopping'
        ? input.shopping
        : input.domain === 'divar'
          ? input.divar
          : input.travel;
    if (!query) {
      throw new BadRequestException(
        input.domain === 'shopping'
          ? 'پارامترهای جست‌وجوی خرید الزامی است.'
          : input.domain === 'divar'
            ? 'پارامترهای جست‌وجوی دیوار الزامی است.'
            : 'پارامترهای جست‌وجوی بلیط/سفر الزامی است.',
      );
    }

    const title = input.title?.trim() || defaultWatchTitle(input.domain, query);
    const refreshIntervalMinutes = clampRefreshMinutes(
      input.refreshIntervalMinutes ??
        (input.refreshIntervalHours !== undefined
          ? input.refreshIntervalHours * 60
          : DEFAULT_NOCHE_REFRESH_MINUTES),
    );
    const refreshIntervalHours =
      input.refreshIntervalHours ?? syncLegacyHours(refreshIntervalMinutes);

    const created = await this.prisma.nocheWatch.create({
      data: {
        userId,
        domain: input.domain,
        title,
        queryJson: query as unknown as Prisma.InputJsonValue,
        // Strict opt-in: OFF by default unless explicitly set to true
        notifyOnChange: input.notifyOnChange === true,
        targetPriceToman: input.targetPriceToman ?? null,
        refreshIntervalHours,
        refreshIntervalMinutes,
      },
    });

    // Run initial snapshot using shared cache (never triggers an alert on initial pin).
    return this.refreshOne(userId, created.id, {
      force: false,
      triggerAlert: false,
    });
  }

  async update(
    userId: string,
    id: string,
    input: UpdateNocheWatchInput,
  ): Promise<NocheWatchDto> {
    const existing = await this.prisma.nocheWatch.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new NotFoundException('کارت رصد پیدا نشد.');
    }

    const nextMinutes =
      input.refreshIntervalMinutes !== undefined
        ? clampRefreshMinutes(input.refreshIntervalMinutes)
        : input.refreshIntervalHours !== undefined
          ? clampRefreshMinutes(input.refreshIntervalHours * 60)
          : undefined;
    const nextHours =
      input.refreshIntervalHours !== undefined
        ? input.refreshIntervalHours
        : nextMinutes !== undefined
          ? syncLegacyHours(nextMinutes)
          : undefined;

    const updated = await this.prisma.nocheWatch.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.notifyOnChange !== undefined
          ? { notifyOnChange: input.notifyOnChange }
          : {}),
        ...(input.targetPriceToman !== undefined
          ? { targetPriceToman: input.targetPriceToman }
          : {}),
        ...(nextHours !== undefined ? { refreshIntervalHours: nextHours } : {}),
        ...(nextMinutes !== undefined
          ? { refreshIntervalMinutes: nextMinutes }
          : {}),
        ...(input.paused !== undefined ? { paused: input.paused } : {}),
      },
    });
    return toDto(updated);
  }

  async remove(userId: string, id: string): Promise<{ ok: true }> {
    const deleted = await this.prisma.nocheWatch.deleteMany({
      where: { id, userId },
    });
    if (!deleted.count) {
      throw new NotFoundException('کارت رصد پیدا نشد.');
    }
    return { ok: true };
  }

  async refreshOne(
    userId: string,
    id: string,
    options?: { force?: boolean; triggerAlert?: boolean },
  ): Promise<NocheWatchDto> {
    const watch = await this.prisma.nocheWatch.findFirst({
      where: { id, userId },
    });
    if (!watch) {
      throw new NotFoundException('کارت رصد پیدا نشد.');
    }
    return this.refreshRow(watch, options);
  }

  /** Periodic background sweep for due watch cards (respects per-card refreshIntervalMinutes). */
  async sweepDue(now = new Date()): Promise<number> {
    const active = await this.prisma.nocheWatch.findMany({
      where: { paused: false },
      orderBy: { lastCheckedAt: 'asc' },
      take: 30,
    });
    let refreshed = 0;
    for (const watch of active) {
      const intervalMinutes = clampRefreshMinutes(
        watch.refreshIntervalMinutes ?? watch.refreshIntervalHours * 60,
      );
      const intervalMs = intervalMinutes * 60_000;
      const due =
        watch.lastCheckedAt === null ||
        now.getTime() - watch.lastCheckedAt.getTime() >= intervalMs;
      if (!due) continue;
      try {
        await this.refreshRow(watch, {
          force: false,
          maxAgeMs: Math.max(30_000, intervalMs - 30_000),
          triggerAlert: true,
        });
        refreshed++;
      } catch (error) {
        this.logger.warn(
          `Noche watch sweep failed for ${watch.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return refreshed;
  }

  private async refreshRow(
    watch: WatchRow,
    options?: { force?: boolean; maxAgeMs?: number; triggerAlert?: boolean },
  ): Promise<NocheWatchDto> {
    const now = new Date();
    let nextLowest: number | null = null;
    let nextCount = 0;
    let topItems: NocheWatchSnapshotItem[] = [];
    let status: NocheWatchStatus = 'empty';
    let lastError: string | null = null;

    try {
      if (watch.domain === 'shopping') {
        const res = await this.shopping.search(
          watch.queryJson as NocheShoppingQuery,
          { force: options?.force, maxAgeMs: options?.maxAgeMs },
        );
        nextLowest = res.lowestPriceToman;
        nextCount = res.items.length;
        topItems = res.items.slice(0, 5).map((item) => ({
          title: item.title,
          priceToman: item.priceToman,
          source: item.source === 'digikala' ? 'دیجی‌کالا' : 'ترب',
          url: item.url,
          meta:
            item.shopText ??
            (item.rating ? `امتیاز ${item.rating}` : undefined),
        }));
        status =
          res.items.length > 0
            ? 'ok'
            : res.warnings.length > 0
              ? 'error'
              : 'empty';
        lastError = res.warnings[0] ?? null;
      } else if (watch.domain === 'divar') {
        const res = await this.divar.search(
          watch.queryJson as NocheDivarQuery,
          { force: options?.force, maxAgeMs: options?.maxAgeMs },
        );
        nextLowest =
          res.lowestPriceToman !== null &&
          res.lowestPriceToman <= MAX_STORED_PRICE
            ? res.lowestPriceToman
            : null;
        nextCount = res.items.length;
        topItems = res.items.slice(0, 5).map((item) => ({
          title: item.title,
          priceToman: item.priceToman ?? 0,
          source: 'دیوار',
          url: item.url,
          meta:
            [
              item.priceToman === undefined ? item.priceText : '',
              item.placeText,
            ]
              .filter(Boolean)
              .join('، ') || undefined,
        }));
        status =
          res.items.length > 0
            ? 'ok'
            : res.warnings.length > 0
              ? 'error'
              : 'empty';
        lastError = res.warnings[0] ?? null;
      } else {
        const res = await this.travel.search(
          watch.queryJson as NocheTravelQuery,
          { force: options?.force, maxAgeMs: options?.maxAgeMs },
        );
        nextLowest = res.lowestPriceToman;
        nextCount = res.items.length;
        topItems = res.items.slice(0, 5).map((item) => ({
          title: item.title,
          priceToman: item.priceToman,
          source: 'علی‌بابا',
          url: item.url,
          meta: [
            item.departureTime ? `ساعت ${item.departureTime}` : '',
            item.seatsLeft ? `${item.seatsLeft} صندلی` : '',
          ]
            .filter(Boolean)
            .join('، '),
        }));
        status =
          res.items.length > 0
            ? 'ok'
            : res.warnings.length > 0
              ? 'error'
              : 'empty';
        lastError = res.warnings[0] ?? null;
      }
    } catch (error) {
      status = 'error';
      lastError =
        error instanceof Error
          ? error.message.slice(0, 240)
          : 'به‌روزرسانی کارت رصد با خطا مواجه شد.';
    }

    let notifiedAt = watch.lastNotifiedAt;
    let notifiedPrice = watch.lastNotifiedPriceToman;

    if (options?.triggerAlert !== false && status === 'ok') {
      const decision = evaluateWatchAlert(watch, nextLowest, nextCount, now);
      if (decision.send) {
        const text = formatAlertText(
          watch,
          decision.reason ?? 'price_drop',
          nextLowest,
          nextCount,
        );
        const sent = await this.deliverAlert(
          watch.userId,
          text,
          topItems[0]?.url,
        );
        if (sent) {
          notifiedAt = now;
          notifiedPrice = nextLowest ?? notifiedPrice;
        }
      }
    }

    const updated = await this.prisma.nocheWatch.update({
      where: { id: watch.id },
      data: {
        previousLowestPriceToman: watch.lowestPriceToman,
        lowestPriceToman: nextLowest,
        previousResultCount: watch.resultCount,
        resultCount: nextCount,
        topItemsJson: topItems as unknown as Prisma.InputJsonValue,
        lastStatus: status,
        lastError,
        lastCheckedAt: now,
        lastNotifiedAt: notifiedAt,
        lastNotifiedPriceToman: notifiedPrice,
      },
    });
    return toDto(updated);
  }

  private async deliverAlert(
    userId: string,
    text: string,
    url?: string,
  ): Promise<boolean> {
    if (this.customSender) {
      return this.customSender.send(userId, text, url);
    }

    let delivered = false;
    // 1) Try Telegram first if linked
    if (this.telegram.enabled) {
      try {
        const link = await this.prisma.telegramLink.findUnique({
          where: { userId },
          select: { chatId: true },
        });
        if (link) {
          await this.telegram.sendMessage(
            link.chatId,
            text,
            url ? [[{ text: 'مشاهده گزینه', url }]] : undefined,
          );
          delivered = true;
        }
      } catch (error) {
        this.logger.warn(
          `Noche Telegram alert failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    // 2) Fallback to web/native push if Telegram wasn't delivered
    if (!delivered) {
      try {
        const subs = await this.prisma.pushSubscription.findMany({
          where: { userId },
        });
        for (const sub of subs) {
          const ok = await this.push.send(sub, text, '/noche', 'noche-watch');
          if (ok) delivered = true;
        }
      } catch (error) {
        this.logger.warn(
          `Noche push alert failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return delivered;
  }
}

function defaultWatchTitle(
  domain: NocheDomain,
  query: NocheShoppingQuery | NocheTravelQuery | NocheDivarQuery,
): string {
  if (domain === 'divar') {
    const d = query as NocheDivarQuery;
    return `دیوار: ${d.query} در ${d.city}${d.personalOnly ? ' (فقط شخصی)' : ''}`;
  }
  if (domain === 'shopping') {
    const q = query as NocheShoppingQuery;
    return q.maxPriceToman
      ? `${q.query} (تا ${formatToman(q.maxPriceToman)})`
      : q.query;
  }
  const t = query as NocheTravelQuery;
  const modeLabel =
    t.mode === 'flight' ? 'پرواز' : t.mode === 'train' ? 'قطار' : 'اتوبوس';
  return `${modeLabel} ${t.origin} به ${t.destination}`;
}

function formatToman(amount: number): string {
  return `${amount.toLocaleString('fa-IR')} تومان`;
}

function formatAlertText(
  watch: Pick<WatchRow, 'title' | 'lowestPriceToman'>,
  reason: NonNullable<AlertDecision['reason']>,
  nextLowest: number | null,
  nextCount: number,
): string {
  if (reason === 'availability_opened') {
    const pricePart = nextLowest ? ` از ${formatToman(nextLowest)}` : '';
    return `نوچه: برای «${watch.title}» ${nextCount.toLocaleString('fa-IR')} گزینه باز شد${pricePart}.`;
  }
  if (reason === 'target_reached' && nextLowest !== null) {
    return `نوچه: قیمت «${watch.title}» به ${formatToman(nextLowest)} رسید (در محدودهٔ هدف شما).`;
  }
  if (nextLowest !== null && watch.lowestPriceToman !== null) {
    return `نوچه: قیمت «${watch.title}» کاهش یافت و به ${formatToman(nextLowest)} رسید (قبلاً ${formatToman(watch.lowestPriceToman)}).`;
  }
  return `نوچه: وضعیت «${watch.title}» به‌روزرسانی شد.`;
}

function clampRefreshMinutes(minutes: number): number {
  return Math.max(
    MIN_NOCHE_REFRESH_MINUTES,
    Math.min(MAX_NOCHE_REFRESH_MINUTES, Math.round(minutes)),
  );
}

function syncLegacyHours(minutes: number): number {
  return Math.max(1, Math.min(24, Math.round(minutes / 60)));
}

function toDto(row: WatchRow): NocheWatchDto {
  const refreshIntervalMinutes = clampRefreshMinutes(
    row.refreshIntervalMinutes ?? row.refreshIntervalHours * 60,
  );
  return {
    id: row.id,
    domain: row.domain as NocheDomain,
    title: row.title,
    query: row.queryJson as
      NocheShoppingQuery | NocheTravelQuery | NocheDivarQuery,
    notifyOnChange: row.notifyOnChange,
    targetPriceToman: row.targetPriceToman,
    refreshIntervalHours: row.refreshIntervalHours,
    refreshIntervalMinutes,
    paused: row.paused,
    lowestPriceToman: row.lowestPriceToman,
    previousLowestPriceToman: row.previousLowestPriceToman,
    resultCount: row.resultCount,
    topItems: Array.isArray(row.topItemsJson)
      ? (row.topItemsJson as NocheWatchSnapshotItem[])
      : [],
    lastStatus: row.lastStatus as NocheWatchStatus,
    lastError: row.lastError,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    lastNotifiedAt: row.lastNotifiedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
