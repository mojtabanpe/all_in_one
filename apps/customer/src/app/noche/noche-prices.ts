import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, output } from '@angular/core';
import {
  lucideMinus,
  lucideRefreshCw,
  lucideTrendingDown,
  lucideTrendingUp,
} from '@ng-icons/lucide';
import {
  type NochePriceId,
  type NochePriceItem,
  type NochePricesResult,
} from '@all-in-one/shared/schemas';
import {
  AioBadge,
  AioButton,
  AioIcon,
  AioSpinner,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import { API_BASE_URL } from '@all-in-one/web/shared';
import { type NochePreviewTarget, previewableUrl } from './noche-preview';

/** Gold, coin and currency rates with their source and time. Numbers only, no advice. */
@Component({
  selector: 'customer-noche-prices',
  imports: [AioBadge, AioButton, AioIcon, AioSpinner, AioTranslate],
  providers: [
    provideIcons({
      lucideMinus,
      lucideRefreshCw,
      lucideTrendingDown,
      lucideTrendingUp,
    }),
  ],
  template: `
    <div class="min-w-0 space-y-3" data-testid="noche-prices">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span class="font-medium">{{
            'قیمت روز طلا، سکه و ارز' | aioTranslate
          }}</span>
          @if (data(); as d) {
            @if (d.stale) {
              <span aioBadge variant="outline" data-testid="noche-prices-stale">
                {{ 'آخرین قیمت دریافت‌شده' | aioTranslate }}
              </span>
            }
          }
          @if (prices.isLoading()) {
            <aio-spinner size="sm" />
          }
        </div>
        <button
          aioBtn
          type="button"
          variant="outline"
          class="min-h-11 gap-2 border-primary/30 text-primary hover:bg-primary/10"
          [disabled]="prices.isLoading()"
          (click)="prices.reload()"
        >
          <aio-icon name="lucideRefreshCw" size="sm" />
          <span>{{ 'به‌روزرسانی' | aioTranslate }}</span>
        </button>
      </div>

      @if (prices.error() && !data()) {
        <p
          class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
        >
          {{
            'دریافت قیمت‌ها الان ممکن نشد؛ کمی بعد «به‌روزرسانی» را بزن.'
              | aioTranslate
          }}
        </p>
      }

      @if (data(); as d) {
        @for (warning of d.warnings; track warning) {
          <p
            class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
          >
            {{ warning }}
          </p>
        }

        @if (items().length > 0) {
          <div class="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
            @for (item of items(); track item.id) {
              <article
                class="flex min-w-0 flex-col gap-1 rounded-2xl border bg-card p-3 shadow-sm"
                [class]="
                  isHighlighted(item.id)
                    ? 'border-primary/50 ring-1 ring-primary/30'
                    : 'border-border'
                "
                data-testid="noche-price"
              >
                <h3 class="text-xs text-muted-foreground">{{ item.label }}</h3>
                <p class="text-base font-bold break-words">
                  {{ formatValue(item) }}
                </p>
                <p
                  class="flex items-center gap-1 text-xs"
                  [class]="changeClass(item)"
                >
                  <aio-icon [name]="changeIcon(item)" size="xs" />
                  <span dir="ltr">{{ formatChange(item) }}</span>
                </p>
                @if (item.updatedAt) {
                  <p class="text-[11px] text-muted-foreground">
                    {{ 'به‌روز شده:' | aioTranslate }}
                    {{ formatTime(item.updatedAt) }}
                  </p>
                }
              </article>
            }
          </div>
        }

        <p
          class="text-xs text-muted-foreground"
          data-testid="noche-prices-source"
        >
          {{ 'منبع:' | aioTranslate }}
          @if (canPreview(d.sourceUrl)) {
            <button
              type="button"
              class="text-primary underline-offset-4 hover:underline"
              (click)="preview.emit({ title: d.source, url: d.sourceUrl })"
            >
              {{ d.source }}
            </button>
          } @else {
            <a
              class="text-primary underline-offset-4 hover:underline"
              [href]="d.sourceUrl"
              target="_blank"
              rel="noopener noreferrer"
              >{{ d.source }}</a
            >
          }
          · {{ 'زمان دریافت:' | aioTranslate }} {{ formatTime(d.fetchedAt) }}.
          {{
            'قیمت‌ها نرخ بازار آزادند و فقط برای اطلاع نمایش داده می‌شوند.'
              | aioTranslate
          }}
        </p>
      }
    </div>
  `,
})
export class NochePricesPanel {
  private readonly api = inject(API_BASE_URL);

  /** Rates the user asked about; shown first and outlined. */
  readonly highlight = input<readonly NochePriceId[] | null>(null);
  /** Bump to fetch again (for example, a new price question). */
  readonly reloadKey = input(0);
  /** Opens the source site inside the shared Noocheh preview iframe (PG-053). */
  readonly preview = output<NochePreviewTarget>();

  protected canPreview(url: string): boolean {
    return previewableUrl(url) !== null;
  }

  protected readonly prices = httpResource<NochePricesResult>(() => {
    this.reloadKey();
    return `${this.api}/noche/prices`;
  });
  protected readonly data = computed(() =>
    this.prices.hasValue() ? this.prices.value() : null,
  );
  protected readonly items = computed(() => {
    const all = this.data()?.items ?? [];
    const wanted = this.highlight();
    if (!wanted?.length) return all;
    return [
      ...all.filter((i) => wanted.includes(i.id)),
      ...all.filter((i) => !wanted.includes(i.id)),
    ];
  });

  protected isHighlighted(id: NochePriceId): boolean {
    return this.highlight()?.includes(id) ?? false;
  }

  protected formatValue(item: NochePriceItem): string {
    return item.unit === 'usd'
      ? `${item.value.toLocaleString('fa-IR', { maximumFractionDigits: 2 })} دلار`
      : `${item.value.toLocaleString('fa-IR')} تومان`;
  }

  protected formatChange(item: NochePriceItem): string {
    if (item.direction === 'flat' || item.change === 0) return '۰٪';
    const sign = item.change > 0 ? '+' : '−';
    const pct = Math.abs(item.changePercent).toLocaleString('fa-IR', {
      maximumFractionDigits: 2,
    });
    return `${sign}${pct}٪`;
  }

  protected changeIcon(item: NochePriceItem): string {
    return item.direction === 'up'
      ? 'lucideTrendingUp'
      : item.direction === 'down'
        ? 'lucideTrendingDown'
        : 'lucideMinus';
  }

  protected changeClass(item: NochePriceItem): string {
    return item.direction === 'up'
      ? 'text-emerald-600 dark:text-emerald-400'
      : item.direction === 'down'
        ? 'text-red-600 dark:text-red-400'
        : 'text-muted-foreground';
  }

  protected formatTime(iso: string): string {
    try {
      return new Intl.DateTimeFormat('fa-IR', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Tehran',
      }).format(new Date(iso));
    } catch {
      return '';
    }
  }
}
