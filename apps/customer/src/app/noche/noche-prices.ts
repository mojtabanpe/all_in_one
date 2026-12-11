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
  AioCard,
  AioDialog,
  AioDialogActions,
  AioDialogBody,
  AioIcon,
  AioInput,
  AioLabel,
  AioNativeSelect,
  AioNativeSelectOption,
  AioPopoverDirectives,
  AioSkeleton,
  AioSpinner,
  aioToast,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import { API_BASE_URL, apiErrorMessage } from '@all-in-one/web/shared';
import { type NochePreviewTarget, previewableUrl } from './noche-preview';

interface AssetMeta {
  id: NochePriceId;
  label: string;
  categoryLabel: string;
  icon: string;
  iconBg: string;
}

const ASSET_CATALOG: readonly AssetMeta[] = [
  {
    id: 'usd',
    label: 'دلار آزاد',
    categoryLabel: 'ارز آزاد',
    icon: 'lucideBanknote',
    iconBg:
      'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300',
  },
  {
    id: 'eur',
    label: 'یورو',
    categoryLabel: 'ارز آزاد',
    icon: 'lucideBanknote',
    iconBg: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
  },
  {
    id: 'coin_emami',
    label: 'سکه امامی',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    iconBg:
      'bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'coin_bahar',
    label: 'سکه بهار آزادی',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    iconBg:
      'bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'coin_half',
    label: 'نیم سکه',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    iconBg:
      'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'coin_quarter',
    label: 'ربع سکه',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    iconBg:
      'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'coin_gram',
    label: 'سکه گرمی',
    categoryLabel: 'سکه',
    icon: 'lucideCoins',
    iconBg:
      'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
  {
    id: 'gold_18k',
    label: 'طلای ۱۸ عیار (هر گرم)',
    categoryLabel: 'طلا',
    icon: 'lucideGem',
    iconBg:
      'bg-yellow-500/15 text-yellow-700 dark:bg-yellow-400/15 dark:text-yellow-300',
  },
  {
    id: 'gold_24k',
    label: 'طلای ۲۴ عیار (هر گرم)',
    categoryLabel: 'طلا',
    icon: 'lucideGem',
    iconBg:
      'bg-yellow-500/15 text-yellow-700 dark:bg-yellow-400/15 dark:text-yellow-300',
  },
  {
    id: 'gold_mesghal',
    label: 'مثقال طلا',
    categoryLabel: 'طلا',
    icon: 'lucideGem',
    iconBg:
      'bg-yellow-500/15 text-yellow-700 dark:bg-yellow-400/15 dark:text-yellow-300',
  },
  {
    id: 'gold_ounce',
    label: 'انس جهانی طلا',
    categoryLabel: 'بازار جهانی',
    icon: 'lucideGem',
    iconBg: 'bg-primary/12 text-primary',
  },
];

const ASSET_BY_ID = new Map(ASSET_CATALOG.map((asset) => [asset.id, asset]));

const SECONDARY_BTN =
  'min-h-11 gap-1.5 border-primary/30 text-primary hover:bg-primary/10';

const INITIAL_SKELETON_CARDS = [0, 1, 2, 3, 4, 5] as const;

function defaultSourcesList(): NochePriceSourceInfo[] {
  return NOCHE_PRICE_SOURCE_CATALOG.map((meta) => ({
    ...meta,
    builtin: true,
    adapter: meta.adapter,
    enabled: meta.id === 'tgju',
  }));
}

/** Gold, coin and currency market cards with per-account customisation & sources (PG-047 & PG-057). */
@Component({
  selector: 'customer-noche-prices',
  imports: [
    AioBadge,
    AioButton,
    AioCard,
    AioDialog,
    AioDialogActions,
    AioDialogBody,
    AioIcon,
    AioInput,
    AioLabel,
    AioNativeSelect,
    AioNativeSelectOption,
    AioPopoverDirectives,
    AioSkeleton,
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
      <header
        class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <h2 class="text-xl font-bold text-foreground sm:text-2xl">
            {{ 'قیمت روز طلا، سکه و ارز' | aioTranslate }}
          </h2>
          @if (data()?.stale) {
            <span aioBadge variant="outline" data-testid="noche-prices-stale">
              {{ 'آخرین قیمت دریافت‌شده' | aioTranslate }}
            </span>
          }
          @if (saving() && !isRefreshingAll() && loadingCardIds().size === 0) {
            <aio-spinner size="sm" />
          }
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <button
            aioBtn
            type="button"
            class="min-h-11 gap-1.5 px-3 text-xs"
            data-testid="noche-prices-add-card"
            [disabled]="
              saving() || showInitialSkeleton() || missingAssets().length === 0
            "
            (click)="openAddCardDialog()"
          >
            <aio-icon name="lucidePlus" size="sm" />
            <span>{{ 'افزودن کارت' | aioTranslate }}</span>
          </button>

          <button
            aioBtn
            type="button"
            variant="outline"
            class="min-h-11 gap-1.5 px-3 text-xs"
            data-testid="noche-prices-sources-btn"
            [disabled]="saving() || showInitialSkeleton()"
            (click)="sourcesDialogOpen.set(true)"
          >
            <aio-icon name="lucideGlobe" size="sm" />
            <span>{{ 'منابع' | aioTranslate }}</span>
          </button>

          @if (isCustomized()) {
            <button
              aioBtn
              type="button"
              variant="ghost"
              class="min-h-11 gap-1.5 px-2.5 text-xs"
              data-testid="noche-prices-reset"
              [title]="'بازگشت به پیش‌فرض' | aioTranslate"
              [disabled]="saving() || prices.isLoading()"
              (click)="resetToDefault()"
            >
              <aio-icon name="lucideRotateCcw" size="sm" />
              <span class="max-[420px]:sr-only">{{
                'پیش‌فرض' | aioTranslate
              }}</span>
            </button>
          }

          <button
            aioBtn
            type="button"
            variant="ghost"
            class="size-11"
            data-testid="noche-prices-refresh"
            [attr.aria-label]="'به‌روزرسانی' | aioTranslate"
            [title]="'به‌روزرسانی' | aioTranslate"
            [disabled]="prices.isLoading() || saving()"
            (click)="forceRefresh()"
          >
            <aio-icon
              name="lucideRefreshCw"
              size="sm"
              [class.motion-safe:animate-spin]="prices.isLoading()"
            />
          </button>
        </div>
      </header>

      @if (prices.error() && !prices.isLoading()) {
        <p
          class="rounded-xl bg-muted/60 px-3.5 py-2.5 text-xs text-muted-foreground"
        >
          {{
            'دریافت قیمت‌ها الان ممکن نشد؛ کمی بعد «به‌روزرسانی» را بزن.'
              | aioTranslate
          }}
        </p>
      }

      @if (showFullCardSkeleton()) {
        <div
          class="grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
          role="status"
          aria-busy="true"
          data-testid="noche-prices-skeleton"
        >
          <span class="sr-only">{{
            'در حال دریافت قیمت‌ها...' | aioTranslate
          }}</span>
          @for (slot of initialSkeletonCards; track slot) {
            <article
              aioCard
              class="quote-card min-w-0 gap-0 rounded-2xl border-border/75 bg-card/95 p-0 text-foreground shadow-none"
              aria-hidden="true"
              data-testid="noche-price-skeleton"
            >
              <div class="flex flex-1 flex-col gap-5 p-4 pb-3.5">
                <div class="flex min-w-0 items-center gap-2.5">
                  <span
                    aioSkeleton
                    class="size-9 shrink-0 rounded-lg bg-foreground/10 dark:bg-foreground/15"
                  ></span>
                  <span
                    aioSkeleton
                    class="h-4 w-28 max-w-[60%] rounded-md bg-foreground/10 dark:bg-foreground/15"
                  ></span>
                  <span
                    class="-me-2 ms-auto grid size-11 shrink-0 place-items-center"
                  >
                    <span
                      aioSkeleton
                      class="size-4 rounded-md bg-foreground/8 dark:bg-foreground/12"
                    ></span>
                  </span>
                </div>

                <div class="mt-auto space-y-2">
                  <div class="flex items-baseline gap-2">
                    <span
                      aioSkeleton
                      class="h-8 w-36 max-w-[68%] rounded-lg bg-foreground/12 dark:bg-foreground/18"
                    ></span>
                    <span
                      aioSkeleton
                      class="h-4 w-11 rounded-md bg-foreground/10 dark:bg-foreground/14"
                    ></span>
                  </div>
                  <span
                    aioSkeleton
                    class="h-4 w-16 rounded-md bg-foreground/8 dark:bg-foreground/12"
                  ></span>
                </div>
              </div>

              <footer
                class="quote-footer border-t border-border/70 bg-muted/25 px-3 py-1"
              >
                <div
                  class="flex min-h-11 min-w-0 items-center justify-between gap-1.5 px-2"
                >
                  <span
                    aioSkeleton
                    class="h-4 w-20 rounded-md bg-foreground/10 dark:bg-foreground/15"
                  ></span>
                  <span
                    aioSkeleton
                    class="size-4 rounded-md bg-foreground/8 dark:bg-foreground/12"
                  ></span>
                </div>
                <div class="flex items-center gap-1.5 px-2 pb-2">
                  <span
                    aioSkeleton
                    class="h-4 w-36 max-w-[75%] rounded-md bg-foreground/8 dark:bg-foreground/12"
                  ></span>
                </div>
              </footer>
            </article>
          }
        </div>
        <span
          aioSkeleton
          class="h-4 w-56 max-w-full rounded-md bg-foreground/10 dark:bg-foreground/14"
          aria-hidden="true"
          data-testid="noche-prices-source-skeleton"
        ></span>
      } @else if (data(); as d) {
        @if (!isRefreshingAll()) {
          @for (warning of d.warnings; track warning) {
            <p
              class="rounded-xl border border-amber-500/25 bg-amber-500/8 px-3.5 py-2 text-xs text-foreground/85"
            >
              {{ warning }}
            </p>
          }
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
              @let cardLoading = isCardLoading(item.id);
              @let pendingSourceId = pendingSourceByCard()[item.id];
              @let activeSourceId =
                pendingSourceId || item.sourceId || cardSourceId(item.id);
              @let activeSourceLabel =
                pendingSourceId
                  ? sourceShortLabel(pendingSourceId)
                  : item.sourceLabel || sourceShortLabel(activeSourceId);
              <article
                aioCard
                class="quote-card min-w-0 gap-0 rounded-2xl border-border/75 bg-card/95 p-0 text-foreground shadow-none"
                [class]="isHighlighted(item.id) ? 'ring-2 ring-primary/40' : ''"
                data-testid="noche-price"
                [attr.data-price-id]="item.id"
                [attr.data-source-id]="activeSourceId"
                [attr.aria-busy]="cardLoading ? 'true' : null"
                [attr.data-loading]="cardLoading ? 'true' : null"
              >
                <div class="flex flex-1 flex-col gap-5 p-4 pb-3.5">
                  <div class="flex min-w-0 items-center gap-2.5">
                    <span
                      class="grid size-9 shrink-0 place-items-center rounded-lg"
                      [class]="meta.iconBg"
                      aria-hidden="true"
                    >
                      <aio-icon [name]="meta.icon" size="sm" />
                    </span>
                    <h3
                      class="min-w-0 flex-1 text-[0.925rem] font-semibold leading-snug"
                    >
                      {{ item.label }}
                    </h3>
                    <button
                      aioBtn
                      variant="ghost"
                      type="button"
                      class="-me-2 size-11 shrink-0 rounded-lg p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      data-testid="noche-price-remove"
                      [attr.aria-label]="'حذف کارت ' + item.label"
                      [title]="'حذف کارت' | aioTranslate"
                      [disabled]="saving() || cardLoading"
                      (click)="removeCard(item.id)"
                    >
                      <aio-icon name="lucideX" size="sm" />
                    </button>
                  </div>

                  @if (cardLoading) {
                    <div
                      class="mt-auto space-y-2"
                      role="status"
                      data-testid="noche-price-card-skeleton"
                    >
                      <span class="sr-only">{{
                        'در حال دریافت نرخ...' | aioTranslate
                      }}</span>
                      <div class="flex items-baseline gap-2" aria-hidden="true">
                        <span
                          aioSkeleton
                          class="h-8 w-36 max-w-[68%] rounded-lg bg-foreground/12 dark:bg-foreground/18"
                        ></span>
                        <span
                          aioSkeleton
                          class="h-4 w-11 rounded-md bg-foreground/10 dark:bg-foreground/14"
                        ></span>
                      </div>
                      <span
                        aioSkeleton
                        class="h-4 w-16 rounded-md bg-foreground/8 dark:bg-foreground/12"
                        aria-hidden="true"
                      ></span>
                    </div>
                  } @else if (item.unavailable) {
                    <p
                      class="min-h-12 content-center text-sm text-muted-foreground"
                      data-testid="noche-price-unavailable"
                    >
                      {{
                        item.note ||
                          ('نرخ از این منبع در دسترس نیست.' | aioTranslate)
                      }}
                    </p>
                  } @else {
                    <div
                      class="mt-auto"
                      [class.pb-5]="item.changeReported === false"
                    >
                      <p
                        class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
                      >
                        <bdi
                          dir="ltr"
                          class="quote-value whitespace-nowrap font-bold proportional-nums"
                          data-testid="noche-price-value"
                          >{{ formatNumber(item) }}</bdi
                        >{{ ' '
                        }}<span
                          class="text-sm font-medium text-muted-foreground"
                          >{{ formatUnit(item) }}</span
                        >
                      </p>
                      @if (item.changeReported !== false) {
                        <p
                          class="mt-1 flex items-center gap-1.5 text-xs font-semibold"
                          [class]="changeTone(item)"
                        >
                          <aio-icon
                            [name]="changeIcon(item)"
                            size="xs"
                            aria-hidden="true"
                          />
                          <bdi dir="ltr" class="proportional-nums">{{
                            formatChange(item)
                          }}</bdi>
                          <span class="sr-only">{{
                            'تغییر قیمت' | aioTranslate
                          }}</span>
                        </p>
                      }
                    </div>
                  }
                </div>

                <footer
                  class="quote-footer border-t border-border/70 bg-muted/25 px-3 py-1"
                >
                  <div
                    class="flex min-w-0 items-center justify-between gap-1.5"
                  >
                    <aio-popover
                      align="start"
                      class="min-w-0"
                      [state]="openSourceCard() === item.id ? 'open' : 'closed'"
                      (stateChanged)="onSourceMenuState(item.id, $event)"
                    >
                      <button
                        aioBtn
                        aioPopoverTrigger
                        variant="ghost"
                        type="button"
                        class="min-h-11 max-w-full gap-1.5 rounded-lg px-2 text-xs font-semibold"
                        data-testid="noche-price-source-btn"
                        [attr.aria-label]="'تغییر منبع ' + item.label"
                      >
                        <aio-icon
                          name="lucideGlobe"
                          size="xs"
                          class="shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <bdi class="truncate">{{ activeSourceLabel }}</bdi>
                        <aio-icon
                          name="lucideChevronDown"
                          size="xs"
                          class="shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </button>
                      <ng-template aioPopoverPortal>
                        <aio-popover-content
                          class="applet-noche max-h-[60dvh] w-56 max-w-[calc(100vw-2rem)] gap-0.5 overflow-y-auto rounded-xl p-1.5 text-start"
                          [attr.aria-label]="'انتخاب منبع کارت' | aioTranslate"
                        >
                          @for (src of activeSources(); track src.id) {
                            <button
                              aioBtn
                              variant="ghost"
                              type="button"
                              class="min-h-11 w-full justify-between gap-2 rounded-lg px-2.5 text-sm"
                              [class.bg-muted]="src.id === activeSourceId"
                              [attr.aria-pressed]="src.id === activeSourceId"
                              [disabled]="saving()"
                              data-testid="noche-price-source-option"
                              [attr.data-source-option]="src.id"
                              (click)="changeCardSource(item.id, src.id)"
                            >
                              <bdi class="min-w-0 truncate">{{
                                src.shortLabel
                              }}</bdi>
                              @if (src.id === activeSourceId) {
                                <aio-icon
                                  name="lucideCheck"
                                  size="xs"
                                  class="shrink-0"
                                />
                              } @else if (src.adapter === 'link') {
                                <span class="text-xs text-muted-foreground">{{
                                  'پیوند' | aioTranslate
                                }}</span>
                              } @else if (!src.supportedIds.includes(item.id)) {
                                <span class="text-xs text-muted-foreground">{{
                                  'ناموجود' | aioTranslate
                                }}</span>
                              }
                            </button>
                          }
                          <button
                            aioBtn
                            variant="ghost"
                            type="button"
                            class="mt-1 min-h-11 w-full justify-start gap-1.5 rounded-lg px-2.5 text-xs text-primary"
                            data-testid="noche-price-open-sources"
                            (click)="openSourcesFromCard()"
                          >
                            <aio-icon name="lucidePlus" size="xs" />
                            {{ 'مدیریت منابع' | aioTranslate }}
                          </button>
                        </aio-popover-content>
                      </ng-template>
                    </aio-popover>

                    @if (cardLoading) {
                      <span
                        class="grid size-11 shrink-0 place-items-center"
                        aria-hidden="true"
                      >
                        <span
                          aioSkeleton
                          class="size-4 rounded-md bg-foreground/8 dark:bg-foreground/12"
                        ></span>
                      </span>
                    } @else if (item.sourceUrl) {
                      @if (canPreview(item.sourceUrl)) {
                        <button
                          aioBtn
                          variant="ghost"
                          type="button"
                          class="size-11 shrink-0 rounded-lg p-0 text-muted-foreground"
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
                          class="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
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
                  </div>

                  @if (cardLoading) {
                    <div
                      class="flex items-center gap-1.5 px-2 pb-2"
                      aria-hidden="true"
                      data-testid="noche-price-time-skeleton"
                    >
                      <span
                        aioSkeleton
                        class="h-4 w-36 max-w-[75%] rounded-md bg-foreground/8 dark:bg-foreground/12"
                      ></span>
                    </div>
                  } @else if (item.updatedAt || item.fetchedAt; as timestamp) {
                    <p
                      class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2 pb-2 text-xs text-muted-foreground"
                    >
                      <aio-icon
                        name="lucideClock"
                        size="xs"
                        aria-hidden="true"
                      />
                      <span>{{
                        (item.updatedAt
                          ? item.updatedAtDateOnly
                            ? 'تاریخ نرخ'
                            : 'به‌روزرسانی منبع'
                          : 'زمان دریافت'
                        ) | aioTranslate
                      }}</span>
                      <time
                        [attr.datetime]="timestamp"
                        class="tabular-nums"
                        data-testid="noche-price-time"
                        >{{
                          formatTime(timestamp, item.updatedAtDateOnly)
                        }}</time
                      >
                    </p>
                  }
                </footer>
              </article>
            }
          </div>
        }

        @if (isRefreshingAll()) {
          <span
            aioSkeleton
            class="h-4 w-56 max-w-full rounded-md bg-foreground/10 dark:bg-foreground/14"
            aria-hidden="true"
            data-testid="noche-prices-source-skeleton"
          ></span>
        } @else {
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
            @if (hasAvailableQuotes()) {
              @if (d.fetchedAt; as receivedAt) {
                ، {{ 'زمان دریافت:' | aioTranslate }}
                <time [attr.datetime]="receivedAt">{{
                  formatTime(receivedAt)
                }}</time>
              }
              .
              {{
                'قیمت‌ها نرخ بازار آزادند و فقط برای اطلاع نمایش داده می‌شوند.'
                  | aioTranslate
              }}
            }
          </p>
        }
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
          'منابع دلخواهتان را برای انتخاب روی کارت‌ها فعال کنید.' | aioTranslate
        "
        contentClass="applet-noche"
      >
        <ng-template aioDialogBody>
          <div class="space-y-5 py-2">
            <div class="space-y-2.5">
              <h3 class="text-xs font-semibold text-muted-foreground">
                {{ 'منابع شناخته‌شده' | aioTranslate }}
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
                      @if (src.adapter === 'link') {
                        {{ 'مشاهدهٔ نرخ در برنامهٔ چند' | aioTranslate }}
                      } @else {
                        {{ src.supportedIds.length.toLocaleString('fa-IR') }}
                        {{ 'دارایی پشتیبانی‌شده' | aioTranslate }}
                      }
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
  styles: `
    .quote-card {
      container-type: inline-size;
    }

    .quote-value {
      font-size: clamp(1.375rem, 11cqi, 2.125rem);
      line-height: 1.15;
    }

    .quote-footer {
      border-end-start-radius: inherit;
      border-end-end-radius: inherit;
    }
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
  protected readonly initialSkeletonCards = INITIAL_SKELETON_CARDS;

  private readonly forceTick = signal(0);
  protected readonly saving = signal(false);
  protected readonly openSourceCard = signal<NochePriceId | null>(null);
  protected readonly pendingAllCards = signal(false);
  protected readonly loadingCardIds = signal<ReadonlySet<NochePriceId>>(
    new Set(),
  );
  protected readonly pendingSourceByCard = signal<
    Readonly<Partial<Record<NochePriceId, string>>>
  >({});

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

  protected readonly data = linkedSignal<
    { hasValue: boolean; value: NochePricesResult | undefined },
    NochePricesResult | null
  >({
    source: () => ({
      hasValue: this.prices.hasValue(),
      value: this.prices.hasValue() ? this.prices.value() : undefined,
    }),
    computation: (src, previous) =>
      src.hasValue ? (src.value ?? null) : (previous?.value ?? null),
  });

  protected readonly showInitialSkeleton = computed(
    () => !this.data() && this.prices.isLoading(),
  );

  protected readonly isRefreshingAll = computed(
    () => this.prices.isLoading() || this.pendingAllCards(),
  );

  protected readonly showFullCardSkeleton = computed(
    () =>
      this.showInitialSkeleton() ||
      (this.items().length === 0 && this.isRefreshingAll()),
  );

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

  protected readonly hasAvailableQuotes = computed(() =>
    this.items().some((item) => !item.unavailable),
  );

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

  protected isCardLoading(id: NochePriceId): boolean {
    return this.isRefreshingAll() || this.loadingCardIds().has(id);
  }

  protected forceRefresh(): void {
    this.openSourceCard.set(null);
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

  protected onSourceMenuState(
    id: NochePriceId,
    state: 'open' | 'closed',
  ): void {
    if (state === 'open') {
      if (this.saving() || this.isCardLoading(id)) {
        this.openSourceCard.set(null);
        return;
      }
      this.openSourceCard.set(id);
    } else if (this.openSourceCard() === id) {
      this.openSourceCard.set(null);
    }
  }

  protected openSourcesFromCard(): void {
    this.openSourceCard.set(null);
    this.sourcesDialogOpen.set(true);
  }

  protected async changeCardSource(
    id: NochePriceId,
    sourceId: string,
  ): Promise<void> {
    this.openSourceCard.set(null);
    if (this.saving() || this.cardSourceId(id) === sourceId) return;
    const current = this.prefs();
    const nextCards = current.cards.map((card) =>
      card.id === id ? { ...card, sourceId } : card,
    );
    await this.savePrefs(
      { ...current, cards: nextCards },
      `منبع کارت به «${this.sourceShortLabel(sourceId)}» تغییر کرد.`,
      { cardIds: [id], pendingSources: { [id]: sourceId } },
    );
  }

  protected async applySourceToAllCards(sourceId: string): Promise<void> {
    const current = this.prefs();
    const nextCards = current.cards.map((card) => ({ ...card, sourceId }));
    const pendingSources = Object.fromEntries(
      current.cards.map((card) => [card.id, sourceId]),
    ) as Partial<Record<NochePriceId, string>>;
    await this.savePrefs(
      { ...current, cards: nextCards },
      `منبع همهٔ کارت‌ها به «${this.sourceShortLabel(sourceId)}» تغییر کرد.`,
      { allCards: true, pendingSources },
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
    const affectedIds = enabled
      ? []
      : current.cards
          .filter((card) => card.sourceId === id)
          .map((card) => card.id);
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
      affectedIds.length
        ? {
            cardIds: affectedIds,
            pendingSources: Object.fromEntries(
              affectedIds.map((cardId) => [cardId, fallback]),
            ) as Partial<Record<NochePriceId, string>>,
          }
        : undefined,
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
    const affectedIds = current.cards
      .filter((card) => card.sourceId === sourceId)
      .map((card) => card.id);
    const cards = current.cards.map((card) =>
      card.sourceId === sourceId ? { ...card, sourceId: fallback } : card,
    );
    await this.savePrefs(
      { ...current, customSources, cards },
      'منبع سفارشی حذف شد.',
      affectedIds.length
        ? {
            cardIds: affectedIds,
            pendingSources: Object.fromEntries(
              affectedIds.map((cardId) => [cardId, fallback]),
            ) as Partial<Record<NochePriceId, string>>,
          }
        : undefined,
    );
  }

  protected async resetToDefault(): Promise<void> {
    this.saving.set(true);
    this.pendingAllCards.set(true);
    try {
      const updated = await firstValueFrom(
        this.http.delete<NochePricesResult>(`${this.api}/noche/prices/prefs`),
      );
      this.data.set(updated);
      aioToast.success('کارت‌ها و منابع به حالت پیش‌فرض برگشتند.');
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'بازگشت به پیش‌فرض انجام نشد.'));
    } finally {
      this.pendingAllCards.set(false);
      this.saving.set(false);
    }
  }

  private async savePrefs(
    next: NochePricePrefsDto,
    successMessage: string,
    loading?: {
      allCards?: boolean;
      cardIds?: readonly NochePriceId[];
      pendingSources?: Partial<Record<NochePriceId, string>>;
    },
  ): Promise<boolean> {
    this.saving.set(true);
    if (loading?.allCards) {
      this.pendingAllCards.set(true);
    }
    if (loading?.cardIds?.length) {
      this.loadingCardIds.set(new Set(loading.cardIds));
    }
    if (loading?.pendingSources) {
      this.pendingSourceByCard.set(loading.pendingSources);
    }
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
      this.pendingAllCards.set(false);
      this.loadingCardIds.set(new Set());
      this.pendingSourceByCard.set({});
      this.saving.set(false);
    }
  }

  protected formatNumber(item: NochePriceItem): string {
    return item.value.toLocaleString('fa-IR', {
      maximumFractionDigits: item.unit === 'usd' ? 2 : 0,
    });
  }

  protected formatUnit(item: NochePriceItem): string {
    return item.unit === 'usd' ? 'دلار' : 'تومان';
  }

  protected formatChange(item: NochePriceItem): string {
    if (item.changePercent === 0) return '۰٪';
    const sign = item.changePercent > 0 ? '+' : '−';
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

  protected changeTone(item: NochePriceItem): string {
    return item.direction === 'up'
      ? 'text-emerald-700 dark:text-emerald-300'
      : item.direction === 'down'
        ? 'text-rose-700 dark:text-rose-300'
        : 'text-muted-foreground';
  }

  protected formatTime(iso: string, dateOnly = false): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const calendar = new Intl.DateTimeFormat('fa-IR', {
      month: 'long',
      day: 'numeric',
      timeZone: 'Asia/Tehran',
    }).format(date);
    if (dateOnly) return calendar;
    const clock = new Intl.DateTimeFormat('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Asia/Tehran',
    }).format(date);
    return `${calendar}، ${clock}`;
  }
}
