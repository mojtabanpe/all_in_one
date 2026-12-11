import { HttpClient, httpResource } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  lucideBell,
  lucideBellOff,
  lucideChevronDown,
  lucideClock,
  lucideCoins,
  lucideCompass,
  lucideExternalLink,
  lucideEye,
  lucideImageOff,
  lucideMessageCircleQuestion,
  lucidePin,
  lucidePlane,
  lucideRefreshCw,
  lucideSearch,
  lucideSend,
  lucideShoppingBag,
  lucideSlidersHorizontal,
  lucideSparkles,
  lucideStore,
  lucideTrash2,
  lucideX,
} from '@ng-icons/lucide';
import {
  MAX_NOCHE_REFRESH_MINUTES,
  MIN_NOCHE_REFRESH_MINUTES,
  type NocheDomain,
  type NochePriceId,
  type NocheShoppingQuery,
  type NocheShoppingResult,
  type NocheShoppingSource,
  type NocheSuggestionsResult,
  type NocheTab,
  type NocheTravelMode,
  type NocheTravelRangeResult,
  type NocheTravelResult,
  type NocheUnderstanding,
  type NocheWatchDto,
} from '@all-in-one/shared/schemas';
import {
  AioBadge,
  AioButton,
  AioCard,
  AioDateInput,
  AioIcon,
  AioInput,
  AioLabel,
  AioNativeSelect,
  AioNativeSelectOption,
  AioSpinner,
  AioSwitch,
  AioTextarea,
  aioToast,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import {
  API_BASE_URL,
  apiErrorMessage,
  AssistantStore,
  AuthStore,
} from '@all-in-one/web/shared';
import { NocheDivarPanel } from './noche-divar';
import { NocheSession } from './noche-session';
import { NochePricesPanel } from './noche-prices';
import {
  NochePreview,
  type NochePreviewTarget,
  previewableUrl,
} from './noche-preview';

/** Max characters sent to the AI step (matches the API schema). */
const MAX_PROMPT = 600;

/** Tomorrow's calendar day in Tehran as YYYY-MM-DD. */
/** Weekday, day and month in the Persian calendar, e.g. «سه‌شنبه ۲۰ آذر». */
const DAY_LABEL = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  timeZone: 'Asia/Tehran',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

const TABS: readonly { id: NocheTab; label: string; icon: string }[] = [
  { id: 'shopping', label: 'خرید', icon: 'lucideShoppingBag' },
  { id: 'travel', label: 'بلیط و سفر', icon: 'lucidePlane' },
  { id: 'divar', label: 'دیوار', icon: 'lucideStore' },
  { id: 'prices', label: 'طلا و ارز', icon: 'lucideCoins' },
];

const WATCH_LABELS: Record<NocheDomain, string> = {
  shopping: 'خرید',
  travel: 'بلیط',
  divar: 'دیوار',
};

const WATCH_NOTIFY_LABELS: Record<NocheDomain, string> = {
  shopping: 'خبرم کن (هشدار افت قیمت یا موجود شدن)',
  travel: 'خبرم کن (هشدار افت قیمت یا باز شدن بلیط)',
  divar: 'خبرم کن (هشدار افت قیمت یا آگهی تازه)',
};

/** Secondary action: always bordered so it reads as a button on every surface. */
const SECONDARY_BTN =
  'min-h-11 gap-2 border-primary/30 text-primary hover:bg-primary/10';

@Component({
  selector: 'customer-noche',
  imports: [
    AioBadge,
    AioButton,
    AioCard,
    AioDateInput,
    AioIcon,
    AioInput,
    AioLabel,
    AioNativeSelect,
    AioNativeSelectOption,
    AioSpinner,
    AioSwitch,
    AioTextarea,
    AioTranslate,
    NocheDivarPanel,
    NochePreview,
    NochePricesPanel,
  ],
  providers: [
    provideIcons({
      lucideBell,
      lucideBellOff,
      lucideChevronDown,
      lucideClock,
      lucideCoins,
      lucideCompass,
      lucideExternalLink,
      lucideEye,
      lucideImageOff,
      lucideMessageCircleQuestion,
      lucidePin,
      lucidePlane,
      lucideRefreshCw,
      lucideSearch,
      lucideSend,
      lucideShoppingBag,
      lucideSlidersHorizontal,
      lucideSparkles,
      lucideStore,
      lucideTrash2,
      lucideX,
    }),
  ],
  template: `
    <div
      data-testid="noche-root"
      class="applet-noche lx-stage aio-applet-layout mx-auto max-w-5xl min-w-0 space-y-6 pb-24"
    >
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          <span
            class="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"
          >
            <aio-icon name="lucideCompass" size="lg" />
          </span>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="text-2xl font-bold tracking-tight">
                {{ 'نوچه' | aioTranslate }}
              </h1>
              <span aioBadge variant="secondary">
                {{ 'فقط ادمین (پیش‌نمایش)' | aioTranslate }}
              </span>
            </div>
            <p class="text-sm text-muted-foreground">
              {{
                'بگو چی می‌خوای؛ نوچه می‌فهمه، می‌گرده و ارزون‌ترین‌ها رو نشون می‌ده.'
                  | aioTranslate
              }}
            </p>
          </div>
        </div>

        <button
          aioBtn
          type="button"
          variant="outline"
          [class]="secondaryBtn"
          (click)="openAssistant()"
        >
          <aio-icon name="lucideSparkles" size="sm" />
          <span>{{ 'گفت‌وگو با نوچه' | aioTranslate }}</span>
        </button>
      </header>

      <!-- AI prompt: plain language in, Noocheh's own step builds the store query or asks one question. -->
      <section aioCard class="min-w-0 space-y-4 p-4 sm:p-5">
        <form class="min-w-0 space-y-3" (submit)="askNoocheh($event)">
          <label aioLabel for="noche-prompt" class="text-base font-semibold">
            {{ 'چی لازم داری؟' | aioTranslate }}
          </label>
          <textarea
            aioTextarea
            id="noche-prompt"
            rows="2"
            wrap="soft"
            [attr.maxlength]="maxPrompt"
            class="block max-h-40 min-h-20 w-full min-w-0 resize-none overflow-x-hidden overflow-y-auto leading-relaxed whitespace-pre-wrap wrap-anywhere [field-sizing:content]"
            [placeholder]="
              'چه کالا، بلیط، آگهی دیوار یا قیمتی را برایت پیدا کنم؟'
                | aioTranslate
            "
            [value]="prompt()"
            [disabled]="thinking()"
            (input)="prompt.set($any($event.target).value)"
            (keydown.enter)="submitOnEnter($event)"
          ></textarea>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <!-- Personal suggestions from this user's own searches only; none at all without history (PG-050). -->
            <div
              class="flex min-w-0 flex-wrap items-center gap-2"
              data-testid="noche-suggestions"
            >
              @for (suggestion of suggestions(); track suggestion.id) {
                <button
                  type="button"
                  class="min-h-9 max-w-full truncate rounded-full border border-border bg-muted/50 px-3 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                  data-testid="noche-suggestion"
                  [title]="suggestion.reason"
                  [attr.aria-label]="
                    suggestion.text + ' (' + suggestion.reason + ')'
                  "
                  [disabled]="thinking()"
                  (click)="useSuggestion(suggestion.text)"
                >
                  {{ suggestion.text }}
                </button>
              }
              @if (historyCount() > 0) {
                @if (confirmClear()) {
                  <span class="text-xs text-muted-foreground">
                    {{ 'سابقهٔ جست‌وجوهایت پاک شود؟' | aioTranslate }}
                  </span>
                  <button
                    type="button"
                    class="min-h-9 px-2 text-xs font-medium text-destructive"
                    data-testid="noche-clear-history-yes"
                    [disabled]="clearing()"
                    (click)="clearHistory()"
                  >
                    {{ 'بله، پاک کن' | aioTranslate }}
                  </button>
                  <button
                    type="button"
                    class="min-h-9 px-2 text-xs text-muted-foreground"
                    (click)="confirmClear.set(false)"
                  >
                    {{ 'نه' | aioTranslate }}
                  </button>
                } @else {
                  <button
                    type="button"
                    class="min-h-9 px-2 text-xs text-muted-foreground underline-offset-4 hover:underline"
                    data-testid="noche-clear-history"
                    (click)="confirmClear.set(true)"
                  >
                    {{ 'پاک کردن سابقه' | aioTranslate }}
                  </button>
                }
              }
            </div>
            <button
              aioBtn
              type="submit"
              size="lg"
              class="w-full gap-2 sm:w-auto"
              data-testid="noche-ask"
              [disabled]="thinking() || searching() || !prompt().trim()"
            >
              @if (thinking()) {
                <aio-spinner size="sm" />
                <span>{{ 'نوچه داره می‌فهمه…' | aioTranslate }}</span>
              } @else {
                <aio-icon name="lucideSparkles" size="sm" />
                <span>{{ 'بگرد' | aioTranslate }}</span>
              }
            </button>
          </div>
        </form>

        @if (question(); as q) {
          <form
            class="min-w-0 space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-3.5"
            data-testid="noche-clarify"
            (submit)="answerQuestion($event)"
          >
            <p class="flex items-start gap-2 text-sm font-medium">
              <aio-icon
                name="lucideMessageCircleQuestion"
                size="sm"
                class="mt-0.5 shrink-0 text-primary"
              />
              <span class="min-w-0 break-words">{{ q }}</span>
            </p>
            <div class="flex min-w-0 flex-col gap-2 sm:flex-row">
              <input
                aioInput
                id="noche-answer"
                type="text"
                maxlength="200"
                class="min-h-11 min-w-0 flex-1"
                [attr.aria-label]="'جواب به نوچه' | aioTranslate"
                [placeholder]="'جوابت رو بنویس…' | aioTranslate"
                [value]="answer()"
                [disabled]="thinking()"
                (input)="answer.set($any($event.target).value)"
              />
              <div class="flex gap-2">
                <button
                  aioBtn
                  type="submit"
                  class="min-h-11 flex-1 gap-2 sm:flex-none"
                  [disabled]="thinking() || !answer().trim()"
                >
                  <aio-icon name="lucideSend" size="sm" />
                  <span>{{ 'جواب بده' | aioTranslate }}</span>
                </button>
                <button
                  aioBtn
                  type="button"
                  variant="outline"
                  size="icon"
                  [attr.aria-label]="'شروع دوباره' | aioTranslate"
                  (click)="resetConversation()"
                >
                  <aio-icon name="lucideX" size="sm" />
                </button>
              </div>
            </div>
          </form>
        }

        @if (notice(); as n) {
          <p
            class="rounded-xl border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground"
          >
            {{ n }}
          </p>
        }

        @if (understood(); as summary) {
          <p
            class="flex min-w-0 items-start gap-2 text-sm"
            data-testid="noche-understood"
          >
            <aio-icon
              name="lucideSparkles"
              size="sm"
              class="mt-0.5 shrink-0 text-primary"
            />
            <span class="min-w-0 break-words">
              <span class="text-muted-foreground">{{
                'نوچه فهمید:' | aioTranslate
              }}</span>
              {{ summary }}
            </span>
          </p>
        }
      </section>

      <!-- Results and the exact search fields (filled by the AI step, editable by hand). -->
      <section aioCard class="min-w-0 space-y-4 p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            class="inline-flex max-w-full overflow-x-auto rounded-2xl border border-border bg-muted/60 p-1"
          >
            @for (tab of tabs; track tab.id) {
              <button
                type="button"
                role="tab"
                class="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium whitespace-nowrap transition-colors sm:px-4"
                [class]="
                  activeTab() === tab.id
                    ? 'bg-card text-primary shadow-sm ring-1 ring-primary/30'
                    : 'text-muted-foreground hover:text-foreground'
                "
                [attr.aria-selected]="activeTab() === tab.id"
                [attr.data-testid]="'noche-tab-' + tab.id"
                (click)="activeTab.set(tab.id)"
              >
                <aio-icon [name]="tab.icon" size="sm" />
                <span>{{ tab.label | aioTranslate }}</span>
              </button>
            }
          </div>

          @if (activeTab() !== 'prices') {
            <button
              aioBtn
              type="button"
              variant="outline"
              [class]="secondaryBtn"
              [attr.aria-expanded]="showDetails()"
              aria-controls="noche-details"
              (click)="showDetails.set(!showDetails())"
            >
              <aio-icon name="lucideSlidersHorizontal" size="sm" />
              <span>{{ 'جزئیات جست‌وجو' | aioTranslate }}</span>
              <aio-icon
                name="lucideChevronDown"
                size="sm"
                class="transition-transform"
                [class.rotate-180]="showDetails()"
              />
            </button>
          }
        </div>

        @if (activeTab() === 'shopping') {
          @if (showDetails()) {
            <form
              id="noche-details"
              class="grid min-w-0 gap-3 rounded-2xl border border-border bg-muted/30 p-3.5 sm:grid-cols-12"
              (submit)="runShoppingSearch($event)"
            >
              <div class="min-w-0 space-y-1.5 sm:col-span-4">
                <label aioLabel for="noche-shop-query">{{
                  'نام کالا یا مدل' | aioTranslate
                }}</label>
                <input
                  aioInput
                  id="noche-shop-query"
                  type="text"
                  maxlength="120"
                  class="min-h-11 w-full min-w-0"
                  [value]="shopQuery()"
                  (input)="shopQuery.set($any($event.target).value)"
                  placeholder="مثلاً: گوشی سامسونگ A55"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-3">
                <label aioLabel for="noche-shop-budget">{{
                  'سقف بودجه (تومان)' | aioTranslate
                }}</label>
                <input
                  aioInput
                  id="noche-shop-budget"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  class="min-h-11 w-full min-w-0"
                  [value]="shopMaxBudget()"
                  (input)="shopMaxBudget.set($any($event.target).value)"
                  placeholder="مثلاً: 20000000"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-shop-source">{{
                  'منبع' | aioTranslate
                }}</label>
                <aio-native-select
                  inputId="noche-shop-source"
                  [value]="shopSource()"
                  (valueChange)="shopSource.set($any($event))"
                >
                  <option aioNativeSelectOption value="all">
                    {{ 'دیجی‌کالا و ترب' | aioTranslate }}
                  </option>
                  <option aioNativeSelectOption value="digikala">
                    {{ 'فقط دیجی‌کالا' | aioTranslate }}
                  </option>
                  <option aioNativeSelectOption value="torob">
                    {{ 'فقط ترب' | aioTranslate }}
                  </option>
                </aio-native-select>
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-3">
                <label aioLabel for="noche-shop-sort">{{
                  'مرتب‌سازی' | aioTranslate
                }}</label>
                <aio-native-select
                  inputId="noche-shop-sort"
                  [value]="shopSort()"
                  (valueChange)="shopSort.set($any($event))"
                >
                  <option aioNativeSelectOption value="relevance">
                    {{ 'مرتبط‌ترین' | aioTranslate }}
                  </option>
                  <option aioNativeSelectOption value="cheapest">
                    {{ 'ارزان‌ترین' | aioTranslate }}
                  </option>
                </aio-native-select>
              </div>

              <div class="sm:col-span-12">
                <button
                  aioBtn
                  type="submit"
                  class="min-h-11 w-full gap-2 sm:w-auto"
                  [disabled]="searching() || !shopQuery().trim()"
                >
                  @if (searching()) {
                    <aio-spinner size="sm" />
                  } @else {
                    <aio-icon name="lucideSearch" size="sm" />
                  }
                  <span>{{ 'جست‌وجو' | aioTranslate }}</span>
                </button>
              </div>
            </form>
          }

          @if (searching() && !shoppingResult()) {
            <div class="flex justify-center py-8"><aio-spinner /></div>
          }

          @if (shoppingResult(); as result) {
            <div class="min-w-0 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  <span class="font-medium break-words">
                    «{{ result.query.query }}»
                  </span>
                  <span class="text-muted-foreground">
                    {{ result.items.length.toLocaleString('fa-IR') }}
                    {{ 'گزینه' | aioTranslate }}
                  </span>
                  @if (result.lowestPriceToman) {
                    <span aioBadge variant="secondary">
                      {{ 'کمترین قیمت:' | aioTranslate }}
                      {{ formatToman(result.lowestPriceToman) }}
                    </span>
                  }
                  @if (searching()) {
                    <aio-spinner size="sm" />
                  }
                </div>

                <button
                  aioBtn
                  type="button"
                  variant="outline"
                  [class]="secondaryBtn"
                  [disabled]="pinning()"
                  (click)="pinShopping(result)"
                >
                  <aio-icon name="lucidePin" size="sm" />
                  <span>{{ 'پین در رصدهای من' | aioTranslate }}</span>
                </button>
              </div>

              @for (warning of result.warnings; track warning) {
                <p
                  class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
                >
                  {{ warning }}
                </p>
              }

              @if (result.items.length === 0) {
                <p class="text-sm text-muted-foreground">
                  {{ 'نتیجه‌ای با این فیلتر پیدا نشد.' | aioTranslate }}
                </p>
              } @else {
                <div
                  class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4"
                >
                  @for (item of result.items; track item.id) {
                    <article
                      class="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
                      data-testid="noche-product"
                    >
                      <div
                        class="relative flex aspect-[4/3] items-center justify-center bg-white p-2 sm:aspect-square"
                      >
                        @if (item.imageUrl && !brokenImages().has(item.id)) {
                          <img
                            class="size-full object-contain"
                            [src]="item.imageUrl"
                            [alt]="item.title"
                            loading="lazy"
                            decoding="async"
                            referrerpolicy="no-referrer"
                            (error)="markImageBroken(item.id)"
                          />
                        } @else {
                          <aio-icon
                            name="lucideImageOff"
                            size="lg"
                            class="text-muted-foreground/50"
                          />
                        }
                        <span
                          aioBadge
                          variant="outline"
                          class="absolute start-2 top-2 bg-card/90"
                        >
                          {{ item.source === 'digikala' ? 'دیجی‌کالا' : 'ترب' }}
                        </span>
                      </div>

                      <div class="flex min-w-0 flex-1 flex-col gap-2 p-3">
                        <h3
                          class="line-clamp-2 min-h-12 text-sm leading-6 font-medium break-words"
                          [title]="item.title"
                        >
                          {{ item.title }}
                        </h3>
                        <div class="mt-auto space-y-0.5">
                          <p class="text-base font-bold text-primary">
                            {{ formatToman(item.priceToman) }}
                          </p>
                          @if (item.shopText) {
                            <p class="truncate text-xs text-muted-foreground">
                              {{ item.shopText }}
                            </p>
                          } @else if (item.rating) {
                            <p class="text-xs text-muted-foreground">
                              {{ 'امتیاز' | aioTranslate }}
                              {{ item.rating.toLocaleString('fa-IR') }}
                            </p>
                          }
                        </div>
                        <div class="grid gap-2">
                          @if (canPreview(item.url)) {
                            <button
                              aioBtn
                              type="button"
                              class="min-h-11 w-full gap-2 text-xs"
                              (click)="openPreview(item.title, item.url)"
                            >
                              <aio-icon name="lucideEye" size="sm" />
                              <span>{{
                                'خرید در فروشگاه' | aioTranslate
                              }}</span>
                            </button>
                          } @else {
                            <a
                              aioBtn
                              class="min-h-11 w-full gap-2 text-xs"
                              [href]="item.url"
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <span>{{
                                'خرید در فروشگاه' | aioTranslate
                              }}</span>
                              <aio-icon name="lucideExternalLink" size="sm" />
                            </a>
                          }
                        </div>
                      </div>
                    </article>
                  }
                </div>
              }
            </div>
          }
        } @else if (activeTab() === 'travel') {
          @if (showDetails()) {
            <form
              id="noche-details"
              class="grid min-w-0 gap-3 rounded-2xl border border-border bg-muted/30 p-3.5 sm:grid-cols-12"
              (submit)="runTravelSearch($event)"
            >
              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-travel-mode">{{
                  'نوع سفر' | aioTranslate
                }}</label>
                <aio-native-select
                  inputId="noche-travel-mode"
                  [value]="travelMode()"
                  (valueChange)="travelMode.set($any($event))"
                >
                  <option aioNativeSelectOption value="flight">
                    {{ 'پرواز' | aioTranslate }}
                  </option>
                  <option aioNativeSelectOption value="train">
                    {{ 'قطار' | aioTranslate }}
                  </option>
                  <option aioNativeSelectOption value="bus">
                    {{ 'اتوبوس' | aioTranslate }}
                  </option>
                </aio-native-select>
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-travel-origin">{{
                  'مبدا' | aioTranslate
                }}</label>
                <input
                  aioInput
                  id="noche-travel-origin"
                  type="text"
                  maxlength="60"
                  class="min-h-11 w-full min-w-0"
                  [value]="travelOrigin()"
                  (input)="travelOrigin.set($any($event.target).value)"
                  placeholder="تهران"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-travel-dest">{{
                  'مقصد' | aioTranslate
                }}</label>
                <input
                  aioInput
                  id="noche-travel-dest"
                  type="text"
                  maxlength="60"
                  class="min-h-11 w-full min-w-0"
                  [value]="travelDest()"
                  (input)="travelDest.set($any($event.target).value)"
                  placeholder="مشهد"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-travel-date">{{
                  'تاریخ حرکت' | aioTranslate
                }}</label>
                <aio-date-input
                  inputId="noche-travel-date"
                  [value]="travelDate()"
                  (valueChange)="travelDate.set($event || travelDate())"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-travel-date-to">{{
                  'تا تاریخ (اختیاری)' | aioTranslate
                }}</label>
                <aio-date-input
                  inputId="noche-travel-date-to"
                  [value]="travelDateTo()"
                  (valueChange)="travelDateTo.set($event || '')"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-travel-pax">{{
                  'مسافر' | aioTranslate
                }}</label>
                <input
                  aioInput
                  id="noche-travel-pax"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  max="9"
                  class="min-h-11 w-full min-w-0"
                  [value]="travelPassengers()"
                  (input)="travelPassengers.set($any($event.target).value)"
                />
              </div>

              <div class="sm:col-span-12">
                <button
                  aioBtn
                  type="submit"
                  class="min-h-11 w-full gap-2 sm:w-auto"
                  [disabled]="
                    searching() ||
                    !travelOrigin().trim() ||
                    !travelDest().trim()
                  "
                >
                  @if (searching()) {
                    <aio-spinner size="sm" />
                  } @else {
                    <aio-icon name="lucideSearch" size="sm" />
                  }
                  <span>{{ 'جست‌وجو' | aioTranslate }}</span>
                </button>
              </div>
            </form>
          }

          @if (searching() && travelDays().length === 0) {
            <div class="flex justify-center py-8"><aio-spinner /></div>
          }

          @if (travelRange(); as range) {
            <div
              class="flex min-w-0 flex-wrap items-center gap-2 text-sm"
              data-testid="noche-travel-range"
            >
              <span class="font-medium">
                {{ range.originName }} ← {{ range.destinationName }}
              </span>
              <span class="text-muted-foreground">
                {{ range.days.length.toLocaleString('fa-IR') }}
                {{ 'روز' | aioTranslate }}
              </span>
              @if (range.lowestPriceToman && range.cheapestDate) {
                <span aioBadge variant="secondary">
                  {{ 'ارزان‌ترین:' | aioTranslate }}
                  {{ formatToman(range.lowestPriceToman) }}
                  {{ dayLabel(range.cheapestDate) }}
                </span>
              }
              @if (searching()) {
                <aio-spinner size="sm" />
              }
            </div>
            @for (warning of range.warnings; track warning) {
              <p
                class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
              >
                {{ warning }}
              </p>
            }
          }

          @for (result of travelDays(); track result.query.date) {
            <section
              class="min-w-0 space-y-3"
              data-testid="noche-travel-day"
              [class]="
                isCheapestDay(result)
                  ? 'rounded-2xl p-2 ring-2 ring-primary/40'
                  : ''
              "
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  @if (travelRange()) {
                    <h3 class="font-semibold">
                      {{ dayLabel(result.query.date) }}
                    </h3>
                  } @else {
                    <span class="font-medium">
                      {{ result.originName }} ← {{ result.destinationName }}
                    </span>
                    <span class="text-muted-foreground">{{
                      result.jalaliDate
                    }}</span>
                  }
                  @if (result.lowestPriceToman) {
                    <span aioBadge variant="secondary">
                      {{ 'شروع از:' | aioTranslate }}
                      {{ formatToman(result.lowestPriceToman) }}
                    </span>
                  }
                  @if (isCheapestDay(result)) {
                    <span aioBadge data-testid="noche-travel-cheapest">
                      {{ 'ارزان‌ترین روز' | aioTranslate }}
                    </span>
                  }
                  @if (searching() && !travelRange()) {
                    <aio-spinner size="sm" />
                  }
                </div>

                <button
                  aioBtn
                  type="button"
                  variant="outline"
                  [class]="secondaryBtn"
                  [disabled]="pinning()"
                  (click)="pinTravel(result)"
                >
                  <aio-icon name="lucidePin" size="sm" />
                  <span>{{ 'پین در رصدهای من' | aioTranslate }}</span>
                </button>
              </div>

              @for (warning of result.warnings; track warning) {
                <p
                  class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
                >
                  {{ warning }}
                </p>
              }

              @if (result.items.length === 0) {
                <p class="text-sm text-muted-foreground">
                  {{
                    'در این روز بلیطی پیدا نشد؛ می‌توانید این مسیر را پین کنید تا در داشبورد رصد بماند.'
                      | aioTranslate
                  }}
                </p>
              } @else {
                <div class="grid min-w-0 gap-3 sm:grid-cols-2">
                  @for (item of result.items; track item.id) {
                    <article
                      class="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-sm"
                    >
                      <div
                        class="flex min-w-0 items-start justify-between gap-2"
                      >
                        <div class="min-w-0 space-y-1">
                          <h3 class="text-sm font-semibold break-words">
                            {{ item.carrier }}
                          </h3>
                          <p class="text-xs text-muted-foreground break-words">
                            {{ item.title }}
                          </p>
                        </div>
                        <div class="shrink-0 text-end">
                          @if (item.departureTime) {
                            <p class="text-lg font-bold">
                              {{ item.departureTime }}
                            </p>
                          }
                          @if (item.seatsLeft) {
                            <p class="text-xs text-muted-foreground">
                              {{ item.seatsLeft.toLocaleString('fa-IR') }}
                              {{ 'صندلی' | aioTranslate }}
                            </p>
                          }
                        </div>
                      </div>

                      <p class="text-base font-bold text-primary">
                        {{ formatToman(item.priceToman) }}
                      </p>

                      <div class="grid gap-2">
                        @if (canPreview(item.url)) {
                          <button
                            aioBtn
                            type="button"
                            class="min-h-11 w-full gap-2 text-xs"
                            (click)="openPreview(item.title, item.url)"
                          >
                            <aio-icon name="lucideEye" size="sm" />
                            <span>{{ 'خرید در علی‌بابا' | aioTranslate }}</span>
                          </button>
                        } @else {
                          <a
                            aioBtn
                            class="min-h-11 w-full gap-2 text-xs"
                            [href]="item.url"
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <span>{{ 'خرید در علی‌بابا' | aioTranslate }}</span>
                            <aio-icon name="lucideExternalLink" size="sm" />
                          </a>
                        }
                      </div>
                    </article>
                  }
                </div>
              }
            </section>
          }
        } @else if (activeTab() === 'divar') {
          <customer-noche-divar
            [showDetails]="showDetails()"
            [request]="divarRequest()"
            (pinned)="watches.reload()"
            (searched)="refreshSuggestions()"
            (preview)="openPreview($event.title, $event.url)"
          />
        } @else {
          <customer-noche-prices
            [highlight]="priceHighlight()"
            [reloadKey]="pricesReloadKey()"
            (preview)="openPreview($event.title, $event.url)"
          />
        }

        @if (
          (activeTab() === 'shopping' || activeTab() === 'travel') &&
          !shownResult() &&
          !searching() &&
          !showDetails()
        ) {
          <p class="py-4 text-center text-sm text-muted-foreground">
            {{
              'هنوز جست‌وجویی نکردی. بالا بنویس چی لازم داری، یا «جزئیات جست‌وجو» رو باز کن.'
                | aioTranslate
            }}
          </p>
        }
      </section>

      <!-- Watch cards dashboard ("رصدهای من") -->
      <section class="min-w-0 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <h2 class="text-lg font-semibold">
              {{ 'رصدهای من' | aioTranslate }}
            </h2>
            <p class="text-xs text-muted-foreground">
              {{
                'هشدار افت قیمت یا باز شدن بلیط به‌صورت پیش‌فرض خاموش است و فقط با روشن کردن «خبرم کن» ارسال می‌شود.'
                  | aioTranslate
              }}
            </p>
          </div>
          <span aioBadge variant="outline">
            {{ watchList().length.toLocaleString('fa-IR') }}
            {{ 'کارت فعال' | aioTranslate }}
          </span>
        </div>

        @if (watches.isLoading() && watchList().length === 0) {
          <div class="flex justify-center py-10">
            <aio-spinner />
          </div>
        } @else if (watchList().length === 0) {
          <section
            aioCard
            class="flex flex-col items-center gap-2 p-8 text-center"
          >
            <aio-icon
              name="lucidePin"
              size="lg"
              class="text-muted-foreground"
            />
            <h3 class="text-sm font-semibold">
              {{ 'هنوز کارت رصدی پین نکرده‌اید' | aioTranslate }}
            </h3>
            <p class="max-w-md text-xs text-muted-foreground">
              {{
                'بالا یک کالا یا بلیط جست‌وجو کنید و روی «پین در رصدهای من» بزنید، یا از دستیار نوچه بخواهید آن را پین کند.'
                  | aioTranslate
              }}
            </p>
          </section>
        } @else {
          <div class="grid min-w-0 gap-4 md:grid-cols-2">
            @for (watch of watchList(); track watch.id) {
              <article
                aioCard
                class="flex min-w-0 flex-col justify-between gap-4 p-4"
              >
                <div class="min-w-0 space-y-3">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 space-y-1">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span aioBadge variant="secondary">
                          {{ watchLabels[watch.domain] | aioTranslate }}
                        </span>
                        @if (
                          watch.lowestPriceToman !== null &&
                          watch.previousLowestPriceToman !== null &&
                          watch.lowestPriceToman <
                            watch.previousLowestPriceToman
                        ) {
                          <span aioBadge variant="default">
                            {{ 'کاهش قیمت' | aioTranslate }}
                          </span>
                        }
                      </div>
                      <h3 class="text-base leading-6 font-semibold break-words">
                        {{ watch.title }}
                      </h3>
                    </div>

                    <div class="flex shrink-0 items-center gap-1.5">
                      <button
                        aioBtn
                        type="button"
                        variant="outline"
                        size="icon"
                        class="text-primary"
                        [attr.aria-label]="'به‌روزرسانی' | aioTranslate"
                        [title]="'به‌روزرسانی' | aioTranslate"
                        [disabled]="busyWatchId() === watch.id"
                        (click)="refreshWatch(watch.id)"
                      >
                        <aio-icon name="lucideRefreshCw" size="sm" />
                      </button>
                      <button
                        aioBtn
                        type="button"
                        variant="outline"
                        size="icon"
                        class="border-destructive/40 text-destructive hover:bg-destructive/10"
                        [attr.aria-label]="'حذف کارت رصد' | aioTranslate"
                        [title]="'حذف کارت رصد' | aioTranslate"
                        [disabled]="busyWatchId() === watch.id"
                        (click)="deleteWatch(watch.id)"
                      >
                        <aio-icon name="lucideTrash2" size="sm" />
                      </button>
                    </div>
                  </div>

                  <div
                    class="flex flex-wrap items-baseline justify-between gap-2"
                  >
                    @if (watch.lowestPriceToman !== null) {
                      <span class="text-lg font-bold text-primary">
                        {{ formatToman(watch.lowestPriceToman) }}
                      </span>
                    } @else if (
                      watch.domain === 'divar' && watch.resultCount > 0
                    ) {
                      <span class="text-sm text-muted-foreground">
                        {{ 'قیمت عددی مشخص نیست' | aioTranslate }}
                      </span>
                    } @else {
                      <span class="text-sm text-muted-foreground">
                        {{ 'موجود نیست / در انتظار بررسی' | aioTranslate }}
                      </span>
                    }
                    <span class="text-xs text-muted-foreground">
                      {{ watch.resultCount.toLocaleString('fa-IR') }}
                      {{ 'گزینه' | aioTranslate }}
                      @if (watch.lastCheckedAt) {
                        ، {{ 'بررسی:' | aioTranslate }}
                        {{ formatCheckedAt(watch.lastCheckedAt) }}
                      }
                    </span>
                  </div>

                  @if (watch.lastError) {
                    <p
                      class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
                    >
                      {{ watch.lastError }}
                    </p>
                  }

                  @if (watch.topItems.length > 0) {
                    <ul class="space-y-1 border-t border-border/60 pt-2">
                      @for (
                        item of watch.topItems.slice(0, 3);
                        track item.url + item.title
                      ) {
                        <li class="flex min-w-0 items-center gap-2 text-xs">
                          <button
                            type="button"
                            class="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 text-start text-primary underline-offset-4 hover:underline"
                            (click)="openItem(item.title, item.url)"
                          >
                            <aio-icon
                              [name]="
                                canPreview(item.url)
                                  ? 'lucideEye'
                                  : 'lucideExternalLink'
                              "
                              size="xs"
                              class="shrink-0"
                            />
                            <span class="truncate">{{ item.title }}</span>
                          </button>
                          <span
                            class="max-w-[45%] shrink-0 truncate font-medium"
                          >
                            {{
                              item.priceToman > 0
                                ? formatToman(item.priceToman)
                                : (item.meta ?? '—')
                            }}
                          </span>
                        </li>
                      }
                    </ul>
                  }
                </div>

                <!-- Explicit opt-in "خبرم کن" & refresh interval controls -->
                <div class="space-y-2.5 border-t border-border/60 pt-3">
                  <div class="flex items-center justify-between gap-3">
                    <div class="flex min-w-0 items-center gap-2 text-xs">
                      <aio-icon
                        [name]="
                          watch.notifyOnChange ? 'lucideBell' : 'lucideBellOff'
                        "
                        size="sm"
                        [class]="
                          watch.notifyOnChange
                            ? 'shrink-0 text-primary'
                            : 'shrink-0 text-muted-foreground'
                        "
                      />
                      <span class="font-medium">{{
                        watchNotifyLabels[watch.domain] | aioTranslate
                      }}</span>
                    </div>
                    <aio-switch
                      [checked]="watch.notifyOnChange"
                      [disabled]="busyWatchId() === watch.id"
                      [aria-label]="'خبرم کن' | aioTranslate"
                      (checkedChange)="toggleNotify(watch, $event)"
                    />
                  </div>

                  <div
                    class="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div class="flex min-w-0 items-center gap-2">
                      <aio-icon
                        name="lucideClock"
                        size="sm"
                        class="shrink-0 text-muted-foreground"
                      />
                      <label
                        [attr.for]="'watch-interval-' + watch.id"
                        class="font-medium"
                      >
                        {{ 'بازهٔ به‌روزرسانی' | aioTranslate }}
                      </label>
                      <span class="text-muted-foreground">
                        ({{
                          formatRefreshInterval(watch.refreshIntervalMinutes)
                        }})
                      </span>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <input
                        aioInput
                        [id]="'watch-interval-' + watch.id"
                        type="number"
                        inputmode="numeric"
                        [min]="minRefreshMinutes"
                        [max]="maxRefreshMinutes"
                        class="min-h-11 w-20 text-center text-xs"
                        [attr.aria-label]="
                          'بازهٔ به‌روزرسانی به دقیقه' | aioTranslate
                        "
                        [value]="intervalDraftValue(watch)"
                        (input)="
                          setIntervalDraft(watch.id, $any($event.target).value)
                        "
                      />
                      <span class="text-muted-foreground">{{
                        'دقیقه' | aioTranslate
                      }}</span>
                      <button
                        aioBtn
                        type="button"
                        variant="outline"
                        [class]="secondaryBtn + ' text-xs'"
                        [disabled]="busyWatchId() === watch.id"
                        (click)="saveRefreshInterval(watch)"
                      >
                        {{ 'ذخیره' | aioTranslate }}
                      </button>
                    </div>
                  </div>

                  @if (watch.notifyOnChange) {
                    <div class="flex min-w-0 items-center gap-2">
                      <input
                        aioInput
                        type="number"
                        inputmode="numeric"
                        min="0"
                        class="min-h-11 min-w-0 flex-1 text-xs"
                        [attr.aria-label]="'قیمت هدف به تومان' | aioTranslate"
                        [value]="targetDraftValue(watch)"
                        (input)="
                          setTargetDraft(watch.id, $any($event.target).value)
                        "
                        placeholder="قیمت هدف به تومان (اختیاری)"
                      />
                      <button
                        aioBtn
                        type="button"
                        variant="outline"
                        [class]="secondaryBtn + ' text-xs'"
                        [disabled]="busyWatchId() === watch.id"
                        (click)="saveTargetPrice(watch)"
                      >
                        {{ 'ذخیره' | aioTranslate }}
                      </button>
                    </div>
                  }
                </div>
              </article>
            }
          </div>
        }
      </section>

      <customer-noche-preview
        [(open)]="previewOpen"
        [target]="previewTarget()"
      />
    </div>
  `,
})
export class NochePage {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly assistant = inject(AssistantStore);
  /** Kept while the user visits other tabs (PG-051). */
  private readonly session = inject(NocheSession).for(
    inject(AuthStore).user()?.id,
  );

  protected readonly maxPrompt = MAX_PROMPT;
  protected readonly minRefreshMinutes = MIN_NOCHE_REFRESH_MINUTES;
  protected readonly maxRefreshMinutes = MAX_NOCHE_REFRESH_MINUTES;
  protected readonly secondaryBtn = SECONDARY_BTN;
  protected readonly tabs = TABS;
  protected readonly watchLabels = WATCH_LABELS;
  protected readonly watchNotifyLabels = WATCH_NOTIFY_LABELS;

  protected readonly activeTab = this.session.activeTab;
  protected readonly searching = signal(false);
  protected readonly pinning = signal(false);
  protected readonly busyWatchId = signal<string | null>(null);
  protected readonly showDetails = this.session.showDetails;

  // AI step state
  protected readonly prompt = this.session.prompt;
  protected readonly thinking = signal(false);
  /** The request so far, including answers to Noocheh's questions. */
  private readonly conversation = this.session.conversation;
  protected readonly question = this.session.question;
  protected readonly answer = this.session.answer;
  protected readonly understood = this.session.understood;
  protected readonly notice = this.session.notice;

  // Shopping form state
  protected readonly shopQuery = this.session.shopQuery;
  protected readonly shopMaxBudget = this.session.shopMaxBudget;
  protected readonly shopSource = this.session.shopSource;
  protected readonly shopSort = this.session.shopSort;
  protected readonly shoppingResult = this.session.shoppingResult;
  protected readonly brokenImages = signal<ReadonlySet<string>>(new Set());

  // Travel form state
  protected readonly travelMode = this.session.travelMode;
  protected readonly travelOrigin = this.session.travelOrigin;
  protected readonly travelDest = this.session.travelDest;
  protected readonly travelDate = this.session.travelDate;
  protected readonly travelPassengers = this.session.travelPassengers;
  protected readonly travelResult = this.session.travelResult;
  /** Last day when several days are searched at once (PG-049); empty for one day. */
  protected readonly travelDateTo = this.session.travelDateTo;
  protected readonly travelRange = this.session.travelRange;
  /** The one-day result, or every day of a range search, in date order. */
  protected readonly travelDays = computed<NocheTravelResult[]>(() => {
    const range = this.travelRange();
    if (range) return range.days;
    const single = this.travelResult();
    return single ? [single] : [];
  });

  // Divar and price panels (PG-047)
  protected readonly divarRequest = this.session.divarRequest;
  protected readonly priceHighlight = this.session.priceHighlight;
  protected readonly pricesReloadKey = signal(0);

  protected readonly shownResult = computed(() =>
    this.activeTab() === 'shopping'
      ? this.shoppingResult()
      : (this.travelRange() ?? this.travelResult()),
  );

  // In-app store preview (bottom sheet on phones, modal on larger screens)
  protected readonly previewOpen = signal(false);
  protected readonly previewTarget = signal<NochePreviewTarget | null>(null);

  // Per-watch target price and refresh interval draft values
  protected readonly targetDrafts = signal<Record<string, string>>({});
  protected readonly intervalDrafts = signal<Record<string, string>>({});

  protected readonly watches = httpResource<NocheWatchDto[]>(
    () => `${this.api}/noche/watches`,
  );
  protected readonly watchList = computed(() =>
    this.watches.hasValue() ? this.watches.value() : [],
  );

  // Personal suggestions (PG-050): built on the server from this user's saved searches.
  protected readonly suggestionsRes = httpResource<NocheSuggestionsResult>(
    () => `${this.api}/noche/suggestions`,
  );
  protected readonly suggestions = computed(() =>
    this.suggestionsRes.hasValue()
      ? this.suggestionsRes.value().suggestions
      : [],
  );
  protected readonly historyCount = computed(() =>
    this.suggestionsRes.hasValue()
      ? this.suggestionsRes.value().historyCount
      : 0,
  );
  protected readonly confirmClear = signal(false);
  protected readonly clearing = signal(false);

  protected openAssistant(): void {
    this.assistant.ask(
      'سلام نوچه! می‌خوام برام یه خرید، بلیط یا آگهی دیوار رو بگردی.',
    );
  }

  protected useSuggestion(text: string): void {
    this.prompt.set(text);
    void this.askNoocheh();
  }

  /** A finished search changes the history, so the suggestions are asked for again. */
  protected refreshSuggestions(): void {
    this.suggestionsRes.reload();
  }

  protected async clearHistory(): Promise<void> {
    this.clearing.set(true);
    try {
      await firstValueFrom(this.http.delete(`${this.api}/noche/history`));
      this.confirmClear.set(false);
      this.suggestionsRes.reload();
      aioToast.success('سابقهٔ جست‌وجوهای نوچه پاک شد.');
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'پاک کردن سابقه انجام نشد.'));
    } finally {
      this.clearing.set(false);
    }
  }

  protected submitOnEnter(event: Event): void {
    const key = event as KeyboardEvent;
    if (key.shiftKey || key.isComposing) return;
    event.preventDefault();
    void this.askNoocheh();
  }

  /** Sends the plain request to Noocheh's AI step; never straight to a store. */
  protected async askNoocheh(event?: Event): Promise<void> {
    event?.preventDefault();
    const text = this.prompt().trim();
    if (!text || this.thinking()) return;
    this.conversation.set(text);
    await this.understand(text);
  }

  protected async answerQuestion(event: Event): Promise<void> {
    event.preventDefault();
    const reply = this.answer().trim();
    const asked = this.question();
    if (!reply || !asked || this.thinking()) return;
    const combined =
      `${this.conversation()}\nسؤال نوچه: ${asked}\nجواب من: ${reply}`.slice(
        -MAX_PROMPT,
      );
    this.conversation.set(combined);
    await this.understand(combined);
  }

  protected resetConversation(): void {
    this.question.set(null);
    this.answer.set('');
    this.conversation.set('');
    this.notice.set(null);
  }

  private async understand(text: string): Promise<void> {
    this.thinking.set(true);
    this.notice.set(null);
    try {
      const result = await firstValueFrom(
        this.http.post<NocheUnderstanding>(`${this.api}/noche/understand`, {
          text,
          domain: this.activeTab(),
        }),
      );
      await this.apply(result);
    } catch (error) {
      aioToast.error(
        apiErrorMessage(
          error,
          'نوچه الان نتونست درخواستت رو بفهمه؛ از «جزئیات جست‌وجو» دستی بگرد.',
        ),
      );
    } finally {
      this.thinking.set(false);
    }
  }

  private async apply(result: NocheUnderstanding): Promise<void> {
    switch (result.kind) {
      case 'clarify':
        if (result.domain) this.activeTab.set(result.domain);
        this.question.set(result.question);
        this.answer.set('');
        return;
      case 'unsupported':
        this.question.set(null);
        this.notice.set(result.message);
        return;
      case 'shopping':
        this.question.set(null);
        this.answer.set('');
        this.understood.set(result.summary);
        this.fillShopping(result.shopping);
        this.activeTab.set('shopping');
        await this.searchShopping();
        return;
      case 'travel': {
        this.question.set(null);
        this.answer.set('');
        this.understood.set(result.summary);
        const travel = result.travel;
        this.travelMode.set(travel.mode);
        this.travelOrigin.set(travel.origin);
        this.travelDest.set(travel.destination);
        this.travelDate.set(travel.date);
        this.travelDateTo.set(result.dateTo ?? '');
        this.travelPassengers.set(String(travel.passengers ?? 1));
        if (result.note)
          this.understood.set(`${result.summary} (${result.note})`);
        this.activeTab.set('travel');
        await this.searchTravel();
        return;
      }
      case 'divar':
        this.question.set(null);
        this.answer.set('');
        this.understood.set(result.summary);
        this.divarRequest.set({
          query: result.divar,
          seq: ++this.session.requestSeq,
        });
        this.activeTab.set('divar');
        return;
      case 'prices':
        this.question.set(null);
        this.answer.set('');
        this.understood.set(result.summary);
        this.priceHighlight.set(result.ids?.length ? [...result.ids] : null);
        this.pricesReloadKey.update((k) => k + 1);
        this.activeTab.set('prices');
        this.refreshSuggestions();
        return;
    }
  }

  private fillShopping(query: NocheShoppingQuery): void {
    this.shopQuery.set(query.query);
    this.shopMaxBudget.set(
      query.maxPriceToman ? String(query.maxPriceToman) : '',
    );
    this.shopSort.set(query.sort ?? 'relevance');
  }

  protected async runShoppingSearch(event: Event): Promise<void> {
    event.preventDefault();
    this.understood.set(null);
    await this.searchShopping();
  }

  private async searchShopping(): Promise<void> {
    const query = this.shopQuery().trim();
    if (!query) return;

    this.searching.set(true);
    try {
      const budget = Number(this.shopMaxBudget());
      const source = this.shopSource();
      const body = {
        query,
        ...(Number.isFinite(budget) && budget > 0
          ? { maxPriceToman: Math.round(budget) }
          : {}),
        ...(source !== 'all' ? { sources: [source] } : {}),
        sort: this.shopSort(),
      };
      const result = await firstValueFrom(
        this.http.post<NocheShoppingResult>(
          `${this.api}/noche/search/shopping`,
          body,
        ),
      );
      this.brokenImages.set(new Set());
      this.shoppingResult.set(result);
      this.refreshSuggestions();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'جست‌وجوی خرید با خطا مواجه شد.'));
    } finally {
      this.searching.set(false);
    }
  }

  protected async runTravelSearch(event: Event): Promise<void> {
    event.preventDefault();
    this.understood.set(null);
    await this.searchTravel();
  }

  private async searchTravel(): Promise<void> {
    const origin = this.travelOrigin().trim();
    const destination = this.travelDest().trim();
    if (!origin || !destination) return;

    this.searching.set(true);
    try {
      const pax = Math.min(
        Math.max(Number(this.travelPassengers()) || 1, 1),
        9,
      );
      const body = {
        mode: this.travelMode(),
        origin,
        destination,
        date: this.travelDate(),
        passengers: pax,
      };
      const dateTo = this.travelDateTo();
      if (dateTo && dateTo !== body.date) {
        const range = await firstValueFrom(
          this.http.post<NocheTravelRangeResult>(
            `${this.api}/noche/search/travel/range`,
            { ...body, dateTo },
          ),
        );
        this.travelRange.set(range);
        this.travelResult.set(null);
        this.refreshSuggestions();
        return;
      }
      const result = await firstValueFrom(
        this.http.post<NocheTravelResult>(
          `${this.api}/noche/search/travel`,
          body,
        ),
      );
      this.travelRange.set(null);
      this.travelResult.set(result);
      this.refreshSuggestions();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'جست‌وجوی بلیط با خطا مواجه شد.'));
    } finally {
      this.searching.set(false);
    }
  }

  /** Highlights the cheapest day when several days were searched. */
  protected isCheapestDay(day: NocheTravelResult): boolean {
    const range = this.travelRange();
    return (
      !!range && range.days.length > 1 && range.cheapestDate === day.query.date
    );
  }

  /** «سه‌شنبه ۲۰ آذر» for a YYYY-MM-DD day. */
  protected dayLabel(iso: string): string {
    return DAY_LABEL.format(new Date(`${iso}T12:00:00+03:30`));
  }

  protected markImageBroken(id: string): void {
    this.brokenImages.update((ids) => new Set(ids).add(id));
  }

  protected canPreview(url: string): boolean {
    return previewableUrl(url) !== null;
  }

  /** Opens the store page inside the app, only on the user's request. */
  protected openPreview(title: string, url: string): void {
    if (!previewableUrl(url)) return;
    this.previewTarget.set({ title, url });
    this.previewOpen.set(true);
  }

  protected openItem(title: string, url: string): void {
    if (previewableUrl(url)) {
      this.openPreview(title, url);
      return;
    }
    globalThis.open?.(url, '_blank', 'noopener,noreferrer');
  }

  protected async pinShopping(result: NocheShoppingResult): Promise<void> {
    this.pinning.set(true);
    try {
      await firstValueFrom(
        this.http.post<NocheWatchDto>(`${this.api}/noche/watches`, {
          domain: 'shopping',
          shopping: result.query,
          // Strictly OFF by default until user explicitly turns on "خبرم کن"
          notifyOnChange: false,
        }),
      );
      aioToast.success('در داشبورد «رصدهای من» پین شد (هشدار خاموش است).');
      this.watches.reload();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'پین کردن کارت رصد ناموفق بود.'));
    } finally {
      this.pinning.set(false);
    }
  }

  protected async pinTravel(result: NocheTravelResult): Promise<void> {
    this.pinning.set(true);
    try {
      await firstValueFrom(
        this.http.post<NocheWatchDto>(`${this.api}/noche/watches`, {
          domain: 'travel',
          travel: result.query,
          notifyOnChange: false,
        }),
      );
      aioToast.success('در داشبورد «رصدهای من» پین شد (هشدار خاموش است).');
      this.watches.reload();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'پین کردن کارت رصد ناموفق بود.'));
    } finally {
      this.pinning.set(false);
    }
  }

  protected async toggleNotify(
    watch: NocheWatchDto,
    enabled: boolean,
  ): Promise<void> {
    this.busyWatchId.set(watch.id);
    try {
      await firstValueFrom(
        this.http.patch<NocheWatchDto>(
          `${this.api}/noche/watches/${watch.id}`,
          { notifyOnChange: enabled },
        ),
      );
      aioToast.success(
        enabled
          ? 'هشدار «خبرم کن» برای این کارت فعال شد.'
          : 'هشدار این کارت خاموش شد.',
      );
      this.watches.reload();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'تغییر وضعیت هشدار ناموفق بود.'));
    } finally {
      this.busyWatchId.set(null);
    }
  }

  protected targetDraftValue(watch: NocheWatchDto): string {
    const draft = this.targetDrafts()[watch.id];
    if (draft !== undefined) return draft;
    return watch.targetPriceToman !== null
      ? String(watch.targetPriceToman)
      : '';
  }

  protected setTargetDraft(watchId: string, value: string): void {
    this.targetDrafts.update((curr) => ({ ...curr, [watchId]: value }));
  }

  protected async saveTargetPrice(watch: NocheWatchDto): Promise<void> {
    this.busyWatchId.set(watch.id);
    try {
      const raw = this.targetDrafts()[watch.id]?.trim() ?? '';
      const parsed = raw ? Math.round(Number(raw)) : null;
      const targetPriceToman =
        parsed !== null && Number.isFinite(parsed) && parsed > 0
          ? parsed
          : null;
      await firstValueFrom(
        this.http.patch<NocheWatchDto>(
          `${this.api}/noche/watches/${watch.id}`,
          { targetPriceToman },
        ),
      );
      aioToast.success('قیمت هدف ذخیره شد.');
      this.watches.reload();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'ذخیره قیمت هدف ناموفق بود.'));
    } finally {
      this.busyWatchId.set(null);
    }
  }

  protected async refreshWatch(id: string): Promise<void> {
    this.busyWatchId.set(id);
    try {
      await firstValueFrom(
        this.http.post<NocheWatchDto>(
          `${this.api}/noche/watches/${id}/refresh`,
          {},
        ),
      );
      aioToast.success('کارت رصد به‌روزرسانی شد.');
      this.watches.reload();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'به‌روزرسانی ناموفق بود.'));
    } finally {
      this.busyWatchId.set(null);
    }
  }

  protected async deleteWatch(id: string): Promise<void> {
    this.busyWatchId.set(id);
    try {
      await firstValueFrom(
        this.http.delete<{ ok: true }>(`${this.api}/noche/watches/${id}`),
      );
      aioToast.success('کارت رصد حذف شد.');
      this.watches.reload();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'حذف کارت رصد ناموفق بود.'));
    } finally {
      this.busyWatchId.set(null);
    }
  }

  protected intervalDraftValue(watch: NocheWatchDto): string {
    const draft = this.intervalDrafts()[watch.id];
    if (draft !== undefined) return draft;
    return String(watch.refreshIntervalMinutes);
  }

  protected setIntervalDraft(watchId: string, value: string): void {
    this.intervalDrafts.update((curr) => ({ ...curr, [watchId]: value }));
  }

  protected async saveRefreshInterval(watch: NocheWatchDto): Promise<void> {
    const raw = this.intervalDraftValue(watch)
      .trim()
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    const parsed = Number(raw);
    if (
      !raw ||
      !Number.isFinite(parsed) ||
      !Number.isInteger(parsed) ||
      parsed < MIN_NOCHE_REFRESH_MINUTES
    ) {
      aioToast.error('حداقل بازهٔ به‌روزرسانی ۵ دقیقه است.');
      return;
    }
    if (parsed > MAX_NOCHE_REFRESH_MINUTES) {
      aioToast.error('حداکثر بازهٔ به‌روزرسانی ۱۴۴۰ دقیقه (۲۴ ساعت) است.');
      return;
    }

    this.busyWatchId.set(watch.id);
    try {
      await firstValueFrom(
        this.http.patch<NocheWatchDto>(
          `${this.api}/noche/watches/${watch.id}`,
          { refreshIntervalMinutes: parsed },
        ),
      );
      this.intervalDrafts.update((curr) => {
        const next = { ...curr };
        delete next[watch.id];
        return next;
      });
      aioToast.success(
        `بازهٔ به‌روزرسانی به ${this.formatRefreshInterval(parsed)} تغییر کرد.`,
      );
      this.watches.reload();
    } catch (error) {
      aioToast.error(
        apiErrorMessage(error, 'ذخیرهٔ بازهٔ به‌روزرسانی ناموفق بود.'),
      );
    } finally {
      this.busyWatchId.set(null);
    }
  }

  protected formatRefreshInterval(minutes: number): string {
    const safe = Math.max(MIN_NOCHE_REFRESH_MINUTES, Math.round(minutes));
    if (safe < 60) return `هر ${safe.toLocaleString('fa-IR')} دقیقه`;
    const hours = Math.floor(safe / 60);
    const rem = safe % 60;
    if (rem === 0) return `هر ${hours.toLocaleString('fa-IR')} ساعت`;
    return `هر ${hours.toLocaleString('fa-IR')} ساعت و ${rem.toLocaleString('fa-IR')} دقیقه`;
  }

  protected formatToman(amount: number): string {
    return `${amount.toLocaleString('fa-IR')} تومان`;
  }

  protected formatCheckedAt(iso: string): string {
    try {
      return new Intl.DateTimeFormat('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Tehran',
      }).format(new Date(iso));
    } catch {
      return '';
    }
  }
}
