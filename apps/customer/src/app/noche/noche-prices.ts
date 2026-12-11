import { HttpClient, httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  lucideBanknote,
  lucideCheck,
  lucideChevronDown,
  lucideClock,
  lucideCoins,
  lucideExternalLink,
  lucideGem,
  lucideGlobe,
  lucideMinus,
  lucidePlus,
  lucideRefreshCw,
  lucideRotateCcw,
  lucideTrash2,
  lucideTrendingDown,
  lucideTrendingUp,
  lucideX,
} from '@ng-icons/lucide';
import {
  defaultNochePricePrefs,
  MAX_NOCHE_CUSTOM_PRICE_SOURCES,
  NOCHE_PRICE_IDS,
  NOCHE_PRICE_SOURCE_CATALOG,
  type NocheBuiltinPriceSourceId,
  type NocheCustomPriceSource,
  type NochePriceCardPref,
  type NochePriceId,
  type NochePriceItem,
  type NochePricePrefsDto,
  type NochePriceSourceInfo,
  type NochePricesResult,
} from '@all-in-one/shared/schemas';
import {
  AioBadge,
  AioButton,
  AioDialog,
  AioDialogActions,
  AioDialogBody,
  AioIcon,
  AioInput,
  AioLabel,
  AioNativeSelect,
  AioNativeSelectOption,
  AioPopoverDirectives,
  AioSpinner,
  aioToast,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import { API_BASE_URL, apiErrorMessage } from '@all-in-one/web/shared';
import { type NochePreviewTarget, previewableUrl } from './noche-preview';

type AssetCategory = 'currency' | 'coin' | 'gold';

interface AssetMeta {
  id: NochePriceId;
  label: string;
  category: AssetCategory;
  categoryLabel: string;
  icon: string;
  accentBar: string;
  iconBg: string;
}

const ASSET_CATALOG: readonly AssetMeta[] = [
  {
    id: 'usd',
    label: 'دلار آزاد',
    category: 'currency',
    categoryLabel: 'ارز آزاد',
    icon: 'lucideBanknote',
    accentBar: 'from-emerald-500/80 to-teal-400/70',
    iconBg:
      'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300',
  },
  {
    id: 'eur',
    label: 'یورو',
    category: 'currency',
    categoryLabel: 'ارز آزاد',
    icon: 'lucideBanknote',
    accentBar: 'from-sky-500/80 to-cyan-400/70',
    iconBg: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
  },
  {
    id: 'coin_emami',
    label: 'سکه امامی',
    category: 'coin',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    accentBar: 'from-amber-500/85 to-yellow-400/75',
    iconBg:
      'bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'coin_bahar',
    label: 'سکه بهار آزادی',
    category: 'coin',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    accentBar: 'from-amber-500/80 to-orange-400/70',
    iconBg:
      'bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'coin_half',
    label: 'نیم سکه',
    category: 'coin',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    accentBar: 'from-amber-400/80 to-yellow-300/70',
    iconBg:
      'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'coin_quarter',
    label: 'ربع سکه',
    category: 'coin',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    accentBar: 'from-amber-400/75 to-orange-300/65',
    iconBg:
      'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'coin_gram',
    label: 'سکه گرمی',
    category: 'coin',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    accentBar: 'from-amber-400/70 to-yellow-300/60',
    iconBg:
      'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'gold_18k',
    label: 'طلای ۱۸ عیار (هر گرم)',
    category: 'gold',
    categoryLabel: 'طلا',
    icon: 'lucideGem',
    accentBar: 'from-yellow-500/85 to-amber-400/75',
    iconBg:
      'bg-yellow-500/15 text-yellow-700 dark:bg-yellow-400/15 dark:text-yellow-300',
  },
  {
    id: 'gold_24k',
    label: 'طلای ۲۴ عیار (هر گرم)',
    category: 'gold',
    categoryLabel: 'طلا',
    icon: 'lucideGem',
    accentBar: 'from-yellow-500/85 to-amber-500/75',
    iconBg:
      'bg-yellow-500/15 text-yellow-700 dark:bg-yellow-400/15 dark:text-yellow-300',
  },
  {
    id: 'gold_mesghal',
    label: 'مثقال طلا',
    category: 'gold',
    categoryLabel: 'طلا',
    icon: 'lucideGem',
    accentBar: 'from-yellow-500/80 to-orange-400/70',
    iconBg:
      'bg-yellow-500/15 text-yellow-700 dark:bg-yellow-400/15 dark:text-yellow-300',
  },
  {
    id: 'gold_ounce',
    label: 'انس جهانی طلا',
    category: 'gold',
    categoryLabel: 'بازار جهانی',
    icon: 'lucideGem',
    accentBar: 'from-primary/80 to-amber-400/70',
    iconBg: 'bg-primary/12 text-primary',
  },
];

const ASSET_BY_ID = new Map(ASSET_CATALOG.map((asset) => [asset.id, asset]));

const SECONDARY_BTN =
  'min-h-11 gap-1.5 border-primary/30 text-primary hover:bg-primary/10';

function defaultSourcesList(): NochePriceSourceInfo[] {
  return NOCHE_PRICE_SOURCE_CATALOG.map((meta) => ({
    ...meta,
    builtin: true,
    adapter: meta.id,
    enabled: meta.id === 'tgju',
  }));
}

/** Gold, coin and currency market cards with per-account customisation & sources (PG-047 & PG-057). */
@Component({
  selector: 'customer-noche-prices',
  imports: [
    AioBadge,
    AioButton,
    AioDialog,
    AioDialogActions,
    AioDialogBody,
    AioIcon,
    AioInput,
    AioLabel,
    AioNativeSelect,
    AioNativeSelectOption,
    AioPopoverDirectives,
    AioSpinner,
    AioTranslate,
  ],
  providers: [
    provideIcons({
      lucideBanknote,
      lucideCheck,
      lucideChevronDown,
      lucideClock,
      lucideCoins,
      lucideExternalLink,
      lucideGem,
      lucideGlobe,
      lucideMinus,
      lucidePlus,
      lucideRefreshCw,
      lucideRotateCcw,
      lucideTrash2,
      lucideTrendingDown,
      lucideTrendingUp,
      lucideX,
    }),
  ],
  template: `
    <div class="min-w-0 space-y-4" data-testid="noche-prices">
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <h2 class="text-base font-bold tracking-tight">
            {{ 'قیمت روز طلا، سکه و ارز' | aioTranslate }}
          </h2>
          @if (data(); as d) {
            @if (d.stale) {
              <span aioBadge variant="outline" data-testid="noche-prices-stale">
                {{ 'آخرین قیمت دریافت‌شده' | aioTranslate }}
              </span>
            }
          }
          @if (prices.isLoading() || saving()) {
            <aio-spinner size="sm" />
          }
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            aioBtn
            type="button"
            variant="outline"
            [class]="secondaryBtn + ' text-xs'"
            data-testid="noche-prices-add-card"
            [disabled]="saving() || missingAssets().length === 0"
            (click)="openAddCardDialog()"
          >
            <aio-icon name="lucidePlus" size="sm" />
            <span>{{ 'افزودن کارت' | aioTranslate }}</span>
            @if (missingAssets().length > 0) {
              <span
                class="inline-flex min-w-5 items-center justify-center rounded-full bg-primary/12 px-1.5 text-[11px] font-semibold"
              >
                {{ missingAssets().length.toLocaleString('fa-IR') }}
              </span>
            }
          </button>

          <button
            aioBtn
            type="button"
            variant="outline"
            [class]="secondaryBtn + ' text-xs'"
            data-testid="noche-prices-sources-btn"
            [disabled]="saving()"
            (click)="sourcesDialogOpen.set(true)"
          >
            <aio-icon name="lucideGlobe" size="sm" />
            <span>{{ 'منابع' | aioTranslate }}</span>
            <span
              class="inline-flex min-w-5 items-center justify-center rounded-full bg-primary/12 px-1.5 text-[11px] font-semibold"
            >
              {{ activeSources().length.toLocaleString('fa-IR') }}
            </span>
          </button>

          @if (isCustomized()) {
            <button
              aioBtn
              type="button"
              variant="outline"
              class="min-h-11 gap-1.5 text-xs"
              data-testid="noche-prices-reset"
              [disabled]="saving()"
              (click)="resetToDefault()"
            >
              <aio-icon name="lucideRotateCcw" size="sm" />
              <span>{{ 'پیش‌فرض' | aioTranslate }}</span>
            </button>
          }

          <button
            aioBtn
            type="button"
            variant="outline"
            [class]="secondaryBtn + ' text-xs'"
            data-testid="noche-prices-refresh"
            [disabled]="prices.isLoading() || saving()"
            (click)="forceRefresh()"
          >
            <aio-icon name="lucideRefreshCw" size="sm" />
            <span>{{ 'به‌روزرسانی' | aioTranslate }}</span>
          </button>
        </div>
      </div>

      @if (prices.error() && !data()) {
        <p
          class="rounded-xl bg-muted/60 px-3.5 py-2.5 text-xs text-muted-foreground"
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
            class="rounded-xl border border-amber-500/25 bg-amber-500/8 px-3.5 py-2 text-xs text-foreground/85"
          >
            {{ warning }}
          </p>
        }

        @if (items().length === 0) {
          <div
            class="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-muted/25 p-8 text-center"
            data-testid="noche-prices-empty"
          >
            <span
              class="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"
            >
              <aio-icon name="lucideCoins" size="lg" />
            </span>
            <p class="text-sm font-semibold">
              {{ 'کارت قیمتی انتخاب نشده است' | aioTranslate }}
            </p>
            <p class="max-w-sm text-xs text-muted-foreground">
              {{
                'می‌توانید دارایی‌های دلخواهتان را اضافه کنید یا فهرست پیش‌فرض را برگردانید.'
                  | aioTranslate
              }}
            </p>
            <div class="flex flex-wrap justify-center gap-2">
              <button
                aioBtn
                type="button"
                class="min-h-11 gap-1.5 text-xs"
                (click)="openAddCardDialog()"
              >
                <aio-icon name="lucidePlus" size="sm" />
                <span>{{ 'افزودن کارت' | aioTranslate }}</span>
              </button>
              <button
                aioBtn
                type="button"
                variant="outline"
                [class]="secondaryBtn + ' text-xs'"
                (click)="resetToDefault()"
              >
                <aio-icon name="lucideRotateCcw" size="sm" />
                <span>{{ 'بازگشت به پیش‌فرض' | aioTranslate }}</span>
              </button>
            </div>
          </div>
        } @else {
          <div
            class="grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
          >
            @for (item of items(); track item.id) {
              @let meta = assetMeta(item.id);
              @let activeSourceId = item.sourceId || cardSourceId(item.id);
              @let activeSourceLabel =
                item.sourceLabel || sourceShortLabel(activeSourceId);
              <article
                class="group relative flex min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-2xl border bg-card/95 p-4 shadow-sm transition-all duration-150 hover:border-primary/35 hover:shadow-md"
                [class]="
                  isHighlighted(item.id)
                    ? 'border-primary/50 ring-2 ring-primary/25'
                    : 'border-border/80'
                "
                data-testid="noche-price"
                [attr.data-price-id]="item.id"
                [attr.data-source-id]="activeSourceId"
              >
                <!-- Subtle top accent bar distinguishing currencies, coins and gold -->
                <div
                  class="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-l"
                  [class]="meta.accentBar"
                ></div>

                <!-- Card header: icon medallion + title/category + remove button -->
                <div
                  class="flex min-w-0 items-start justify-between gap-2 pt-0.5"
                >
                  <div class="flex min-w-0 items-center gap-2.5">
                    <span
                      class="flex size-10 shrink-0 items-center justify-center rounded-xl"
                      [class]="meta.iconBg"
                      aria-hidden="true"
                    >
                      <aio-icon [name]="meta.icon" size="sm" />
                    </span>
                    <div class="min-w-0">
                      <h3
                        class="truncate text-sm font-semibold leading-tight text-foreground"
                        [title]="item.label"
                      >
                        {{ item.label }}
                      </h3>
                      <p class="mt-0.5 text-[11px] text-muted-foreground">
                        {{ meta.categoryLabel | aioTranslate }}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="relative inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors after:absolute after:-inset-1 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    data-testid="noche-price-remove"
                    [attr.aria-label]="'حذف کارت ' + item.label"
                    [title]="'حذف کارت' | aioTranslate"
                    [disabled]="saving()"
                    (click)="removeCard(item.id)"
                  >
                    <aio-icon name="lucideX" size="sm" />
                  </button>
                </div>

                <!-- Price figure + trend pill -->
                @if (item.unavailable) {
                  <div
                    class="rounded-xl border border-dashed border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground"
                    data-testid="noche-price-unavailable"
                  >
                    {{
                      item.note ||
                        ('نرخ از این منبع در دسترس نیست.' | aioTranslate)
                    }}
                  </div>
                } @else {
                  <div class="flex flex-wrap items-end justify-between gap-2">
                    <p
                      class="text-xl font-extrabold tracking-tight text-foreground tabular-nums"
                    >
                      <span>{{ formatNumber(item) }}</span
                      >{{ ' '
                      }}<span
                        class="text-xs font-medium text-muted-foreground"
                        >{{ formatUnit(item) }}</span
                      >
                    </p>
                    <span
                      class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums"
                      [class]="changePillClass(item)"
                    >
                      <aio-icon [name]="changeIcon(item)" size="xs" />
                      <span dir="ltr">{{ formatChange(item) }}</span>
                    </span>
                  </div>
                }

                <!-- Card footer: per-card source switcher + timestamp -->
                <div
                  class="flex flex-wrap items-center justify-between gap-2 border-t border-border/55 pt-2.5 text-[11px]"
                >
                  <aio-popover align="start">
                    <button
                      aioPopoverTrigger
                      type="button"
                      class="inline-flex min-h-9 max-w-[11rem] items-center gap-1.5 rounded-full border border-border/80 bg-muted/45 px-2.5 text-[11px] font-medium text-foreground/90 transition-colors hover:border-primary/40 hover:bg-primary/8 hover:text-primary"
                      data-testid="noche-price-source-btn"
                      [attr.aria-label]="'تغییر منبع ' + item.label"
                      [disabled]="saving()"
                    >
                      <aio-icon
                        name="lucideGlobe"
                        size="xs"
                        class="shrink-0 text-primary"
                      />
                      <span class="truncate">{{ activeSourceLabel }}</span>
                      <aio-icon
                        name="lucideChevronDown"
                        size="xs"
                        class="shrink-0 opacity-70"
                      />
                    </button>
                    <ng-template aioPopoverPortal>
                      <aio-popover-content
                        class="applet-noche w-56 max-w-[calc(100vw-2rem)] gap-0.5 rounded-2xl p-2 text-start"
                        [attr.aria-label]="'انتخاب منبع کارت' | aioTranslate"
                      >
                        <p
                          class="px-2 py-1 text-[11px] font-medium text-muted-foreground"
                        >
                          {{ 'منبع این کارت' | aioTranslate }}
                        </p>
                        @for (src of activeSources(); track src.id) {
                          <button
                            type="button"
                            class="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2.5 text-xs transition-colors hover:bg-muted/70"
                            [class]="
                              src.id === activeSourceId
                                ? 'bg-primary/10 font-semibold text-primary'
                                : 'text-foreground'
                            "
                            data-testid="noche-price-source-option"
                            [attr.data-source-option]="src.id"
                            (click)="changeCardSource(item.id, src.id)"
                          >
                            <span class="min-w-0 truncate">{{
                              src.shortLabel
                            }}</span>
                            @if (src.id === activeSourceId) {
                              <aio-icon
                                name="lucideCheck"
                                size="xs"
                                class="shrink-0 text-primary"
                              />
                            } @else if (!src.supportedIds.includes(item.id)) {
                              <span
                                class="shrink-0 text-[10px] text-muted-foreground"
                              >
                                {{ 'ناموجود' | aioTranslate }}
                              </span>
                            }
                          </button>
                        }
                        <div class="my-1 border-t border-border/60"></div>
                        <button
                          type="button"
                          class="flex min-h-10 w-full items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                          data-testid="noche-price-open-sources"
                          (click)="sourcesDialogOpen.set(true)"
                        >
                          <aio-icon name="lucidePlus" size="xs" />
                          <span>{{
                            'افزودن منبع (چند، بن‌بست…)' | aioTranslate
                          }}</span>
                        </button>
                      </aio-popover-content>
                    </ng-template>
                  </aio-popover>

                  <div class="flex items-center gap-2 text-muted-foreground">
                    @if (item.sourceUrl) {
                      @if (canPreview(item.sourceUrl)) {
                        <button
                          type="button"
                          class="inline-flex min-h-9 items-center gap-1 text-primary underline-offset-4 hover:underline"
                          [attr.aria-label]="
                            'مشاهدهٔ سایت ' + activeSourceLabel
                          "
                          (click)="
                            preview.emit({
                              title: activeSourceLabel,
                              url: item.sourceUrl,
                            })
                          "
                        >
                          <aio-icon name="lucideExternalLink" size="xs" />
                        </button>
                      } @else {
                        <a
                          class="inline-flex min-h-9 items-center gap-1 text-primary underline-offset-4 hover:underline"
                          [href]="item.sourceUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          [attr.aria-label]="
                            'باز کردن سایت ' + activeSourceLabel
                          "
                        >
                          <aio-icon name="lucideExternalLink" size="xs" />
                        </a>
                      }
                    }
                    @if (item.updatedAt) {
                      <span class="inline-flex items-center gap-1 tabular-nums">
                        <aio-icon name="lucideClock" size="xs" />
                        {{ formatTime(item.updatedAt) }}
                      </span>
                    }
                  </div>
                </div>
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
          ، {{ 'زمان دریافت:' | aioTranslate }} {{ formatTime(d.fetchedAt) }}.
          {{
            'قیمت‌ها نرخ بازار آزادند و فقط برای اطلاع نمایش داده می‌شوند.'
              | aioTranslate
          }}
        </p>
      }

      <!-- Add Card Dialog (bottom sheet on phones, modal on larger screens) -->
      <aio-dialog
        [(open)]="addCardDialogOpen"
        [title]="'افزودن کارت قیمت' | aioTranslate"
        [description]="
          'دارایی دلخواه و منبع آن را انتخاب کنید تا به صفحهٔ شما اضافه شود.'
            | aioTranslate
        "
        contentClass="applet-noche"
      >
        <ng-template aioDialogBody>
          <div class="space-y-4 py-2">
            <div class="space-y-1.5">
              <label aioLabel for="noche-add-card-source">{{
                'منبع برای کارت‌های جدید' | aioTranslate
              }}</label>
              <aio-native-select
                inputId="noche-add-card-source"
                [value]="addCardSourceId()"
                (valueChange)="addCardSourceId.set($any($event))"
              >
                @for (src of activeSources(); track src.id) {
                  <option aioNativeSelectOption [value]="src.id">
                    {{ src.label }}
                  </option>
                }
              </aio-native-select>
            </div>

            @if (missingAssets().length === 0) {
              <p class="py-4 text-center text-sm text-muted-foreground">
                {{ 'همهٔ کارت‌ها هم‌اکنون در صفحهٔ شما هستند.' | aioTranslate }}
              </p>
            } @else {
              <div class="space-y-2">
                @for (asset of missingAssets(); track asset.id) {
                  <div
                    class="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3"
                  >
                    <div class="flex min-w-0 items-center gap-2.5">
                      <span
                        class="flex size-9 shrink-0 items-center justify-center rounded-xl"
                        [class]="asset.iconBg"
                      >
                        <aio-icon [name]="asset.icon" size="sm" />
                      </span>
                      <div class="min-w-0">
                        <p class="truncate text-sm font-medium">
                          {{ asset.label }}
                        </p>
                        <p class="text-[11px] text-muted-foreground">
                          {{ asset.categoryLabel | aioTranslate }}
                        </p>
                      </div>
                    </div>
                    <button
                      aioBtn
                      type="button"
                      size="sm"
                      class="min-h-11 shrink-0 gap-1 text-xs"
                      data-testid="noche-add-card-item"
                      [attr.data-add-id]="asset.id"
                      [disabled]="saving()"
                      (click)="addCard(asset.id)"
                    >
                      <aio-icon name="lucidePlus" size="xs" />
                      <span>{{ 'افزودن' | aioTranslate }}</span>
                    </button>
                  </div>
                }
              </div>
            }
          </div>
        </ng-template>
        <ng-template aioDialogActions>
          <button
            aioBtn
            type="button"
            variant="outline"
            class="min-h-11"
            (click)="addCardDialogOpen.set(false)"
          >
            {{ 'بستن' | aioTranslate }}
          </button>
        </ng-template>
      </aio-dialog>

      <!-- Manage Sources Dialog (TGJU, Bonbast, AlanChand/Chand, PriceToDay + custom HTTPS URL) -->
      <aio-dialog
        [(open)]="sourcesDialogOpen"
        [title]="'مدیریت منابع قیمت' | aioTranslate"
        [description]="
          'بن‌بست، چند (الان چند؟) یا وب‌سایت دلخواه خود را به فهرست منابع اضافه کنید و منبع کارت‌ها را تغییر دهید.'
            | aioTranslate
        "
        contentClass="applet-noche"
      >
        <ng-template aioDialogBody>
          <div class="space-y-5 py-2">
            <div class="space-y-2.5">
              <h3 class="text-xs font-semibold text-muted-foreground">
                {{ 'منابع شناخته‌شده (با نرخ زنده)' | aioTranslate }}
              </h3>
              @for (src of builtinSources(); track src.id) {
                <div
                  class="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border p-3 transition-colors"
                  [class]="
                    src.enabled
                      ? 'border-primary/40 bg-primary/5'
                      : 'border-border bg-card'
                  "
                  data-testid="noche-source-row"
                  [attr.data-source-id]="src.id"
                >
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <p class="text-sm font-semibold">{{ src.label }}</p>
                      <span aioBadge variant="outline" class="text-[10px]">
                        {{ src.host }}
                      </span>
                    </div>
                    <p class="mt-0.5 text-[11px] text-muted-foreground">
                      {{ src.supportedIds.length.toLocaleString('fa-IR') }}
                      {{ 'دارایی پشتیبانی‌شده' | aioTranslate }}
                    </p>
                  </div>
                  <div class="flex items-center gap-1.5">
                    @if (src.enabled) {
                      <button
                        aioBtn
                        type="button"
                        variant="outline"
                        [class]="secondaryBtn + ' text-xs'"
                        data-testid="noche-source-apply-all"
                        [disabled]="saving()"
                        (click)="applySourceToAllCards(src.id)"
                      >
                        {{ 'اعمال برای همه' | aioTranslate }}
                      </button>
                      <button
                        aioBtn
                        type="button"
                        variant="outline"
                        class="min-h-11 text-xs"
                        data-testid="noche-source-toggle"
                        [disabled]="saving() || activeSources().length <= 1"
                        (click)="toggleBuiltinSource(src.id, false)"
                      >
                        {{ 'حذف' | aioTranslate }}
                      </button>
                    } @else {
                      <button
                        aioBtn
                        type="button"
                        class="min-h-11 gap-1 text-xs"
                        data-testid="noche-source-toggle"
                        [disabled]="saving()"
                        (click)="toggleBuiltinSource(src.id, true)"
                      >
                        <aio-icon name="lucidePlus" size="xs" />
                        <span>{{ 'افزودن به منابع' | aioTranslate }}</span>
                      </button>
                    }
                  </div>
                </div>
              }
            </div>

            @if (customSources().length > 0) {
              <div class="space-y-2.5">
                <h3 class="text-xs font-semibold text-muted-foreground">
                  {{ 'منابع سفارشی شما' | aioTranslate }}
                </h3>
                @for (src of customSources(); track src.id) {
                  <div
                    class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card p-3"
                    data-testid="noche-custom-source-row"
                  >
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-sm font-semibold">
                        {{ src.label }}
                      </p>
                      <p
                        class="truncate text-[11px] text-muted-foreground"
                        dir="ltr"
                      >
                        {{ src.url }}
                      </p>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <button
                        aioBtn
                        type="button"
                        variant="outline"
                        [class]="secondaryBtn + ' text-xs'"
                        [disabled]="saving()"
                        (click)="applySourceToAllCards(src.id)"
                      >
                        {{ 'اعمال برای همه' | aioTranslate }}
                      </button>
                      <button
                        aioBtn
                        type="button"
                        variant="outline"
                        size="icon"
                        class="border-destructive/40 text-destructive hover:bg-destructive/10"
                        [attr.aria-label]="'حذف منبع ' + src.label"
                        data-testid="noche-custom-source-delete"
                        [disabled]="saving() || activeSources().length <= 1"
                        (click)="removeCustomSource(src.id)"
                      >
                        <aio-icon name="lucideTrash2" size="sm" />
                      </button>
                    </div>
                  </div>
                }
              </div>
            }

            <form
              class="space-y-3 rounded-2xl border border-border bg-muted/30 p-3.5"
              (submit)="addCustomSource($event)"
            >
              <h3 class="text-xs font-semibold">
                {{ 'افزودن وب‌سایت / منبع سفارشی' | aioTranslate }}
              </h3>
              <div class="grid gap-2.5 sm:grid-cols-2">
                <div class="space-y-1">
                  <label aioLabel for="noche-custom-source-label">{{
                    'نام منبع' | aioTranslate
                  }}</label>
                  <input
                    aioInput
                    id="noche-custom-source-label"
                    type="text"
                    maxlength="40"
                    class="min-h-11 w-full"
                    placeholder="مثلاً: بن‌بست یا طلایار"
                    [value]="customLabel()"
                    (input)="customLabel.set($any($event.target).value)"
                  />
                </div>
                <div class="space-y-1">
                  <label aioLabel for="noche-custom-source-url">{{
                    'نشانی وب‌سایت (HTTPS)' | aioTranslate
                  }}</label>
                  <input
                    aioInput
                    id="noche-custom-source-url"
                    type="url"
                    dir="ltr"
                    maxlength="300"
                    class="min-h-11 w-full text-left"
                    placeholder="https://www.bonbast.com/"
                    [value]="customUrl()"
                    (input)="customUrl.set($any($event.target).value)"
                  />
                </div>
              </div>
              <button
                aioBtn
                type="submit"
                variant="outline"
                [class]="secondaryBtn + ' w-full sm:w-auto text-xs'"
                data-testid="noche-custom-source-submit"
                [disabled]="
                  saving() ||
                  !customLabel().trim() ||
                  !customUrl().trim() ||
                  customSources().length >= maxCustomSources
                "
              >
                <aio-icon name="lucidePlus" size="xs" />
                <span>{{ 'افزودن وب‌سایت' | aioTranslate }}</span>
              </button>
            </form>
          </div>
        </ng-template>
        <ng-template aioDialogActions>
          <button
            aioBtn
            type="button"
            variant="outline"
            class="min-h-11"
            (click)="sourcesDialogOpen.set(false)"
          >
            {{ 'بستن' | aioTranslate }}
          </button>
        </ng-template>
      </aio-dialog>
    </div>
  `,
})
export class NochePricesPanel {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);

  /** Rates the user asked about; shown first and outlined. */
  readonly highlight = input<readonly NochePriceId[] | null>(null);
  /** Bump to fetch again (for example, a new price question). */
  readonly reloadKey = input(0);
  /** Opens the source site inside the shared Noocheh preview iframe (PG-053). */
  readonly preview = output<NochePreviewTarget>();

  protected readonly secondaryBtn = SECONDARY_BTN;
  protected readonly maxCustomSources = MAX_NOCHE_CUSTOM_PRICE_SOURCES;

  private readonly forceTick = signal(0);
  protected readonly saving = signal(false);

  protected readonly addCardDialogOpen = signal(false);
  protected readonly addCardSourceId = signal<string>('tgju');
  protected readonly sourcesDialogOpen = signal(false);
  protected readonly customLabel = signal('');
  protected readonly customUrl = signal('');

  protected readonly prices = httpResource<NochePricesResult>(() => {
    this.reloadKey();
    const force = this.forceTick();
    return force > 0
      ? `${this.api}/noche/prices?force=1`
      : `${this.api}/noche/prices`;
  });

  protected readonly data = linkedSignal<NochePricesResult | null>(() => {
    this.reloadKey();
    this.forceTick();
    return this.prices.hasValue() ? this.prices.value() : null;
  });

  protected readonly prefs = computed<NochePricePrefsDto>(() => {
    const d = this.data();
    if (d?.prefs) return d.prefs;
    const items = d?.items ?? [];
    if (items.length > 0) {
      return {
        enabledSources: ['tgju'],
        customSources: [],
        cards: items.map((item) => ({
          id: item.id,
          sourceId: item.sourceId ?? 'tgju',
        })),
      };
    }
    return defaultNochePricePrefs();
  });

  protected readonly allSources = computed<NochePriceSourceInfo[]>(
    () => this.data()?.sources ?? defaultSourcesList(),
  );

  protected readonly builtinSources = computed(() =>
    this.allSources().filter((src) => src.builtin),
  );

  protected readonly customSources = computed(() =>
    this.allSources().filter((src) => !src.builtin),
  );

  protected readonly activeSources = computed(() =>
    this.allSources().filter((src) => src.enabled),
  );

  protected readonly isCustomized = computed(
    () => this.data()?.customized ?? false,
  );

  protected readonly missingAssets = computed(() => {
    const present = new Set(this.prefs().cards.map((card) => card.id));
    return ASSET_CATALOG.filter((asset) => !present.has(asset.id));
  });

  protected readonly items = computed(() => {
    const all = this.data()?.items ?? [];
    const wanted = this.highlight();
    if (!wanted?.length) return all;
    return [
      ...all.filter((i) => wanted.includes(i.id)),
      ...all.filter((i) => !wanted.includes(i.id)),
    ];
  });

  protected canPreview(url: string): boolean {
    return previewableUrl(url) !== null;
  }

  protected assetMeta(id: NochePriceId): AssetMeta {
    return ASSET_BY_ID.get(id) ?? ASSET_CATALOG[0];
  }

  protected cardSourceId(id: NochePriceId): string {
    return (
      this.prefs().cards.find((card) => card.id === id)?.sourceId ?? 'tgju'
    );
  }

  protected sourceShortLabel(sourceId: string): string {
    return (
      this.allSources().find((src) => src.id === sourceId)?.shortLabel ?? 'TGJU'
    );
  }

  protected isHighlighted(id: NochePriceId): boolean {
    return this.highlight()?.includes(id) ?? false;
  }

  protected forceRefresh(): void {
    if (this.forceTick() === 0) {
      this.forceTick.set(1);
    } else {
      this.prices.reload();
    }
  }

  protected openAddCardDialog(): void {
    const active = this.activeSources();
    if (active.length && !active.some((s) => s.id === this.addCardSourceId())) {
      this.addCardSourceId.set(active[0].id);
    }
    this.addCardDialogOpen.set(true);
  }

  protected async removeCard(id: NochePriceId): Promise<void> {
    const current = this.prefs();
    const nextCards = current.cards.filter((card) => card.id !== id);
    await this.savePrefs(
      { ...current, cards: nextCards },
      'کارت از صفحه حذف شد.',
    );
  }

  protected async addCard(id: NochePriceId): Promise<void> {
    const current = this.prefs();
    if (current.cards.some((card) => card.id === id)) return;
    const sourceId =
      this.addCardSourceId() || this.activeSources()[0]?.id || 'tgju';
    const nextCards: NochePriceCardPref[] = [
      ...current.cards,
      { id, sourceId },
    ];
    // Preserve canonical order while keeping user additions tidy.
    const order = new Map<NochePriceId, number>(
      NOCHE_PRICE_IDS.map((key, index) => [key, index]),
    );
    nextCards.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
    await this.savePrefs({ ...current, cards: nextCards }, 'کارت اضافه شد.');
  }

  protected async changeCardSource(
    id: NochePriceId,
    sourceId: string,
  ): Promise<void> {
    const current = this.prefs();
    const nextCards = current.cards.map((card) =>
      card.id === id ? { ...card, sourceId } : card,
    );
    await this.savePrefs(
      { ...current, cards: nextCards },
      `منبع کارت به «${this.sourceShortLabel(sourceId)}» تغییر کرد.`,
    );
  }

  protected async applySourceToAllCards(sourceId: string): Promise<void> {
    const current = this.prefs();
    const nextCards = current.cards.map((card) => ({ ...card, sourceId }));
    await this.savePrefs(
      { ...current, cards: nextCards },
      `منبع همهٔ کارت‌ها به «${this.sourceShortLabel(sourceId)}» تغییر کرد.`,
    );
  }

  protected async toggleBuiltinSource(
    sourceId: string,
    enabled: boolean,
  ): Promise<void> {
    const current = this.prefs();
    const id = sourceId as NocheBuiltinPriceSourceId;
    const enabledSources = enabled
      ? [...new Set([...current.enabledSources, id])]
      : current.enabledSources.filter((src) => src !== id);
    if (enabledSources.length === 0 && current.customSources.length === 0) {
      aioToast.error('دست‌کم یک منبع باید فعال بماند.');
      return;
    }
    const fallback =
      enabledSources[0] ?? current.customSources[0]?.id ?? 'tgju';
    const cards = enabled
      ? current.cards
      : current.cards.map((card) =>
          card.sourceId === id ? { ...card, sourceId: fallback } : card,
        );
    await this.savePrefs(
      { ...current, enabledSources, cards },
      enabled
        ? `منبع «${this.sourceShortLabel(id)}» اضافه شد.`
        : `منبع «${this.sourceShortLabel(id)}» حذف شد.`,
    );
  }

  protected async addCustomSource(event: Event): Promise<void> {
    event.preventDefault();
    const label = this.customLabel().trim();
    const rawUrl = this.customUrl().trim();
    if (!label || !rawUrl) return;
    const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const current = this.prefs();
    const slug =
      'custom-' +
      Date.now().toString(36) +
      '-' +
      Math.random().toString(36).slice(2, 6);
    const nextCustom: NocheCustomPriceSource[] = [
      ...current.customSources,
      { id: slug, label, url },
    ];
    const ok = await this.savePrefs(
      { ...current, customSources: nextCustom },
      `منبع «${label}» اضافه شد.`,
    );
    if (ok) {
      this.customLabel.set('');
      this.customUrl.set('');
    }
  }

  protected async removeCustomSource(sourceId: string): Promise<void> {
    const current = this.prefs();
    const customSources = current.customSources.filter(
      (src) => src.id !== sourceId,
    );
    if (current.enabledSources.length === 0 && customSources.length === 0) {
      aioToast.error('دست‌کم یک منبع باید فعال بماند.');
      return;
    }
    const fallback =
      current.enabledSources[0] ?? customSources[0]?.id ?? 'tgju';
    const cards = current.cards.map((card) =>
      card.sourceId === sourceId ? { ...card, sourceId: fallback } : card,
    );
    await this.savePrefs(
      { ...current, customSources, cards },
      'منبع سفارشی حذف شد.',
    );
  }

  protected async resetToDefault(): Promise<void> {
    this.saving.set(true);
    try {
      const updated = await firstValueFrom(
        this.http.delete<NochePricesResult>(`${this.api}/noche/prices/prefs`),
      );
      this.data.set(updated);
      aioToast.success('کارت‌ها و منابع به حالت پیش‌فرض برگشتند.');
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'بازگشت به پیش‌فرض انجام نشد.'));
    } finally {
      this.saving.set(false);
    }
  }

  private async savePrefs(
    next: NochePricePrefsDto,
    successMessage: string,
  ): Promise<boolean> {
    this.saving.set(true);
    try {
      const updated = await firstValueFrom(
        this.http.put<NochePricesResult>(
          `${this.api}/noche/prices/prefs`,
          next,
        ),
      );
      this.data.set(updated);
      aioToast.success(successMessage);
      return true;
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'ذخیرهٔ تنظیمات انجام نشد.'));
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  protected formatNumber(item: NochePriceItem): string {
    return item.unit === 'usd'
      ? item.value.toLocaleString('fa-IR', { maximumFractionDigits: 2 })
      : item.value.toLocaleString('fa-IR');
  }

  protected formatUnit(item: NochePriceItem): string {
    return item.unit === 'usd' ? 'دلار' : 'تومان';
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

  protected changePillClass(item: NochePriceItem): string {
    return item.direction === 'up'
      ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
      : item.direction === 'down'
        ? 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300'
        : 'bg-muted/70 text-muted-foreground';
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
