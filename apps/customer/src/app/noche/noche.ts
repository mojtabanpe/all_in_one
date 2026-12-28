import { NgTemplateOutlet } from '@angular/common';
import {
  HttpClient,
  HttpErrorResponse,
  httpResource,
} from '@angular/common/http';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  lucideBedDouble,
  lucideBell,
  lucideBellOff,
  lucideChevronDown,
  lucideClock,
  lucideCloudSun,
  lucideCoins,
  lucideCompass,
  lucideExternalLink,
  lucideEye,
  lucideImageOff,
  lucideLock,
  lucideMessageCircleQuestion,
  lucidePin,
  lucidePlane,
  lucideRefreshCw,
  lucideSearch,
  lucideSend,
  lucideShoppingBag,
  lucideSlidersHorizontal,
  lucideSparkles,
  lucideStar,
  lucideTrash2,
  lucideWandSparkles,
  lucideX,
} from '@ng-icons/lucide';
import {
  MAX_NOCHE_DIVAR_PRICE_TOMAN,
  MAX_NOCHE_PRICE_TOMAN,
  MAX_NOCHE_REFRESH_MINUTES,
  MIN_NOCHE_REFRESH_MINUTES,
  NOCHE_STAY_SOURCES,
  type CreateNocheWatchInput,
  type NocheDivarCategory,
  type NocheDivarQuery,
  type NocheDivarResult,
  type NocheDomain,
  type NocheShoppingQuery,
  type NocheShoppingResult,
  type NocheShoppingSource,
  type NocheStaySource,
  type NocheStaysQuery,
  type NocheStaysResult,
  type NocheSuggestion,
  type NocheSuggestionsResult,
  type NocheTravelQuery,
  type NocheTravelRangeResult,
  type NocheTravelResult,
  type NocheUnderstanding,
  type NocheWatchDto,
  type NocheWeatherResult,
} from '@all-in-one/shared/schemas';
import {
  AioButton,
  AioCard,
  AioCheckbox,
  AioDateInput,
  AioIcon,
  AioInput,
  AioLabel,
  AioNativeSelect,
  AioNativeSelectOption,
  AioPopoverDirectives,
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
  aiUpgradeReason,
  AssistantStore,
  AuthStore,
} from '@all-in-one/web/shared';
import {
  catalogItems,
  DIVAR_CATEGORY_LABELS,
  NOCHE_SEARCH_SOURCES,
  NOCHE_SOURCE_LABELS,
  type NocheCatalogResult,
  type NocheSearchSource,
  type NocheTripResult,
} from './noche-search';
import { NocheSession } from './noche-session';
import { NocheAiLock, nocheAiAccess } from './noche-ai-lock';
import { AiPaywall } from '../billing/ai-paywall';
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

const TABS = [
  { id: 'shopping', label: 'جست‌وجو', icon: 'lucideShoppingBag' },
  { id: 'travel', label: 'بلیط و سفر', icon: 'lucidePlane' },
  { id: 'stays', label: 'اقامتگاه', icon: 'lucideBedDouble' },
  { id: 'prices', label: 'طلا و ارز', icon: 'lucideCoins' },
  { id: 'borderless', label: 'نوچه من', icon: 'lucideWandSparkles' },
] as const;

const STAY_SOURCE_LABELS: Record<NocheStaySource, string> = {
  jabama: 'جاباما',
  jajiga: 'جاجیگا',
};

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
    AioButton,
    AioCard,
    AioCheckbox,
    AioDateInput,
    AioIcon,
    AioInput,
    AioLabel,
    AioNativeSelect,
    AioNativeSelectOption,
    AioPopoverDirectives,
    AioSpinner,
    AioSwitch,
    AioTextarea,
    AioTranslate,
    NgTemplateOutlet,
    NochePreview,
    NochePricesPanel,
    NocheAiLock,
  ],
  providers: [
    provideIcons({
      lucideBedDouble,
      lucideBell,
      lucideBellOff,
      lucideChevronDown,
      lucideClock,
      lucideCloudSun,
      lucideCoins,
      lucideCompass,
      lucideExternalLink,
      lucideEye,
      lucideImageOff,
      lucideLock,
      lucideMessageCircleQuestion,
      lucidePin,
      lucidePlane,
      lucideRefreshCw,
      lucideSearch,
      lucideSend,
      lucideShoppingBag,
      lucideSlidersHorizontal,
      lucideSparkles,
      lucideStar,
      lucideTrash2,
      lucideWandSparkles,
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
            </div>
            <p class="text-sm text-muted-foreground">
              {{
                (canUseAi()
                  ? 'بگو چی می‌خوای؛ نوچه می‌فهمه، می‌گرده و ارزون‌ترین‌ها رو نشون می‌ده.'
                  : 'خرید، بلیط، آگهی دیوار و اقامتگاه را جست‌وجو کن.'
                ) | aioTranslate
              }}
            </p>
          </div>
        </div>

        <button
          aioBtn
          type="button"
          variant="outline"
          [class]="secondaryBtn"
          [disabled]="!billing.hasValue()"
          (click)="openAssistant()"
        >
          <aio-icon
            [name]="canUseAi() ? 'lucideSparkles' : 'lucideLock'"
            size="sm"
          />
          <span>{{ 'گفت‌وگو با نوچه' | aioTranslate }}</span>
        </button>
      </header>

      <!-- AI prompt: plain language in, Noocheh's own step builds the store query or asks one question. -->
      <section aioCard class="min-w-0 gap-3 p-4 sm:p-5">
        @if (canUseAi()) {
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
                'چه کالا، بلیط، اقامتگاه، آگهی دیوار، آب‌وهوا یا برنامهٔ سفری می‌خواهی؟'
                  | aioTranslate
              "
              [value]="prompt()"
              [disabled]="thinking()"
              (input)="prompt.set($any($event.target).value)"
              (keydown.enter)="submitOnEnter($event)"
            ></textarea>

            <div class="flex flex-wrap items-center justify-between gap-2">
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
        } @else {
          <h2 class="text-base font-semibold">
            {{ 'جست‌وجوی هوشمند' | aioTranslate }}
          </h2>
          <customer-noche-ai-lock [billing]="billing" />
        }
        <!-- Personal suggestions from this user's own searches only; none at all without history (PG-050). -->
        <div
          class="flex min-w-0 flex-wrap items-center gap-2"
          data-testid="noche-suggestions"
        >
          @for (suggestion of suggestions(); track suggestion.id) {
            @if (canUseAi() || suggestion.search) {
              <button
                type="button"
                class="min-h-11 max-w-full truncate rounded-full border border-border bg-muted/50 px-3 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                data-testid="noche-suggestion"
                [title]="suggestion.reason"
                [attr.aria-label]="
                  suggestion.text + ' (' + suggestion.reason + ')'
                "
                [disabled]="thinking()"
                (click)="useSuggestion(suggestion)"
              >
                {{ suggestion.text }}
              </button>
            }
          }
          @if (historyCount() > 0) {
            @if (confirmClear()) {
              <span class="text-xs text-muted-foreground">
                {{ 'سابقهٔ جست‌وجوهایت پاک شود؟' | aioTranslate }}
              </span>
              <button
                type="button"
                class="min-h-11 px-2 text-xs font-medium text-destructive"
                data-testid="noche-clear-history-yes"
                [disabled]="clearing()"
                (click)="clearHistory()"
              >
                {{ 'بله، پاک کن' | aioTranslate }}
              </button>
              <button
                type="button"
                class="min-h-11 px-2 text-xs text-muted-foreground"
                (click)="confirmClear.set(false)"
              >
                {{ 'نه' | aioTranslate }}
              </button>
            } @else {
              <button
                type="button"
                class="min-h-11 px-2 text-xs text-muted-foreground underline-offset-4 hover:underline"
                data-testid="noche-clear-history"
                (click)="confirmClear.set(true)"
              >
                {{ 'پاک کردن سابقه' | aioTranslate }}
              </button>
            }
          }
        </div>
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
                <aio-icon
                  [name]="
                    tab.id === 'borderless' && !canUseAi()
                      ? 'lucideLock'
                      : tab.icon
                  "
                  size="sm"
                />
                <span>{{ tab.label | aioTranslate }}</span>
              </button>
            }
          </div>

          <div class="flex flex-wrap items-center gap-2">
            @if (activeTab() === 'shopping') {
              <aio-popover align="start">
                <button
                  aioBtn
                  aioPopoverTrigger
                  type="button"
                  variant="outline"
                  [class]="secondaryBtn"
                  data-testid="noche-sources"
                >
                  <span class="text-muted-foreground">{{
                    'منابع:' | aioTranslate
                  }}</span>
                  <span class="max-w-40 truncate">{{
                    sourceSummary() | aioTranslate
                  }}</span>
                  <aio-icon name="lucideChevronDown" size="sm" />
                </button>
                <ng-template aioPopoverPortal>
                  <aio-popover-content
                    class="applet-noche w-52 max-w-[calc(100vw-2rem)] gap-0 rounded-2xl p-2 text-start"
                    [attr.aria-label]="'منابع جست‌وجو' | aioTranslate"
                  >
                    <label
                      aioLabel
                      for="noche-source-all"
                      class="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 transition-colors hover:bg-muted/60"
                    >
                      <aio-checkbox
                        inputId="noche-source-all"
                        [checked]="allSourcesSelected()"
                        (checkedChange)="toggleAllSources($event)"
                      />
                      {{ 'همهٔ منابع' | aioTranslate }}
                    </label>
                    <div class="my-1 border-t border-border/60"></div>
                    @for (source of sources; track source) {
                      <label
                        aioLabel
                        [attr.for]="'noche-source-' + source"
                        class="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 transition-colors hover:bg-muted/60"
                      >
                        <aio-checkbox
                          [inputId]="'noche-source-' + source"
                          [checked]="shopSources().includes(source)"
                          (checkedChange)="toggleSource(source, $event)"
                        />
                        {{ sourceLabels[source] | aioTranslate }}
                      </label>
                    }
                  </aio-popover-content>
                </ng-template>
              </aio-popover>
            }

            @if (activeTab() !== 'prices' && activeTab() !== 'borderless') {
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
                <span>{{
                  (canUseAi() ? 'جزئیات جست‌وجو' : 'جست‌وجوی دستی')
                    | aioTranslate
                }}</span>
                <aio-icon
                  name="lucideChevronDown"
                  size="sm"
                  class="transition-transform"
                  [class.rotate-180]="showDetails()"
                />
              </button>
            }
          </div>
        </div>

        @if (activeTab() === 'shopping') {
          @if (showDetails()) {
            <form
              id="noche-details"
              class="grid min-w-0 gap-3 rounded-2xl border border-border bg-muted/30 p-3.5 sm:grid-cols-12"
              (submit)="runShoppingSearch($event)"
            >
              @if (needsCatalogQuery()) {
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
              }
              @if (shopSources().includes('divar')) {
                <div class="min-w-0 space-y-1.5 sm:col-span-3">
                  <label aioLabel for="noche-divar-city">{{
                    'شهر دیوار' | aioTranslate
                  }}</label>
                  <input
                    aioInput
                    id="noche-divar-city"
                    class="min-h-11 w-full"
                    maxlength="60"
                    [value]="divarCity()"
                    (input)="divarCity.set($any($event.target).value)"
                  />
                </div>
                <div class="min-w-0 space-y-1.5 sm:col-span-4">
                  <label aioLabel for="noche-divar-category">{{
                    'دستهٔ دیوار' | aioTranslate
                  }}</label>
                  <aio-native-select
                    inputId="noche-divar-category"
                    [value]="divarCategory()"
                    (valueChange)="divarCategory.set($any($event))"
                  >
                    <option aioNativeSelectOption value="">
                      {{ 'همهٔ دسته‌ها' | aioTranslate }}
                    </option>
                    @for (category of divarCategories; track category) {
                      <option aioNativeSelectOption [value]="category">
                        {{ divarCategoryLabels[category] | aioTranslate }}
                      </option>
                    }
                  </aio-native-select>
                </div>
                <div class="min-w-0 space-y-1.5 sm:col-span-3">
                  <label aioLabel for="noche-divar-min">{{
                    'حداقل قیمت دیوار (تومان)' | aioTranslate
                  }}</label>
                  <input
                    aioInput
                    id="noche-divar-min"
                    type="number"
                    inputmode="numeric"
                    min="0"
                    class="min-h-11 w-full"
                    [value]="shopMinBudget()"
                    (input)="shopMinBudget.set($any($event.target).value)"
                  />
                </div>
                <div
                  class="flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-xl border px-3 py-2 sm:col-span-12"
                >
                  <label
                    for="noche-divar-personal"
                    class="min-w-0 text-sm leading-6"
                  >
                    <span class="font-medium">{{
                      'فقط آگهی‌های شخصی' | aioTranslate
                    }}</span>
                    <span class="block text-xs text-muted-foreground">{{
                      'بدون مشاور املاک، نمایشگاه و فروشگاه؛ با فیلتر خود دیوار'
                        | aioTranslate
                    }}</span>
                  </label>
                  <aio-switch
                    inputId="noche-divar-personal"
                    data-testid="noche-divar-personal"
                    switchClass="min-h-11 min-w-11 border-x-[6px] border-y-[12px] bg-clip-padding shadow-none"
                    [checked]="divarPersonalOnly()"
                    [aria-label]="'فقط آگهی‌های شخصی' | aioTranslate"
                    (checkedChange)="divarPersonalOnly.set($event)"
                  />
                </div>
              }
              @if (shopSources().includes('alibaba')) {
                <p class="text-sm font-medium sm:col-span-12">
                  {{ sourceLabels.alibaba | aioTranslate }}
                </p>
                <ng-container [ngTemplateOutlet]="travelFields" />
              }
              <div class="sm:col-span-12">
                <button
                  aioBtn
                  type="submit"
                  class="min-h-11 w-full gap-2 sm:w-auto"
                  [disabled]="searching() || thinking() || !canSearchCatalog()"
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

          @if (searching() && !catalogResult()) {
            <div class="flex justify-center py-8"><aio-spinner /></div>
          }

          @if (catalogResult(); as result) {
            <div class="min-w-0 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  <span class="font-medium break-words">
                    {{
                      result.query
                        ? '«' + result.query + '»'
                        : ('نتایج جست‌وجو' | aioTranslate)
                    }}
                  </span>
                  @if (result.searchedCatalog) {
                    <span class="text-muted-foreground">
                      {{ items().length.toLocaleString('fa-IR') }}
                      {{ 'گزینه' | aioTranslate }}
                    </span>
                  }
                  @if (searching()) {
                    <aio-spinner size="sm" />
                  }
                </div>

                <div class="flex flex-wrap gap-2">
                  @if (result.shopping; as shopping) {
                    <button
                      aioBtn
                      type="button"
                      variant="outline"
                      [class]="secondaryBtn"
                      [disabled]="pinning()"
                      (click)="pinShopping(shopping)"
                    >
                      <aio-icon name="lucidePin" size="sm" />
                      <span>{{ 'پین خرید در رصدهای من' | aioTranslate }}</span>
                    </button>
                  }
                  @if (result.divar; as divar) {
                    <button
                      aioBtn
                      type="button"
                      variant="outline"
                      [class]="secondaryBtn"
                      [disabled]="pinning()"
                      (click)="pinDivar(divar)"
                    >
                      <aio-icon name="lucidePin" size="sm" />
                      <span>{{ 'پین دیوار در رصدهای من' | aioTranslate }}</span>
                    </button>
                  }
                </div>
              </div>

              @if (result.divar; as divar) {
                <div
                  class="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
                  data-testid="noche-divar-personal-bar"
                >
                  <div
                    class="flex min-w-0 flex-wrap items-center gap-2 text-sm"
                  >
                    <span class="font-medium">{{
                      'فقط آگهی‌های شخصی' | aioTranslate
                    }}</span>
                    @switch (divar.personalFilter?.status) {
                      @case ('applied') {
                        <span
                          class="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary"
                          data-testid="noche-divar-personal-applied"
                          >{{ 'فیلتر خود دیوار اعمال شد' | aioTranslate }}</span
                        >
                      }
                      @case ('unsupported') {
                        <span
                          class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                          data-testid="noche-divar-personal-unsupported"
                          >{{
                            'این دسته در دیوار فیلتر شخصی ندارد' | aioTranslate
                          }}</span
                        >
                      }
                    }
                  </div>
                  <aio-switch
                    data-testid="noche-divar-personal-toggle"
                    switchClass="min-h-11 min-w-11 border-x-[6px] border-y-[12px] bg-clip-padding shadow-none"
                    [checked]="divarPersonalOnly()"
                    [disabled]="searching() || thinking()"
                    [aria-label]="'فقط آگهی‌های شخصی' | aioTranslate"
                    (checkedChange)="toggleDivarPersonal($event)"
                  />
                </div>
              }

              @for (warning of catalogWarnings(); track warning) {
                <p
                  class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
                >
                  {{ warning }}
                </p>
              }

              @if (
                result.searchedCatalog && !searching() && items().length === 0
              ) {
                <p class="text-sm text-muted-foreground">
                  {{ 'نتیجه‌ای با این فیلتر پیدا نشد.' | aioTranslate }}
                </p>
              }
              @if (items().length) {
                <div
                  class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4"
                  data-testid="noche-catalog-items"
                >
                  @for (item of items(); track item.id) {
                    <article
                      class="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
                      [attr.data-testid]="
                        item.source === 'divar'
                          ? 'noche-divar-item'
                          : 'noche-product'
                      "
                      [attr.data-source]="item.source"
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
                          {{ sourceLabels[item.source] | aioTranslate }}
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
                            @if (item.priceText) {
                              {{ item.priceText }}
                            } @else if (item.priceToman !== undefined) {
                              {{ formatToman(item.priceToman) }}
                            }
                          </p>
                          @if (item.detail) {
                            <p class="truncate text-xs text-muted-foreground">
                              {{ item.detail }}
                            </p>
                          }
                          @if (item.placeText) {
                            <p class="truncate text-xs text-muted-foreground">
                              {{ item.placeText }}
                            </p>
                          } @else if (!item.detail && item.rating) {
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
                                (item.source === 'divar'
                                  ? 'دیدن آگهی در دیوار'
                                  : 'خرید در فروشگاه'
                                ) | aioTranslate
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
                                (item.source === 'divar'
                                  ? 'دیدن آگهی در دیوار'
                                  : 'خرید در فروشگاه'
                                ) | aioTranslate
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

              @if (result.travel; as trip) {
                <div class="min-w-0 space-y-3">
                  <ng-container
                    [ngTemplateOutlet]="travelResults"
                    [ngTemplateOutletContext]="{ $implicit: trip }"
                  />
                </div>
              }
              @if (result.showPrices) {
                <customer-noche-prices
                  [highlight]="priceHighlight()"
                  [reloadKey]="pricesReloadKey()"
                  (preview)="openPreview($event.title, $event.url)"
                />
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
              <ng-container [ngTemplateOutlet]="travelFields" />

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

          @if (searching() && !travelResult()) {
            <div class="flex justify-center py-8"><aio-spinner /></div>
          }

          @if (travelResult(); as trip) {
            <ng-container
              [ngTemplateOutlet]="travelResults"
              [ngTemplateOutletContext]="{ $implicit: trip }"
            />
          }
        } @else if (activeTab() === 'stays') {
          @if (showDetails() || !staysResult()) {
            <form
              id="noche-details"
              class="grid min-w-0 gap-3 rounded-2xl border border-border bg-muted/30 p-3.5 sm:grid-cols-12"
              data-testid="noche-stays-form"
              (submit)="runStaysSearch($event)"
            >
              <div class="min-w-0 space-y-1.5 sm:col-span-3">
                <label aioLabel for="noche-stay-city">{{
                  'شهر یا منطقه' | aioTranslate
                }}</label>
                <input
                  aioInput
                  id="noche-stay-city"
                  type="text"
                  maxlength="60"
                  class="min-h-11 w-full min-w-0"
                  [value]="stayCity()"
                  (input)="stayCity.set($any($event.target).value)"
                  placeholder="مثلاً: کیش، رامسر، ماسال"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-stay-checkin">{{
                  'ورود (اختیاری)' | aioTranslate
                }}</label>
                <aio-date-input
                  inputId="noche-stay-checkin"
                  [value]="stayCheckIn()"
                  (valueChange)="stayCheckIn.set($event || '')"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-stay-checkout">{{
                  'خروج (اختیاری)' | aioTranslate
                }}</label>
                <aio-date-input
                  inputId="noche-stay-checkout"
                  [value]="stayCheckOut()"
                  (valueChange)="stayCheckOut.set($event || '')"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-2">
                <label aioLabel for="noche-stay-guests">{{
                  'نفرات' | aioTranslate
                }}</label>
                <input
                  aioInput
                  id="noche-stay-guests"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  max="20"
                  class="min-h-11 w-full min-w-0"
                  [value]="stayGuests()"
                  (input)="stayGuests.set($any($event.target).value)"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-3">
                <label aioLabel for="noche-stay-budget">{{
                  'سقف هر شب (تومان)' | aioTranslate
                }}</label>
                <input
                  aioInput
                  id="noche-stay-budget"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  class="min-h-11 w-full min-w-0"
                  [value]="stayMaxBudget()"
                  (input)="stayMaxBudget.set($any($event.target).value)"
                  placeholder="مثلاً: 4000000"
                />
              </div>

              <div class="min-w-0 space-y-1.5 sm:col-span-4">
                <label aioLabel for="noche-stay-sort">{{
                  'مرتب‌سازی' | aioTranslate
                }}</label>
                <aio-native-select
                  inputId="noche-stay-sort"
                  [value]="staySort()"
                  (valueChange)="staySort.set($any($event))"
                >
                  <option aioNativeSelectOption value="relevance">
                    {{ 'پیشنهادی' | aioTranslate }}
                  </option>
                  <option aioNativeSelectOption value="cheapest">
                    {{ 'ارزان‌ترین' | aioTranslate }}
                  </option>
                  <option aioNativeSelectOption value="rating">
                    {{ 'بیشترین امتیاز' | aioTranslate }}
                  </option>
                </aio-native-select>
              </div>

              <div
                class="flex flex-wrap items-center gap-4 sm:col-span-8 sm:pt-6"
              >
                @for (src of staySourceOptions; track src) {
                  <label
                    aioLabel
                    [attr.for]="'noche-stay-src-' + src"
                    class="flex min-h-11 cursor-pointer items-center gap-2 text-sm"
                  >
                    <aio-checkbox
                      [inputId]="'noche-stay-src-' + src"
                      [checked]="staySources().includes(src)"
                      (checkedChange)="toggleStaySource(src, $event)"
                    />
                    {{ staySourceLabels[src] | aioTranslate }}
                  </label>
                }
              </div>

              <div class="sm:col-span-12">
                <button
                  aioBtn
                  type="submit"
                  class="min-h-11 w-full gap-2 sm:w-auto"
                  data-testid="noche-stays-search-btn"
                  [disabled]="
                    searching() ||
                    stayCity().trim().length < 2 ||
                    staySources().length === 0
                  "
                >
                  @if (searching()) {
                    <aio-spinner size="sm" />
                  } @else {
                    <aio-icon name="lucideSearch" size="sm" />
                  }
                  <span>{{
                    'جست‌وجوی اقامتگاه و آب‌وهوا' | aioTranslate
                  }}</span>
                </button>
              </div>
            </form>
          }

          @if (searching() && !staysResult()) {
            <div class="flex justify-center py-8"><aio-spinner /></div>
          }

          @if (staysWeather(); as weather) {
            @if (weather.days.length > 0) {
              <div
                class="min-w-0 space-y-2 rounded-2xl border border-primary/20 bg-primary/5 p-3.5"
                data-testid="noche-stays-weather"
              >
                <div
                  class="flex flex-wrap items-center gap-2 text-sm font-semibold"
                >
                  <aio-icon
                    name="lucideCloudSun"
                    size="sm"
                    class="text-primary"
                  />
                  <span
                    >{{ 'آب‌وهوای' | aioTranslate }}
                    {{ weather.cityName }}</span
                  >
                </div>
                <div class="grid min-w-0 gap-2 sm:grid-cols-3">
                  @for (day of weather.days.slice(0, 6); track day.date) {
                    <div
                      class="flex items-center justify-between gap-2 rounded-xl bg-card/80 px-3 py-2 text-xs"
                    >
                      <div class="min-w-0">
                        <p class="truncate font-medium">{{ day.jalaliDate }}</p>
                        <p class="truncate text-muted-foreground">
                          {{ day.conditionFa }}
                          @if (
                            day.precipitationProbPercent !== undefined &&
                            day.precipitationProbPercent > 0
                          ) {
                            ·
                            {{
                              day.precipitationProbPercent.toLocaleString(
                                'fa-IR'
                              )
                            }}٪ بارش
                          }
                        </p>
                      </div>
                      <span class="shrink-0 font-bold text-primary">
                        {{ day.tempMinC.toLocaleString('fa-IR') }}° تا
                        {{ day.tempMaxC.toLocaleString('fa-IR') }}°
                      </span>
                    </div>
                  }
                </div>
              </div>
            }
          }

          @if (staysResult(); as stays) {
            <div class="min-w-0 space-y-3" data-testid="noche-stays-results">
              <div class="flex flex-wrap items-center gap-2 text-sm">
                <span class="font-semibold">
                  {{ 'اقامتگاه‌های' | aioTranslate }} {{ stays.cityName }}
                </span>
                @if (stays.checkInJalali && stays.checkOutJalali) {
                  <span class="text-xs text-muted-foreground">
                    {{ stays.checkInJalali }} تا {{ stays.checkOutJalali }}
                  </span>
                }
                <span class="text-muted-foreground">
                  {{ stays.items.length.toLocaleString('fa-IR') }}
                  {{ 'گزینه' | aioTranslate }}
                </span>
                @if (stays.lowestPriceToman) {
                  <span aioBadge variant="secondary">
                    {{ 'شروع از:' | aioTranslate }}
                    {{ formatToman(stays.lowestPriceToman) }} / شب
                  </span>
                }
              </div>

              @for (warning of stays.warnings; track warning) {
                <p
                  class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
                >
                  {{ warning }}
                </p>
              }

              @if (stays.items.length === 0) {
                <p class="text-sm text-muted-foreground">
                  {{ 'اقامتگاهی با این فیلتر پیدا نشد.' | aioTranslate }}
                </p>
              } @else {
                <div
                  class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4"
                >
                  @for (item of stays.items; track item.id) {
                    <article
                      class="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
                      data-testid="noche-stay-item"
                      [attr.data-source]="item.source"
                    >
                      <div
                        class="relative flex aspect-[4/3] items-center justify-center bg-muted/40"
                      >
                        @if (item.imageUrl && !brokenImages().has(item.id)) {
                          <img
                            class="size-full object-cover"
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
                          {{ staySourceLabels[item.source] | aioTranslate }}
                        </span>
                        @if (item.rating) {
                          <span
                            class="absolute end-2 top-2 inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-0.5 text-xs font-medium"
                          >
                            <aio-icon
                              name="lucideStar"
                              size="xs"
                              class="text-amber-500"
                            />
                            {{ item.rating.toLocaleString('fa-IR') }}
                          </span>
                        }
                      </div>

                      <div class="flex min-w-0 flex-1 flex-col gap-2 p-3">
                        <h3
                          class="line-clamp-2 min-h-12 text-sm leading-6 font-medium break-words"
                          [title]="item.title"
                        >
                          {{ item.title }}
                        </h3>
                        <p class="truncate text-xs text-muted-foreground">
                          {{ item.city }}
                          @if (item.guestsMax) {
                            · تا
                            {{ item.guestsMax.toLocaleString('fa-IR') }} نفر
                          }
                          @if (item.bedrooms) {
                            · {{ item.bedrooms.toLocaleString('fa-IR') }} خواب
                          }
                        </p>
                        <div class="mt-auto space-y-0.5">
                          <p class="text-base font-bold text-primary">
                            {{ formatToman(item.pricePerNightToman) }}
                            <span
                              class="text-xs font-normal text-muted-foreground"
                            >
                              / شب
                            </span>
                          </p>
                          @if (item.totalPriceText) {
                            <p class="truncate text-xs text-muted-foreground">
                              {{ item.totalPriceText }}
                            </p>
                          } @else if (item.dateSpecificPrice === false) {
                            <p
                              class="text-xs text-muted-foreground"
                              data-testid="noche-stay-base-price-hint"
                            >
                              {{
                                'قیمت پایه هر شب (موجودی تاریخ را در سایت بررسی کن)'
                                  | aioTranslate
                              }}
                            </p>
                          }
                        </div>
                        <button
                          aioBtn
                          type="button"
                          class="min-h-11 w-full gap-2 text-xs"
                          (click)="openItem(item.title, item.url)"
                        >
                          <aio-icon
                            [name]="
                              canPreview(item.url)
                                ? 'lucideEye'
                                : 'lucideExternalLink'
                            "
                            size="sm"
                          />
                          <span>
                            {{ 'مشاهده در' | aioTranslate }}
                            {{ staySourceLabels[item.source] | aioTranslate }}
                          </span>
                        </button>
                      </div>
                    </article>
                  }
                </div>
              }
            </div>
          }
        } @else if (activeTab() === 'borderless') {
          <section
            class="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4"
            data-testid="noche-borderless-launcher"
          >
            <div class="min-w-0 space-y-1">
              <h2 class="text-base font-semibold">
                {{ 'نوچه من' | aioTranslate }}
              </h2>
            </div>
            @if (canUseAi()) {
              <p class="text-sm leading-6 text-muted-foreground">
                {{
                  'اولین درخواست را بنویس. گفت‌وگو به صفحهٔ جدا می‌رود و ادامه همان‌جا می‌ماند.'
                    | aioTranslate
                }}
              </p>
              <form class="space-y-3" (submit)="openBorderlessDraft($event)">
                <textarea
                  aioTextarea
                  rows="2"
                  data-testid="noche-borderless-launcher-input"
                  class="block max-h-44 min-h-20 w-full min-w-0 resize-none leading-relaxed"
                  [placeholder]="
                    'مثلاً: مقصد را خودت پیشنهاد بده؛ با ماشین می‌روم'
                      | aioTranslate
                  "
                  [value]="borderlessDraft()"
                  (input)="borderlessDraft.set($any($event.target).value)"
                ></textarea>
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    aioBtn
                    type="submit"
                    class="min-h-11 gap-2"
                    data-testid="noche-borderless-launcher-submit"
                    [disabled]="!borderlessDraft().trim()"
                  >
                    <aio-icon name="lucideSend" size="sm" />
                    <span>{{ 'ادامه در صفحهٔ جدا' | aioTranslate }}</span>
                  </button>
                  <button
                    aioBtn
                    type="button"
                    variant="outline"
                    class="min-h-11"
                    data-testid="noche-borderless-open"
                    (click)="openBorderlessPage()"
                  >
                    {{ 'باز کردن صفحهٔ نوچه من' | aioTranslate }}
                  </button>
                </div>
              </form>
            } @else {
              <customer-noche-ai-lock [billing]="billing" />
            }
          </section>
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
          !showDetails() &&
          canUseAi()
        ) {
          <p class="py-4 text-center text-sm text-muted-foreground">
            {{
              'هنوز جست‌وجویی نکردی. بالا بنویس چی لازم داری، یا «جزئیات جست‌وجو» رو باز کن.'
                | aioTranslate
            }}
          </p>
        }
      </section>

      <ng-template #travelFields>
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
      </ng-template>

      <ng-template #travelResults let-trip>
        @let range = 'days' in trip ? trip : null;
        @let days = tripDays(trip);
        @if (range) {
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

        @for (result of days; track result.query.date) {
          <section
            class="min-w-0 space-y-3"
            data-testid="noche-travel-day"
            [class]="
              isCheapestDay(result, range)
                ? 'rounded-2xl p-2 ring-2 ring-primary/40'
                : ''
            "
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                @if (range) {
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
                @if (isCheapestDay(result, range)) {
                  <span aioBadge data-testid="noche-travel-cheapest">
                    {{ 'ارزان‌ترین روز' | aioTranslate }}
                  </span>
                }
                @if (searching() && !range) {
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
                    <div class="flex min-w-0 items-start justify-between gap-2">
                      <div class="min-w-0 space-y-1">
                        <h3 class="text-sm font-semibold break-words">
                          {{ item.carrier }}
                        </h3>
                        <p class="text-xs text-muted-foreground break-words">
                          {{ item.title }}
                        </p>
                      </div>
                      <div class="shrink-0 text-end">
                        <span aioBadge variant="outline">{{
                          sourceLabels.alibaba | aioTranslate
                        }}</span>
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
      </ng-template>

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
                      switchClass="min-h-11 min-w-11 border-x-[6px] border-y-[12px] bg-clip-padding shadow-none"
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
  private readonly router = inject(Router);
  private readonly assistant = inject(AssistantStore);
  private readonly paywall = inject(AiPaywall);
  protected readonly billing = nocheAiAccess();
  protected readonly canUseAi = computed(
    () => this.billing.hasValue() && this.billing.value().tier !== 'free',
  );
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
  protected readonly searching = this.session.searching;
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

  // The source selection and results survive navigation (PG-051).
  protected readonly sources = NOCHE_SEARCH_SOURCES;
  protected readonly sourceLabels = NOCHE_SOURCE_LABELS;
  protected readonly shopSources = this.session.shopSources;
  protected readonly shopQuery = this.session.shopQuery;
  protected readonly shopMinBudget = this.session.shopMinBudget;
  protected readonly shopMaxBudget = this.session.shopMaxBudget;
  protected readonly shopSort = this.session.shopSort;
  protected readonly catalogResult = this.session.catalogResult;
  protected readonly divarCity = this.session.divarCity;
  protected readonly divarCategory = this.session.divarCategory;
  protected readonly divarPersonalOnly = this.session.divarPersonalOnly;
  protected readonly divarCategoryLabels = DIVAR_CATEGORY_LABELS;
  protected readonly divarCategories = Object.keys(
    DIVAR_CATEGORY_LABELS,
  ) as NocheDivarCategory[];
  protected readonly allSourcesSelected = computed(
    () => this.shopSources().length === this.sources.length,
  );
  protected readonly sourceSummary = computed(() => {
    if (this.allSourcesSelected()) return 'همهٔ منابع';
    const selected = this.shopSources();
    return selected.length
      ? selected.map((source) => this.sourceLabels[source]).join('، ')
      : 'انتخاب کنید';
  });
  protected readonly needsCatalogQuery = computed(() =>
    this.shopSources().some(
      (source) =>
        source === 'digikala' || source === 'torob' || source === 'divar',
    ),
  );
  protected readonly canSearchCatalog = computed(() => {
    const sources = this.shopSources();
    return (
      (this.needsCatalogQuery() && !!this.shopQuery().trim()) ||
      sources.includes('prices') ||
      (sources.includes('alibaba') && this.hasTravelRoute())
    );
  });
  protected readonly items = computed(() => catalogItems(this.catalogResult()));
  protected readonly catalogWarnings = computed(() => {
    const result = this.catalogResult();
    return result
      ? [
          ...new Set([
            ...result.warnings,
            ...(result.shopping?.warnings ?? []),
            ...(result.divar?.warnings ?? []),
          ]),
        ]
      : [];
  });
  protected readonly brokenImages = signal<ReadonlySet<string>>(new Set());

  // Structured travel fields are also used when Alibaba is selected.
  protected readonly travelMode = this.session.travelMode;
  protected readonly travelOrigin = this.session.travelOrigin;
  protected readonly travelDest = this.session.travelDest;
  protected readonly travelDate = this.session.travelDate;
  protected readonly travelPassengers = this.session.travelPassengers;
  protected readonly travelResult = this.session.travelResult;
  protected readonly travelDateTo = this.session.travelDateTo;

  // Iranian tourism stays (Jabama & Jajiga) + city weather (PG-063)
  protected readonly staySourceOptions = NOCHE_STAY_SOURCES;
  protected readonly staySourceLabels = STAY_SOURCE_LABELS;
  protected readonly stayCity = this.session.stayCity;
  protected readonly stayCheckIn = this.session.stayCheckIn;
  protected readonly stayCheckOut = this.session.stayCheckOut;
  protected readonly stayGuests = this.session.stayGuests;
  protected readonly stayMaxBudget = this.session.stayMaxBudget;
  protected readonly staySources = this.session.staySources;
  protected readonly staySort = this.session.staySort;
  protected readonly staysResult = this.session.staysResult;
  protected readonly staysWeather = this.session.staysWeather;

  protected readonly priceHighlight = this.session.priceHighlight;
  protected readonly pricesReloadKey = signal(0);
  protected readonly borderlessDraft = signal('');

  protected readonly shownResult = computed(() =>
    this.activeTab() === 'shopping'
      ? this.catalogResult()
      : this.travelResult(),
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

  constructor() {
    effect(() => {
      const error = this.watches.error();
      if (
        error instanceof HttpErrorResponse &&
        error.error?.code === 'NOCHE_UNAVAILABLE'
      ) {
        void this.router.navigate(['/sections'], {
          queryParams: { noche: 'unavailable' },
          replaceUrl: true,
        });
      }
    });
    effect(() => {
      if (this.billing.hasValue() && this.billing.value().tier === 'free') {
        this.showDetails.set(true);
      }
    });
  }

  protected openAssistant(): void {
    if (!this.canUseAi()) {
      this.paywall.show('plan');
      return;
    }
    this.assistant.ask(
      'سلام نوچه! می‌خوام برام یه خرید، بلیط یا آگهی دیوار رو بگردی.',
    );
  }

  protected useSuggestion(suggestion: NocheSuggestion): void {
    if (this.canUseAi()) {
      this.prompt.set(suggestion.text);
      void this.askNoocheh();
      return;
    }
    const search = suggestion.search;
    if (!search || this.searching()) return;
    this.showDetails.set(true);
    if (search.kind === 'divar') {
      this.divarPersonalOnly.set(search.divar.personalOnly ?? false);
    }
    if (search.kind === 'shopping' || search.kind === 'divar') {
      this.shopSources.set(
        search.kind === 'divar' ? ['divar'] : ['digikala', 'torob'],
      );
    }
    this.activeTab.set(search.kind === 'divar' ? 'shopping' : search.kind);
    void this.apply(search);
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
    if (!this.canUseAi() || !text || this.thinking() || this.searching())
      return;
    if (this.activeTab() === 'borderless') {
      this.leaveForBorderless(text);
      return;
    }
    this.conversation.set(text);
    await this.understand(text);
  }

  protected async answerQuestion(event: Event): Promise<void> {
    event.preventDefault();
    const reply = this.answer().trim();
    const asked = this.question();
    if (!this.canUseAi() || !reply || !asked || this.thinking()) return;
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
      const upgrade = aiUpgradeReason(error);
      if (upgrade) {
        if (upgrade === 'plan') this.billing.reload();
        return;
      }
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
        if (this.shopSources().length > 0 && !this.needsCatalogQuery()) {
          this.shopSources.update((current) =>
            this.sources.filter(
              (option) =>
                option === 'digikala' ||
                option === 'torob' ||
                option === 'divar' ||
                current.includes(option),
            ),
          );
        }
        this.activeTab.set('shopping');
        this.priceHighlight.set(null);
        await this.searchCatalog();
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
        if (
          this.activeTab() === 'shopping' &&
          this.shopSources().includes('alibaba')
        ) {
          this.priceHighlight.set(null);
          await this.searchCatalog('');
        } else {
          this.activeTab.set('travel');
          await this.searchTravel();
        }
        return;
      }
      case 'divar':
        this.question.set(null);
        this.answer.set('');
        this.understood.set(result.summary);
        this.fillShopping(result.divar);
        this.divarCity.set(result.divar.city);
        this.divarCategory.set(result.divar.category ?? '');
        if (result.divar.personalOnly) this.divarPersonalOnly.set(true);
        if (
          this.shopSources().length > 0 &&
          !this.shopSources().includes('divar')
        ) {
          this.toggleSource('divar', true);
        }
        this.priceHighlight.set(null);
        this.activeTab.set('shopping');
        await this.searchCatalog();
        return;
      case 'stays':
        this.question.set(null);
        this.answer.set('');
        this.understood.set(result.summary);
        this.stayCity.set(result.stays.city);
        this.stayCheckIn.set(result.stays.checkIn ?? '');
        this.stayCheckOut.set(result.stays.checkOut ?? '');
        this.stayGuests.set(String(result.stays.guests ?? 2));
        this.stayMaxBudget.set(
          result.stays.maxPriceToman ? String(result.stays.maxPriceToman) : '',
        );
        if (result.stays.sources?.length) {
          this.staySources.set([...result.stays.sources]);
        }
        this.staySort.set(result.stays.sort ?? 'relevance');
        this.activeTab.set('stays');
        await this.searchStays();
        return;
      case 'borderless':
        this.question.set(null);
        this.answer.set('');
        this.understood.set(result.summary);
        this.activeTab.set('borderless');
        this.leaveForBorderless(result.prompt);
        return;
      case 'prices':
        this.question.set(null);
        this.answer.set('');
        this.understood.set(result.summary);
        this.priceHighlight.set(result.ids?.length ? [...result.ids] : null);
        if (
          this.activeTab() === 'shopping' &&
          this.shopSources().includes('prices')
        ) {
          await this.searchCatalog('');
        } else {
          this.pricesReloadKey.update((k) => k + 1);
          this.activeTab.set('prices');
          this.refreshSuggestions();
        }
        return;
    }
  }

  private fillShopping(query: NocheShoppingQuery): void {
    this.shopQuery.set(query.query);
    this.shopMinBudget.set(
      query.minPriceToman ? String(query.minPriceToman) : '',
    );
    this.shopMaxBudget.set(
      query.maxPriceToman ? String(query.maxPriceToman) : '',
    );
    this.shopSort.set(query.sort ?? 'relevance');
    this.divarCategory.set('');
  }

  protected toggleAllSources(selected: boolean): void {
    this.shopSources.set(selected ? this.sources : []);
    if (selected) this.showDetails.set(true);
  }

  protected toggleSource(source: NocheSearchSource, selected: boolean): void {
    this.shopSources.update((current) =>
      this.sources.filter((option) =>
        option === source ? selected : current.includes(option),
      ),
    );
    if (selected && (source === 'alibaba' || source === 'prices'))
      this.showDetails.set(true);
  }

  protected async runShoppingSearch(event: Event): Promise<void> {
    event.preventDefault();
    if (this.searching() || this.thinking() || !this.canSearchCatalog()) return;
    this.understood.set(null);
    this.priceHighlight.set(null);
    await this.searchCatalog();
  }

  /** PG-062: the switch above Divar results re-runs the same search. */
  protected async toggleDivarPersonal(checked: boolean): Promise<void> {
    this.divarPersonalOnly.set(checked);
    const result = this.catalogResult();
    if (!result?.divar || this.searching() || this.thinking()) return;
    await this.searchCatalog(result.query);
  }

  private priceFilter(raw: string, maximum: number): number | undefined {
    const value = Math.round(Number(raw));
    return Number.isFinite(value) && value > 0
      ? Math.min(value, maximum)
      : undefined;
  }

  private async searchCatalog(query = this.shopQuery().trim()): Promise<void> {
    if (this.searching()) return;
    const sources = this.shopSources();
    if (!sources.length) {
      this.notice.set('دست‌کم یک منبع جست‌وجو را انتخاب کن.');
      return;
    }

    const shopSources = sources.filter(
      (source): source is NocheShoppingSource =>
        source === 'digikala' || source === 'torob',
    );
    const useDivar = sources.includes('divar');
    const useTravel = sources.includes('alibaba');
    const city = this.divarCity().trim();
    const travel = useTravel ? this.buildTravelQuery() : null;
    const result: NocheCatalogResult = {
      query,
      sort: this.shopSort(),
      searchedCatalog: !!query && (shopSources.length > 0 || useDivar),
      showPrices: sources.includes('prices'),
      warnings: [],
    };
    if (query && useDivar && city.length < 2)
      result.warnings.push('برای جست‌وجو در دیوار، شهر را وارد کن.');
    if (useTravel && !travel)
      result.warnings.push(
        'برای جست‌وجو در علی‌بابا، مبدا، مقصد و تاریخ را وارد کن.',
      );

    this.searching.set(true);
    this.brokenImages.set(new Set());
    this.catalogResult.set(result);
    if (result.showPrices) this.pricesReloadKey.update((key) => key + 1);
    const pending: Promise<void>[] = [];

    if (query && shopSources.length) {
      const body: NocheShoppingQuery = {
        query,
        maxPriceToman: this.priceFilter(
          this.shopMaxBudget(),
          MAX_NOCHE_PRICE_TOMAN,
        ),
        sort: result.sort,
        sources: shopSources,
      };
      pending.push(
        this.loadCatalogSource(
          shopSources,
          'shopping',
          firstValueFrom(
            this.http.post<NocheShoppingResult>(
              `${this.api}/noche/search/shopping`,
              body,
            ),
          ),
        ),
      );
    }

    if (query && useDivar && city.length >= 2) {
      let min = this.priceFilter(
        this.shopMinBudget(),
        MAX_NOCHE_DIVAR_PRICE_TOMAN,
      );
      let max = this.priceFilter(
        this.shopMaxBudget(),
        MAX_NOCHE_DIVAR_PRICE_TOMAN,
      );
      if (min !== undefined && max !== undefined && min > max)
        [min, max] = [max, min];
      const body: NocheDivarQuery = {
        query,
        city,
        category: this.divarCategory() || undefined,
        minPriceToman: min,
        maxPriceToman: max,
        ...(this.divarPersonalOnly() ? { personalOnly: true } : {}),
      };
      pending.push(
        this.loadCatalogSource(
          ['divar'],
          'divar',
          firstValueFrom(
            this.http.post<NocheDivarResult>(
              `${this.api}/noche/search/divar`,
              body,
            ),
          ),
        ),
      );
    }

    if (travel)
      pending.push(
        this.loadCatalogSource(['alibaba'], 'travel', this.fetchTravel(travel)),
      );

    try {
      await Promise.all(pending);
      this.refreshSuggestions();
    } finally {
      this.searching.set(false);
    }
  }

  private async loadCatalogSource<K extends 'shopping' | 'divar' | 'travel'>(
    sources: NocheSearchSource[],
    key: K,
    request: Promise<NonNullable<NocheCatalogResult[K]>>,
  ): Promise<void> {
    try {
      const response = await request;
      this.catalogResult.update(
        (result) => result && { ...result, [key]: response },
      );
    } catch {
      const labels = sources
        .map((source) => this.sourceLabels[source])
        .join('، ');
      this.catalogResult.update(
        (result) =>
          result && {
            ...result,
            warnings: [
              ...result.warnings,
              `دریافت نتیجه از «${labels}» ممکن نشد.`,
            ],
          },
      );
    }
  }

  protected toggleStaySource(source: NocheStaySource, selected: boolean): void {
    this.staySources.update((current) =>
      this.staySourceOptions.filter((opt) =>
        opt === source ? selected : current.includes(opt),
      ),
    );
  }

  protected async runStaysSearch(event: Event): Promise<void> {
    event.preventDefault();
    if (this.searching() || this.thinking()) return;
    this.understood.set(null);
    await this.searchStays();
  }

  private async searchStays(): Promise<void> {
    const city = this.stayCity().trim();
    const sources = this.staySources();
    if (city.length < 2 || !sources.length || this.searching()) return;
    const checkIn = this.stayCheckIn() || undefined;
    const rawOut = this.stayCheckOut() || undefined;
    const checkOut =
      rawOut && (!checkIn || rawOut > checkIn) ? rawOut : undefined;
    const body: NocheStaysQuery = {
      city,
      ...(checkIn ? { checkIn } : {}),
      ...(checkOut ? { checkOut } : {}),
      guests: Math.min(Math.max(Number(this.stayGuests()) || 2, 1), 20),
      maxPriceToman: this.priceFilter(
        this.stayMaxBudget(),
        MAX_NOCHE_PRICE_TOMAN,
      ),
      sources,
      sort: this.staySort(),
    };
    this.searching.set(true);
    try {
      const [staysRes, weatherRes] = await Promise.allSettled([
        firstValueFrom(
          this.http.post<NocheStaysResult>(
            `${this.api}/noche/search/stays`,
            body,
          ),
        ),
        firstValueFrom(
          this.http.post<NocheWeatherResult>(
            `${this.api}/noche/search/weather`,
            {
              city,
              ...(checkIn ? { dateFrom: checkIn } : {}),
              ...(checkOut ? { dateTo: checkOut } : {}),
            },
          ),
        ),
      ]);
      if (staysRes.status === 'fulfilled') {
        this.staysResult.set(staysRes.value);
        this.refreshSuggestions();
      } else {
        aioToast.error(
          apiErrorMessage(
            staysRes.reason,
            'جست‌وجوی اقامتگاه با خطا مواجه شد.',
          ),
        );
      }
      if (weatherRes.status === 'fulfilled') {
        this.staysWeather.set(weatherRes.value);
      } else {
        this.staysWeather.set(null);
      }
    } finally {
      this.searching.set(false);
    }
  }

  protected async runTravelSearch(event: Event): Promise<void> {
    event.preventDefault();
    if (this.searching() || this.thinking()) return;
    this.understood.set(null);
    await this.searchTravel();
  }

  private hasTravelRoute(): boolean {
    return (
      this.travelOrigin().trim().length >= 2 &&
      this.travelDest().trim().length >= 2 &&
      !!this.travelDate()
    );
  }

  private buildTravelQuery(): NocheTravelQuery | null {
    if (!this.hasTravelRoute()) return null;
    return {
      mode: this.travelMode(),
      origin: this.travelOrigin().trim(),
      destination: this.travelDest().trim(),
      date: this.travelDate(),
      passengers: Math.min(
        Math.max(Number(this.travelPassengers()) || 1, 1),
        9,
      ),
    };
  }

  private fetchTravel(body: NocheTravelQuery): Promise<NocheTripResult> {
    const dateTo = this.travelDateTo();
    if (dateTo && dateTo !== body.date) {
      return firstValueFrom(
        this.http.post<NocheTravelRangeResult>(
          `${this.api}/noche/search/travel/range`,
          { ...body, dateTo },
        ),
      );
    }
    return firstValueFrom(
      this.http.post<NocheTravelResult>(
        `${this.api}/noche/search/travel`,
        body,
      ),
    );
  }

  private async searchTravel(): Promise<void> {
    const query = this.buildTravelQuery();
    if (!query || this.searching()) return;
    this.searching.set(true);
    try {
      this.travelResult.set(await this.fetchTravel(query));
      this.refreshSuggestions();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'جست‌وجوی بلیط با خطا مواجه شد.'));
    } finally {
      this.searching.set(false);
    }
  }

  protected tripDays(result: NocheTripResult): NocheTravelResult[] {
    return 'days' in result ? result.days : [result];
  }

  protected isCheapestDay(
    result: NocheTravelResult,
    range: NocheTravelRangeResult | null,
  ): boolean {
    return (
      !!range &&
      range.days.length > 1 &&
      range.cheapestDate === result.query.date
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

  /** Hands the first borderless prompt to its own page and continues there. */
  private leaveForBorderless(text: string): void {
    const prompt = text.trim();
    if (prompt) this.session.pendingBorderlessPrompt.set(prompt);
    this.borderlessDraft.set('');
    this.prompt.set('');
    void this.router.navigate(['/noche/borderless']);
  }

  protected openBorderlessDraft(event: Event): void {
    event.preventDefault();
    const text = this.borderlessDraft().trim();
    if (!this.canUseAi() || !text) return;
    this.leaveForBorderless(text);
  }

  protected openBorderlessPage(): void {
    void this.router.navigate(['/noche/borderless']);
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

  protected pinShopping(result: NocheShoppingResult): Promise<void> {
    return this.pin({ domain: 'shopping', shopping: result.query });
  }

  protected pinDivar(result: NocheDivarResult): Promise<void> {
    return this.pin({ domain: 'divar', divar: result.query });
  }

  protected pinTravel(result: NocheTravelResult): Promise<void> {
    return this.pin({ domain: 'travel', travel: result.query });
  }

  private async pin(input: CreateNocheWatchInput): Promise<void> {
    this.pinning.set(true);
    try {
      await firstValueFrom(
        this.http.post<NocheWatchDto>(`${this.api}/noche/watches`, {
          ...input,
          // Strictly off until the user turns on «خبرم کن».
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
