import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  effect,
  ErrorHandler,
  inject,
  output,
  signal,
  untracked,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  lucideBedDouble,
  lucideCloud,
  lucideCloudFog,
  lucideCloudLightning,
  lucideCloudRain,
  lucideCloudSun,
  lucideCoins,
  lucideExternalLink,
  lucideEye,
  lucideImageOff,
  lucideMapPin,
  lucidePlane,
  lucideRotateCcw,
  lucideSend,
  lucideShoppingBag,
  lucideSnowflake,
  lucideSparkles,
  lucideStar,
  lucideSun,
  lucideUsers,
  lucideWandSparkles,
} from '@ng-icons/lucide';
import type {
  NocheBorderlessPlan,
  NocheBorderlessResponse,
  NocheBorderlessToolCall,
  NocheBorderlessTurn,
  NocheStaySource,
  NocheTravelRangeResult,
  NocheTravelResult,
  NocheWeatherKind,
} from '@all-in-one/shared/schemas';
import {
  AioBadge,
  AioButton,
  AioIcon,
  AioInput,
  AioLabel,
  AioSpinner,
  AioTextarea,
  aioToast,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import {
  API_BASE_URL,
  apiErrorMessage,
  aiUpgradeReason,
  AuthStore,
} from '@all-in-one/web/shared';
import { previewableUrl } from './noche-preview';
import { NocheSession } from './noche-session';

const MAX_BORDERLESS_PROMPT = 1000;

const BORDERLESS_EXAMPLES = [
  'آخر هفته می‌خوام برم مسافرت؛ پروازها، چند تا اقامتگاه و آب‌وهوا رو تو اون تاریخ بهم بگو.',
  'برای آخر هفته کیش بهتره یا رامسر؟ آب‌وهوا، پرواز از تهران و چند تا ویلای خوب رو مقایسه کن.',
  'یه گوشی تا ۳۰ میلیون تو دیجی‌کالا و دیوار تهران ببین و قیمت دلار امروز رو هم بگو.',
] as const;

const STAY_SOURCE_LABELS: Record<NocheStaySource, string> = {
  jabama: 'جاباما',
  jajiga: 'جاجیگا',
};

const WEATHER_ICONS: Record<NocheWeatherKind, string> = {
  sunny: 'lucideSun',
  partly_cloudy: 'lucideCloudSun',
  cloudy: 'lucideCloud',
  fog: 'lucideCloudFog',
  rain: 'lucideCloudRain',
  snow: 'lucideSnowflake',
  storm: 'lucideCloudLightning',
};

/**
 * «بدون مرز» (Borderless) panel inside Noocheh (PG-063): accepts any free-form prompt,
 * lets Noocheh autonomously decide which Iranian services (Alibaba flights/trains/buses,
 * Jabama & Jajiga stays, weather forecast, Digikala, Torob, Divar, gold/FX) to call,
 * and presents both the synthesized Persian suggestions and rich interactive live cards.
 */
@Component({
  selector: 'customer-noche-borderless',
  imports: [
    AioBadge,
    AioButton,
    AioIcon,
    AioInput,
    AioLabel,
    AioSpinner,
    AioTextarea,
    AioTranslate,
  ],
  providers: [
    provideIcons({
      lucideBedDouble,
      lucideCloud,
      lucideCloudFog,
      lucideCloudLightning,
      lucideCloudRain,
      lucideCloudSun,
      lucideCoins,
      lucideExternalLink,
      lucideEye,
      lucideImageOff,
      lucideMapPin,
      lucidePlane,
      lucideRotateCcw,
      lucideSend,
      lucideShoppingBag,
      lucideSnowflake,
      lucideSparkles,
      lucideStar,
      lucideSun,
      lucideUsers,
      lucideWandSparkles,
    }),
  ],
  template: `
    <div class="min-w-0 space-y-5" data-testid="noche-borderless">
      <div
        class="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-3.5 sm:p-4"
      >
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <aio-icon
              name="lucideWandSparkles"
              size="sm"
              class="shrink-0 text-primary"
            />
            <h2 class="text-base font-bold">
              {{ 'نوچه من' | aioTranslate }}
            </h2>
            <span aioBadge variant="secondary">
              {{ 'تصمیم‌گیری خودکار روی سرویس‌های ایرانی' | aioTranslate }}
            </span>
          </div>
          <p class="text-xs leading-6 text-muted-foreground">
            {{
              'درخواستت را آزاد بنویس؛ نوچه خودش تصمیم می‌گیرد کدام سرویس‌های ایرانی (پرواز علی‌بابا، اقامتگاه جاباما و جاجیگا، آب‌وهوا، دیجی‌کالا، ترب، دیوار و طلا و ارز) را صدا بزند و پیشنهادها را کنار هم بیاورد.'
                | aioTranslate
            }}
          </p>
        </div>

        @if (turns().length > 0) {
          <button
            aioBtn
            type="button"
            variant="outline"
            class="min-h-11 gap-2 border-primary/30 text-xs text-primary hover:bg-primary/10"
            data-testid="noche-borderless-reset"
            [disabled]="running()"
            (click)="reset()"
          >
            <aio-icon name="lucideRotateCcw" size="sm" />
            <span>{{ 'گفت‌وگوی جدید' | aioTranslate }}</span>
          </button>
        }
      </div>

      <form class="min-w-0 space-y-3" (submit)="onSubmit($event)">
        <label
          aioLabel
          for="noche-borderless-input"
          class="text-sm font-medium"
        >
          {{ 'چه برنامه‌ای داری؟' | aioTranslate }}
        </label>
        <textarea
          aioTextarea
          id="noche-borderless-input"
          data-testid="noche-borderless-input"
          rows="2"
          wrap="soft"
          [attr.maxlength]="maxPrompt"
          class="block max-h-44 min-h-20 w-full min-w-0 resize-none overflow-x-hidden overflow-y-auto leading-relaxed whitespace-pre-wrap wrap-anywhere [field-sizing:content]"
          [placeholder]="
            'مثلاً: آخر هفته می‌خوام برم مسافرت؛ پروازها، چند تا اقامتگاه و آب‌وهوا رو بهم بگو…'
              | aioTranslate
          "
          [value]="prompt()"
          [disabled]="running()"
          (input)="prompt.set($any($event.target).value)"
          (keydown.enter)="submitOnEnter($event)"
        ></textarea>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            @for (example of examples; track example) {
              @let localizedExample = example | aioTranslate;
              <button
                type="button"
                class="min-h-11 min-w-11 max-w-full rounded-full border border-border bg-muted/50 px-3 py-1 text-start text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                data-testid="noche-borderless-example"
                [disabled]="running()"
                (click)="useExample(localizedExample)"
              >
                {{ localizedExample }}
              </button>
            }
          </div>

          <button
            aioBtn
            type="submit"
            size="lg"
            class="w-full gap-2 sm:w-auto"
            data-testid="noche-borderless-submit"
            [disabled]="running() || !prompt().trim()"
          >
            @if (running()) {
              <aio-spinner size="sm" />
              <span>{{ 'در حال بررسی سرویس‌های ایرانی…' | aioTranslate }}</span>
            } @else {
              <aio-icon name="lucideSend" size="sm" />
              <span>{{ 'پیشنهاد بده' | aioTranslate }}</span>
            }
          </button>
        </div>
      </form>

      @if (running()) {
        <div
          class="flex items-center gap-3 rounded-2xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm"
          role="status"
          data-testid="noche-borderless-loading"
        >
          <aio-spinner size="sm" />
          <span class="min-w-0 leading-6">
            {{
              'نوچه دارد تصمیم می‌گیرد کدام سرویس‌های ایرانی را صدا بزند و داده‌های زنده را جمع کند…'
                | aioTranslate
            }}
          </span>
        </div>
      }

      @for (turn of turns(); track turn.id) {
        <article
          class="min-w-0 space-y-4 rounded-2xl border border-border bg-card/60 p-4 shadow-sm sm:p-5"
          data-testid="noche-borderless-turn"
        >
          <div
            class="rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm font-medium break-words"
          >
            {{ turn.prompt }}
          </div>

          @if (showLegacy(turn.response) && turn.response.calls.length > 0) {
            <div class="space-y-1.5" data-testid="noche-borderless-calls">
              <p class="text-xs font-medium text-muted-foreground">
                {{ 'سرویس‌هایی که نوچه انتخاب و بررسی کرد:' | aioTranslate }}
              </p>
              <div class="flex flex-wrap gap-1.5">
                @for (call of turn.response.calls; track call.id) {
                  <span
                    class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
                    [class]="callBadgeClass(call)"
                    data-testid="noche-borderless-call"
                  >
                    <span>{{ call.label }}</span>
                    @if (call.status === 'ok') {
                      <span class="font-semibold">
                        ({{ faNum(call.itemCount) }})
                      </span>
                    } @else if (call.status === 'empty') {
                      <span class="opacity-75">
                        ({{ 'بدون نتیجه' | aioTranslate }})
                      </span>
                    } @else {
                      <span class="opacity-85">
                        ({{ 'خطا' | aioTranslate }})
                      </span>
                    }
                  </span>
                }
              </div>
            </div>
          }

          @if (turn.response.kind !== 'clarify') {
            <div
              class="rounded-2xl border border-primary/20 bg-primary/5 p-3.5 text-sm leading-7 whitespace-pre-line break-words sm:p-4"
              data-testid="noche-borderless-answer"
            >
              {{ plainAnswer(turn.response.answer) }}
            </div>
          }

          @for (warning of turn.response.warnings; track warning) {
            <p
              class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
            >
              {{ warning }}
            </p>
          }

          @if (
            turn.response.kind === 'clarify' && turn.response.clarification
          ) {
            <form
              class="space-y-3 rounded-2xl border border-primary/25 bg-card p-4"
              data-testid="noche-borderless-clarify"
              (submit)="submitClarification($event)"
            >
              <p class="text-sm leading-7">
                {{ turn.response.clarification.question }}
              </p>
              @if (
                turn.response.clarification.missing.includes('destination')
              ) {
                <label class="block space-y-1 text-sm">
                  <span>{{ 'مقصد' | aioTranslate }}</span>
                  <input aioInput name="destination" class="w-full" />
                </label>
              }
              @if (turn.response.clarification.missing.includes('origin')) {
                <label class="block space-y-1 text-sm">
                  <span>{{ 'شهر مبدأ' | aioTranslate }}</span>
                  <input aioInput name="origin" class="w-full" />
                </label>
              }
              @if (turn.response.clarification.missing.includes('transport')) {
                <fieldset class="space-y-2">
                  <legend class="text-sm">{{ 'وسیله' | aioTranslate }}</legend>
                  <div class="flex flex-wrap gap-2">
                    @for (choice of transportChoices; track choice.value) {
                      <label
                        class="inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-3 text-sm"
                      >
                        <input
                          type="radio"
                          name="transport"
                          [value]="choice.value"
                        />
                        <span>{{ choice.label }}</span>
                      </label>
                    }
                  </div>
                </fieldset>
              }
              @if (turn.response.clarification.missing.includes('party')) {
                <label class="block space-y-1 text-sm">
                  <span>{{ 'تعداد نفر' | aioTranslate }}</span>
                  <input
                    aioInput
                    name="party"
                    type="number"
                    min="1"
                    max="9"
                    class="w-28"
                  />
                </label>
              }
              @if (turn.response.clarification.missing.includes('dates')) {
                <label class="block space-y-1 text-sm">
                  <span>{{ 'تاریخ' | aioTranslate }}</span>
                  <input
                    aioInput
                    name="dates"
                    class="w-full"
                    [placeholder]="'مثلاً آخر هفته' | aioTranslate"
                  />
                </label>
              }
              <div class="flex flex-wrap gap-2">
                <button aioBtn type="submit" class="min-h-11">
                  {{ 'با همین جواب پیشنهاد بده' | aioTranslate }}
                </button>
                <button
                  aioBtn
                  type="button"
                  variant="outline"
                  class="min-h-11"
                  data-testid="noche-borderless-skip"
                  (click)="skipClarification()"
                >
                  {{ 'خودت انتخاب کن' | aioTranslate }}
                </button>
              </div>
            </form>
          }

          @if (turn.response.kind === 'trip') {
            <div
              class="grid min-w-0 gap-4"
              data-testid="noche-borderless-plans"
            >
              @for (plan of turn.response.plans ?? []; track plan.tier) {
                <article
                  class="min-w-0 space-y-3 rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-5"
                  data-testid="noche-borderless-plan"
                >
                  <div
                    class="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span aioBadge>{{ plan.label }}</span>
                    <span class="text-sm text-muted-foreground">
                      {{ plan.destination }}
                      @if (plan.origin) {
                        <span>، از {{ plan.origin }}</span>
                      }
                    </span>
                  </div>
                  @if (plan.stays[0]; as hero) {
                    @if (
                      hero.item.imageUrl && !brokenImages().has(hero.item.id)
                    ) {
                      <img
                        class="h-44 w-full rounded-2xl object-cover"
                        [src]="hero.item.imageUrl"
                        [alt]="hero.item.title"
                        loading="lazy"
                        decoding="async"
                        referrerpolicy="no-referrer"
                        (error)="markImageBroken(hero.item.id)"
                      />
                    }
                    <h3 class="text-base font-bold break-words">
                      {{ hero.item.title }}
                    </h3>
                  }
                  <p class="text-sm leading-6">{{ plan.weatherSummary }}</p>
                  <p class="text-lg font-bold text-primary">
                    @if (plan.costToman !== null) {
                      {{ formatToman(plan.costToman) }}
                    } @else {
                      {{ 'هزینهٔ بلیت زنده پیدا نشد' | aioTranslate }}
                    }
                  </p>
                  <p class="text-xs leading-6 text-muted-foreground">
                    {{ plan.costNote }}
                  </p>
                  <button
                    aioBtn
                    type="button"
                    variant="outline"
                    class="min-h-11 w-full rounded-md"
                    data-testid="noche-borderless-plan-details"
                    (click)="togglePlan(turn.id, plan.tier)"
                  >
                    {{ 'جزئیات پرواز و اقامت' | aioTranslate }}
                  </button>
                  @if (planOpen(turn.id, plan.tier)) {
                    <div
                      class="space-y-4 border-t border-border pt-3"
                      data-testid="noche-borderless-plan-body"
                    >
                      <section class="space-y-2.5">
                        <h4 class="text-sm font-semibold">
                          {{ transportHeading(plan) }}
                        </h4>
                        @if (plan.transportOptions.length === 0) {
                          <p class="text-sm text-muted-foreground">
                            {{
                              plan.transport === 'personal'
                                ? ('با وسیلهٔ شخصی؛ بلیتی لازم نیست.'
                                  | aioTranslate)
                                : ('بلیت زنده‌ای برای این سطح پیدا نشد.'
                                  | aioTranslate)
                            }}
                          </p>
                        }
                        @for (
                          option of plan.transportOptions;
                          track option.id
                        ) {
                          <div
                            class="flex min-w-0 flex-col gap-2.5 rounded-2xl border border-border/80 bg-muted/30 p-3"
                            data-testid="noche-borderless-transport-row"
                          >
                            <div class="flex items-start justify-between gap-3">
                              <p
                                class="min-w-0 text-sm leading-5 font-medium break-words"
                              >
                                {{ option.title }}
                              </p>
                              @if (option.departureTime) {
                                <span
                                  dir="ltr"
                                  class="shrink-0 rounded-md bg-card px-2 py-0.5 text-xs font-semibold tabular-nums text-foreground ring-1 ring-border/70"
                                >
                                  {{ option.departureTime }}
                                </span>
                              }
                            </div>
                            <div
                              class="flex items-center justify-between gap-3 border-t border-border/50 pt-2.5"
                            >
                              <span
                                class="min-w-0 text-sm font-bold tabular-nums text-foreground"
                              >
                                {{ formatToman(option.priceToman) }}
                              </span>
                              <button
                                aioBtn
                                type="button"
                                variant="outline"
                                size="sm"
                                class="min-h-11 shrink-0 gap-1.5 rounded-md border-primary/35 bg-card px-3.5 text-xs font-semibold text-primary hover:bg-primary/5"
                                data-testid="noche-borderless-ticket-link"
                                (click)="openLink(option.title, option.url)"
                              >
                                <aio-icon
                                  [name]="
                                    canPreview(option.url)
                                      ? 'lucideEye'
                                      : 'lucideExternalLink'
                                  "
                                  size="xs"
                                />
                                <span>{{ 'دیدن بلیت' | aioTranslate }}</span>
                              </button>
                            </div>
                          </div>
                        }
                      </section>
                      <section class="space-y-3">
                        <h4 class="text-sm font-semibold">
                          {{ 'اقامتگاه‌ها' | aioTranslate }}
                        </h4>
                        @for (stay of plan.stays; track stay.item.id) {
                          <article
                            class="flex min-w-0 flex-col gap-3 rounded-2xl border border-border/80 bg-background/60 p-3"
                          >
                            <div class="flex min-w-0 gap-3">
                              @if (
                                stay.item.imageUrl &&
                                !brokenImages().has(stay.item.id)
                              ) {
                                <img
                                  class="h-20 w-20 shrink-0 rounded-xl object-cover"
                                  [src]="stay.item.imageUrl"
                                  [alt]="stay.item.title"
                                  loading="lazy"
                                  decoding="async"
                                  referrerpolicy="no-referrer"
                                  (error)="markImageBroken(stay.item.id)"
                                />
                              }
                              <div class="min-w-0 flex-1 space-y-1">
                                <span aioBadge variant="outline">
                                  {{
                                    staySourceLabels[stay.item.source]
                                      | aioTranslate
                                  }}
                                </span>
                                <h5 class="text-sm font-medium break-words">
                                  {{ stay.item.title }}
                                </h5>
                                @if (stay.item.dateSpecificPrice === false) {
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
                                @if (stay.item.rating) {
                                  <p class="text-xs text-muted-foreground">
                                    {{ faNum(stay.item.rating) }}
                                    @if (stay.item.reviewsCount) {
                                      <span>
                                        {{ 'از' | aioTranslate }}
                                        {{ faNum(stay.item.reviewsCount) }}
                                        {{ 'نظر' | aioTranslate }}
                                      </span>
                                    }
                                  </p>
                                }
                                @for (
                                  quote of stay.reviewSnippets;
                                  track quote
                                ) {
                                  <p
                                    class="text-xs leading-6 text-muted-foreground"
                                    data-testid="noche-borderless-review"
                                  >
                                    «{{ quote }}»
                                  </p>
                                }
                              </div>
                            </div>
                            <div
                              class="flex items-center justify-between gap-3 border-t border-border/50 pt-2.5"
                            >
                              <p
                                class="min-w-0 text-sm font-bold tabular-nums text-primary"
                              >
                                {{ formatToman(stay.item.pricePerNightToman) }}
                                <span
                                  class="block text-xs font-normal text-muted-foreground"
                                >
                                  {{ 'هر شب' | aioTranslate }}
                                </span>
                              </p>
                              <button
                                aioBtn
                                type="button"
                                variant="outline"
                                size="sm"
                                class="min-h-11 shrink-0 gap-1.5 rounded-md border-primary/35 bg-card px-3.5 text-xs font-semibold text-primary hover:bg-primary/5"
                                data-testid="noche-borderless-stay-link"
                                (click)="
                                  openLink(stay.item.title, stay.item.url)
                                "
                              >
                                <aio-icon
                                  [name]="
                                    canPreview(stay.item.url)
                                      ? 'lucideEye'
                                      : 'lucideExternalLink'
                                  "
                                  size="xs"
                                />
                                <span>{{
                                  'دیدن اقامتگاه' | aioTranslate
                                }}</span>
                              </button>
                            </div>
                          </article>
                        }
                      </section>
                    </div>
                  }
                </article>
              }
            </div>
          }

          @if (turn.response.kind === 'shopping') {
            <section
              class="grid min-w-0 gap-4"
              data-testid="noche-borderless-shop"
            >
              @for (shop of turn.response.shopping; track $index) {
                @for (item of shop.items; track item.id) {
                  <article
                    class="flex min-w-0 flex-col gap-3 rounded-3xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:p-5"
                  >
                    @if (item.imageUrl && !brokenImages().has(item.id)) {
                      <img
                        class="h-40 w-full rounded-2xl object-cover sm:h-36 sm:w-36"
                        [src]="item.imageUrl"
                        [alt]="item.title"
                        loading="lazy"
                        decoding="async"
                        referrerpolicy="no-referrer"
                        (error)="markImageBroken(item.id)"
                      />
                    }
                    <div
                      class="flex min-w-0 flex-1 flex-col justify-between gap-3"
                    >
                      <div class="space-y-1">
                        <span aioBadge variant="outline">
                          {{ item.source === 'digikala' ? 'دیجی‌کالا' : 'ترب' }}
                        </span>
                        <h3 class="text-base font-bold break-words">
                          {{ item.title }}
                        </h3>
                      </div>
                      <p class="text-lg font-bold text-primary">
                        {{ formatToman(item.priceToman) }}
                      </p>
                      <button
                        aioBtn
                        type="button"
                        class="min-h-11 w-full sm:w-auto"
                        (click)="openLink(item.title, item.url)"
                      >
                        {{ 'دیدن کالا' | aioTranslate }}
                      </button>
                    </div>
                  </article>
                }
              }
            </section>
          }

          <!-- Weather cards -->
          @if (showLegacy(turn.response) && turn.response.weather.length > 0) {
            <section
              class="min-w-0 space-y-2.5"
              data-testid="noche-borderless-weather"
            >
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <aio-icon
                  name="lucideCloudSun"
                  size="sm"
                  class="text-primary"
                />
                <span>{{ 'پیش‌بینی آب‌وهوا' | aioTranslate }}</span>
              </h3>
              <div class="grid min-w-0 gap-3 sm:grid-cols-2">
                @for (w of turn.response.weather; track w.cityName + $index) {
                  @if (w.days.length > 0) {
                    <div
                      class="min-w-0 space-y-2 rounded-2xl border border-border bg-card p-3.5"
                    >
                      <div class="flex items-center justify-between gap-2">
                        <span
                          class="flex items-center gap-1.5 text-sm font-semibold"
                        >
                          <aio-icon
                            name="lucideMapPin"
                            size="xs"
                            class="text-primary"
                          />
                          <span>{{ w.cityName }}</span>
                        </span>
                        <span class="text-xs text-muted-foreground">
                          {{ faNum(w.days.length) }}
                          {{ 'روز' | aioTranslate }}
                        </span>
                      </div>
                      <div class="grid gap-2">
                        @for (day of w.days; track day.date) {
                          <div
                            class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/40 px-3 py-2 text-xs"
                          >
                            <div class="flex min-w-0 items-center gap-2">
                              <aio-icon
                                [name]="weatherIcon(day.conditionKind)"
                                size="sm"
                                class="shrink-0 text-primary"
                              />
                              <div class="min-w-0">
                                <p class="font-medium">{{ day.jalaliDate }}</p>
                                <p class="text-muted-foreground">
                                  {{ day.conditionFa }}
                                  @if (
                                    day.precipitationProbPercent !==
                                      undefined &&
                                    day.precipitationProbPercent > 0
                                  ) {
                                    · {{ 'احتمال بارش' | aioTranslate }}
                                    {{ faNum(day.precipitationProbPercent) }}٪
                                  }
                                </p>
                              </div>
                            </div>
                            <span class="shrink-0 font-bold text-primary">
                              {{ faNum(day.tempMinC) }}° تا
                              {{ faNum(day.tempMaxC) }}°
                            </span>
                          </div>
                        }
                      </div>
                    </div>
                  }
                }
              </div>
            </section>
          }

          <!-- Travel (flights/trains/buses) cards -->
          @if (showLegacy(turn.response) && turn.response.travel.length > 0) {
            <section
              class="min-w-0 space-y-3"
              data-testid="noche-borderless-travel"
            >
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <aio-icon name="lucidePlane" size="sm" class="text-primary" />
                <span>{{ 'بلیط و پروازها (علی‌بابا)' | aioTranslate }}</span>
              </h3>
              @for (
                trip of turn.response.travel;
                track trip.originName + trip.destinationName + $index
              ) {
                @for (day of tripDays(trip); track day.query.date) {
                  @if (day.items.length > 0) {
                    <div class="min-w-0 space-y-2">
                      <div class="flex flex-wrap items-center gap-2 text-xs">
                        <span class="font-semibold">
                          {{ day.originName }} ← {{ day.destinationName }}
                        </span>
                        <span class="text-muted-foreground">
                          {{ day.jalaliDate }}
                        </span>
                        @if (day.lowestPriceToman) {
                          <span aioBadge variant="secondary">
                            {{ 'شروع از:' | aioTranslate }}
                            {{ formatToman(day.lowestPriceToman) }}
                          </span>
                        }
                      </div>
                      <div
                        class="grid min-w-0 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
                      >
                        @for (item of day.items.slice(0, 6); track item.id) {
                          <div
                            class="flex min-w-0 flex-col justify-between gap-2 rounded-2xl border border-border bg-card p-3 shadow-sm"
                          >
                            <div class="flex items-start justify-between gap-2">
                              <div class="min-w-0">
                                <p class="truncate text-sm font-semibold">
                                  {{ item.carrier }}
                                </p>
                                <p
                                  class="truncate text-xs text-muted-foreground"
                                >
                                  {{ item.title }}
                                </p>
                              </div>
                              @if (item.departureTime) {
                                <span class="shrink-0 text-sm font-bold">
                                  {{ item.departureTime }}
                                </span>
                              }
                            </div>
                            <div
                              class="flex items-center justify-between gap-2"
                            >
                              <span class="text-sm font-bold text-primary">
                                {{ formatToman(item.priceToman) }}
                              </span>
                              @if (item.seatsLeft) {
                                <span class="text-xs text-muted-foreground">
                                  {{ faNum(item.seatsLeft) }}
                                  {{ 'صندلی' | aioTranslate }}
                                </span>
                              }
                            </div>
                            <button
                              aioBtn
                              type="button"
                              size="sm"
                              class="min-h-10 w-full gap-1.5 text-xs"
                              (click)="openLink(item.title, item.url)"
                            >
                              <aio-icon
                                [name]="
                                  canPreview(item.url)
                                    ? 'lucideEye'
                                    : 'lucideExternalLink'
                                "
                                size="xs"
                              />
                              <span>{{
                                'مشاهده در علی‌بابا' | aioTranslate
                              }}</span>
                            </button>
                          </div>
                        }
                      </div>
                    </div>
                  }
                }
              }
            </section>
          }

          <!-- Tourism stays (Jabama & Jajiga) cards -->
          @if (showLegacy(turn.response) && turn.response.stays.length > 0) {
            <section
              class="min-w-0 space-y-3"
              data-testid="noche-borderless-stays"
            >
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <aio-icon
                  name="lucideBedDouble"
                  size="sm"
                  class="text-primary"
                />
                <span>{{
                  'اقامتگاه‌ها و ویلاها (جاباما و جاجیگا)' | aioTranslate
                }}</span>
              </h3>
              @for (
                group of turn.response.stays;
                track group.cityName + $index
              ) {
                @if (group.items.length > 0) {
                  <div class="min-w-0 space-y-2">
                    <div class="flex flex-wrap items-center gap-2 text-xs">
                      <span class="font-semibold">{{ group.cityName }}</span>
                      @if (group.checkInJalali && group.checkOutJalali) {
                        <span class="text-muted-foreground">
                          {{ group.checkInJalali }} تا
                          {{ group.checkOutJalali }}
                        </span>
                      }
                      @if (group.lowestPriceToman) {
                        <span aioBadge variant="secondary">
                          {{ 'شروع از:' | aioTranslate }}
                          {{ formatToman(group.lowestPriceToman) }} / شب
                        </span>
                      }
                    </div>
                    <div
                      class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
                    >
                      @for (stay of group.items.slice(0, 6); track stay.id) {
                        <article
                          class="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
                          data-testid="noche-stay-card"
                        >
                          <div
                            class="relative flex aspect-[16/10] items-center justify-center bg-muted/40"
                          >
                            @if (
                              stay.imageUrl && !brokenImages().has(stay.id)
                            ) {
                              <img
                                class="size-full object-cover"
                                [src]="stay.imageUrl"
                                [alt]="stay.title"
                                loading="lazy"
                                decoding="async"
                                referrerpolicy="no-referrer"
                                (error)="markImageBroken(stay.id)"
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
                              {{ staySourceLabels[stay.source] | aioTranslate }}
                            </span>
                            @if (stay.rating) {
                              <span
                                class="absolute end-2 top-2 inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-0.5 text-xs font-medium"
                              >
                                <aio-icon
                                  name="lucideStar"
                                  size="xs"
                                  class="text-amber-500"
                                />
                                {{ faNum(stay.rating) }}
                              </span>
                            }
                          </div>
                          <div class="flex min-w-0 flex-1 flex-col gap-2 p-3">
                            <h4
                              class="line-clamp-2 min-h-10 text-sm leading-5 font-medium break-words"
                              [title]="stay.title"
                            >
                              {{ stay.title }}
                            </h4>
                            <p
                              class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
                            >
                              <span>{{ stay.city }}</span>
                              @if (stay.guestsMax) {
                                <span
                                  >· تا
                                  {{ faNum(stay.guestsMax) }}
                                  نفر</span
                                >
                              }
                              @if (stay.bedrooms) {
                                <span
                                  >·
                                  {{ faNum(stay.bedrooms) }}
                                  خواب</span
                                >
                              }
                            </p>
                            <div class="mt-auto space-y-0.5">
                              <p class="text-sm font-bold text-primary">
                                {{ formatToman(stay.pricePerNightToman) }}
                                <span
                                  class="text-xs font-normal text-muted-foreground"
                                >
                                  / شب
                                </span>
                              </p>
                              @if (stay.totalPriceText) {
                                <p
                                  class="truncate text-xs text-muted-foreground"
                                >
                                  {{ stay.totalPriceText }}
                                </p>
                              } @else if (stay.dateSpecificPrice === false) {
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
                              size="sm"
                              class="min-h-10 w-full gap-1.5 text-xs"
                              (click)="openLink(stay.title, stay.url)"
                            >
                              <aio-icon
                                [name]="
                                  canPreview(stay.url)
                                    ? 'lucideEye'
                                    : 'lucideExternalLink'
                                "
                                size="xs"
                              />
                              <span>
                                {{ 'دیدن در' | aioTranslate }}
                                {{
                                  staySourceLabels[stay.source] | aioTranslate
                                }}
                              </span>
                            </button>
                          </div>
                        </article>
                      }
                    </div>
                  </div>
                }
              }
            </section>
          }

          <!-- Shopping & Divar cards -->
          @if (
            showLegacy(turn.response) &&
            (turn.response.shopping.length > 0 ||
              turn.response.divar.length > 0)
          ) {
            <section
              class="min-w-0 space-y-3"
              data-testid="noche-borderless-catalog"
            >
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <aio-icon
                  name="lucideShoppingBag"
                  size="sm"
                  class="text-primary"
                />
                <span>{{ 'کالاها و آگهی‌ها' | aioTranslate }}</span>
              </h3>
              <div
                class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
              >
                @for (shop of turn.response.shopping; track $index) {
                  @for (item of shop.items.slice(0, 6); track item.id) {
                    <article
                      class="flex min-w-0 flex-col justify-between gap-2 rounded-2xl border border-border bg-card p-3 shadow-sm"
                    >
                      <div class="space-y-1">
                        <span aioBadge variant="outline">
                          {{ item.source === 'digikala' ? 'دیجی‌کالا' : 'ترب' }}
                        </span>
                        <h4
                          class="line-clamp-2 text-sm font-medium break-words"
                        >
                          {{ item.title }}
                        </h4>
                      </div>
                      <p class="text-sm font-bold text-primary">
                        {{ formatToman(item.priceToman) }}
                      </p>
                      <button
                        aioBtn
                        type="button"
                        size="sm"
                        class="min-h-10 w-full gap-1.5 text-xs"
                        (click)="openLink(item.title, item.url)"
                      >
                        <aio-icon
                          [name]="
                            canPreview(item.url)
                              ? 'lucideEye'
                              : 'lucideExternalLink'
                          "
                          size="xs"
                        />
                        <span>{{ 'مشاهده در فروشگاه' | aioTranslate }}</span>
                      </button>
                    </article>
                  }
                }
                @for (dv of turn.response.divar; track $index) {
                  @for (item of dv.items.slice(0, 6); track item.id) {
                    <article
                      class="flex min-w-0 flex-col justify-between gap-2 rounded-2xl border border-border bg-card p-3 shadow-sm"
                    >
                      <div class="space-y-1">
                        <span aioBadge variant="outline">
                          {{ 'دیوار' | aioTranslate }} · {{ dv.cityName }}
                        </span>
                        <h4
                          class="line-clamp-2 text-sm font-medium break-words"
                        >
                          {{ item.title }}
                        </h4>
                        @if (item.placeText) {
                          <p class="truncate text-xs text-muted-foreground">
                            {{ item.placeText }}
                          </p>
                        }
                      </div>
                      <p class="text-sm font-bold text-primary">
                        @if (item.priceText) {
                          {{ item.priceText }}
                        } @else if (item.priceToman !== undefined) {
                          {{ formatToman(item.priceToman) }}
                        }
                      </p>
                      <button
                        aioBtn
                        type="button"
                        size="sm"
                        class="min-h-10 w-full gap-1.5 text-xs"
                        (click)="openLink(item.title, item.url)"
                      >
                        <aio-icon
                          [name]="
                            canPreview(item.url)
                              ? 'lucideEye'
                              : 'lucideExternalLink'
                          "
                          size="xs"
                        />
                        <span>{{ 'دیدن در دیوار' | aioTranslate }}</span>
                      </button>
                    </article>
                  }
                }
              </div>
            </section>
          }

          <!-- Market prices strip -->
          @if (showLegacy(turn.response) && turn.response.prices) {
            @let market = turn.response.prices;
            <section
              class="min-w-0 space-y-2.5"
              data-testid="noche-borderless-prices"
            >
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <aio-icon name="lucideCoins" size="sm" class="text-primary" />
                <span
                  >{{ 'نرخ روز طلا و ارز' | aioTranslate }} ({{
                    market.source
                  }})</span
                >
              </h3>
              <div class="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4">
                @for (quote of market.items.slice(0, 8); track quote.id) {
                  @if (!quote.unavailable && quote.value > 0) {
                    <div class="rounded-xl border border-border bg-card p-2.5">
                      <p class="truncate text-xs text-muted-foreground">
                        {{ quote.label }}
                      </p>
                      <p class="mt-0.5 text-sm font-bold text-primary">
                        {{ faNum(quote.value) }}
                        <span class="text-xs font-normal">
                          {{ quote.unit === 'usd' ? 'دلار' : 'تومان' }}
                        </span>
                      </p>
                    </div>
                  }
                }
              </div>
            </section>
          }
        </article>
      }
    </div>
  `,
})
export class NocheBorderlessPanel {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly errorHandler = inject(ErrorHandler);
  private readonly session = inject(NocheSession).for(
    inject(AuthStore).user()?.id,
  );

  readonly preview = output<{ title: string; url: string }>();

  protected readonly maxPrompt = MAX_BORDERLESS_PROMPT;
  protected readonly examples = BORDERLESS_EXAMPLES;
  protected readonly staySourceLabels = STAY_SOURCE_LABELS;

  protected readonly prompt = this.session.borderlessPrompt;
  protected readonly running = this.session.borderlessRunning;
  protected readonly turns = this.session.borderlessTurns;
  protected readonly brokenImages = signal<ReadonlySet<string>>(new Set());
  private readonly openedPlans = signal<ReadonlySet<string>>(new Set());
  protected readonly transportChoices = [
    { value: 'flight', label: 'پرواز' },
    { value: 'train', label: 'قطار' },
    { value: 'bus', label: 'اتوبوس' },
    { value: 'personal', label: 'وسیله شخصی' },
  ] as const;

  constructor() {
    effect(() => {
      const pending = this.session.pendingBorderlessPrompt();
      if (!pending) return;
      untracked(() => {
        this.session.pendingBorderlessPrompt.set(null);
        this.prompt.set(pending);
        void this.runPrompt(pending);
      });
    });
  }

  protected useExample(text: string): void {
    this.prompt.set(text);
    void this.runPrompt(text);
  }

  protected submitOnEnter(event: Event): void {
    const key = event as KeyboardEvent;
    if (key.shiftKey || key.isComposing) return;
    event.preventDefault();
    void this.runPrompt(this.prompt());
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    void this.runPrompt(this.prompt());
  }

  /** Runs a free-form prompt through «بدون مرز»; also callable from the main Noche prompt box. */
  async runPrompt(raw: string): Promise<void> {
    const text = raw.trim();
    if (!text || this.running()) return;

    // Turns are stored newest-first for display; send chronological order to the API.
    const history: NocheBorderlessTurn[] = [...this.turns()]
      .reverse()
      .slice(-5)
      .flatMap((t): NocheBorderlessTurn[] => [
        { role: 'user', content: t.prompt.slice(0, 4000) },
        { role: 'assistant', content: t.response.answer.slice(0, 4000) },
      ]);

    this.running.set(true);
    try {
      const response = await firstValueFrom(
        this.http.post<NocheBorderlessResponse>(
          `${this.api}/noche/borderless`,
          {
            prompt: text,
            ...(history.length ? { history } : {}),
          },
        ),
      );
      this.turns.update((prev) => [
        { id: `${Date.now()}-${prev.length}`, prompt: text, response },
        ...prev,
      ]);
      this.prompt.set('');
    } catch (error) {
      if (aiUpgradeReason(error)) return;
      this.reportError(error);
      const fallback =
        error instanceof HttpErrorResponse &&
        (error.status === 502 || error.status === 504 || error.status === 524)
          ? 'پاسخ «نوچه من» دیر رسید یا ارتباط قطع شد؛ چند لحظه بعد دوباره امتحان کن.'
          : 'درخواست «نوچه من» الان انجام نشد؛ چند لحظه بعد دوباره امتحان کن.';
      aioToast.error(apiErrorMessage(error, fallback));
    } finally {
      this.running.set(false);
    }
  }

  /** Reports unexpected failures to GlitchTip without sending user prompts or response bodies. */
  private reportError(error: unknown): void {
    let detail: string;
    if (error instanceof HttpErrorResponse) {
      if (error.status === 401) return;
      const body = error.error as
        { code?: unknown; message?: unknown } | null | undefined;
      if (error.status === 429 && body?.code === 'AI_QUOTA_REACHED') return;
      const hasMessage =
        typeof body?.message === 'string' ||
        (Array.isArray(body?.message) && typeof body.message[0] === 'string');
      if (error.status === 0) {
        detail = 'HTTP 0 (network)';
      } else if (hasMessage) {
        detail = `HTTP ${error.status}`;
      } else if (error.status === 200) {
        detail = 'HTTP 200 (parse)';
      } else {
        detail = `HTTP ${error.status} (non-json)`;
      }
    } else {
      const kind =
        error instanceof Error && error.name ? error.name : typeof error;
      detail = `client: ${kind}`;
    }
    const reported = new Error(detail);
    reported.name = 'NocheBorderlessError';
    reported.stack = undefined;
    this.errorHandler.handleError(reported);
  }

  protected reset(): void {
    this.turns.set([]);
    this.prompt.set('');
  }

  protected callBadgeClass(call: NocheBorderlessToolCall): string {
    if (call.status === 'ok')
      return 'border-primary/30 bg-primary/10 text-primary';
    if (call.status === 'error')
      return 'border-destructive/30 bg-destructive/10 text-destructive';
    return 'border-border bg-muted/60 text-muted-foreground';
  }

  protected weatherIcon(kind: NocheWeatherKind): string {
    return WEATHER_ICONS[kind] ?? 'lucideCloudSun';
  }

  protected tripDays(
    trip: NocheTravelResult | NocheTravelRangeResult,
  ): NocheTravelResult[] {
    return 'days' in trip ? trip.days : [trip];
  }

  protected canPreview(url: string): boolean {
    return previewableUrl(url) !== null;
  }

  protected openLink(title: string, url: string): void {
    if (previewableUrl(url)) {
      this.preview.emit({ title, url });
      return;
    }
    globalThis.open?.(url, '_blank', 'noopener,noreferrer');
  }

  protected markImageBroken(id: string): void {
    this.brokenImages.update((set) => new Set(set).add(id));
  }

  protected formatToman(amount: number): string {
    return `${faGrouped(amount)} تومان`;
  }

  protected faNum(value: number | null | undefined): string {
    if (value === null || value === undefined) return '';
    return faGrouped(value);
  }

  protected showLegacy(response: NocheBorderlessResponse): boolean {
    return !response.kind || response.kind === 'other';
  }

  /** Model text can contain markdown. The page shows plain words only. */
  protected plainAnswer(text: string): string {
    return text
      .replace(/\*\*/g, '')
      .replace(/^#{1,6}\s*/gm, '')
      .trim();
  }

  protected planOpen(turnId: string, tier: string): boolean {
    return this.openedPlans().has(`${turnId}:${tier}`);
  }

  protected togglePlan(turnId: string, tier: string): void {
    const key = `${turnId}:${tier}`;
    this.openedPlans.update((set) => {
      const next = new Set(set);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  protected transportHeading(plan: NocheBorderlessPlan): string {
    if (plan.transport === 'train') return 'قطارهای پیشنهادی';
    if (plan.transport === 'bus') return 'اتوبوس‌های پیشنهادی';
    if (plan.transport === 'personal') return 'رفت‌وآمد';
    return 'پروازهای پیشنهادی';
  }

  protected submitClarification(event: Event): void {
    event.preventDefault();
    const data = new FormData(event.target as HTMLFormElement);
    const bits: string[] = [];
    const destination = String(data.get('destination') ?? '').trim();
    if (destination) bits.push(`مقصد ${destination}`);
    const origin = String(data.get('origin') ?? '').trim();
    if (origin) bits.push(`از ${origin}`);
    const transport = String(data.get('transport') ?? '');
    const transportLabel = this.transportChoices.find(
      (choice) => choice.value === transport,
    )?.label;
    if (transportLabel) bits.push(`با ${transportLabel}`);
    const party = String(data.get('party') ?? '').trim();
    if (party) bits.push(`${party} نفر`);
    const dates = String(data.get('dates') ?? '').trim();
    if (dates) bits.push(dates);
    if (bits.length === 0) {
      this.skipClarification();
      return;
    }
    void this.runPrompt(bits.join('، '));
  }

  protected skipClarification(): void {
    void this.runPrompt('خودت با پیش‌فرض بهینه جواب بده');
  }
}

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** Persian digits with an Arabic thousands separator, independent of the runtime locale. */
function faGrouped(value: number): string {
  if (!Number.isFinite(value)) return '';
  const negative = value < 0;
  const [whole, frac] = Math.abs(value).toString().split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u066C');
  const body = frac ? `${grouped}\u066B${frac}` : grouped;
  const mapped = body.replace(
    /\d/g,
    (digit) => FA_DIGITS[Number(digit)] ?? digit,
  );
  return negative ? `−${mapped}` : mapped;
}
