import { HttpClient, httpResource } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  lucideBell,
  lucideBellOff,
  lucideCompass,
  lucideExternalLink,
  lucidePin,
  lucidePlane,
  lucideRefreshCw,
  lucideSearch,
  lucideShoppingBag,
  lucideSparkles,
  lucideTrash2,
} from '@ng-icons/lucide';
import {
  type NocheDomain,
  type NocheShoppingResult,
  type NocheShoppingSource,
  type NocheTravelMode,
  type NocheTravelResult,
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
  aioToast,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import {
  API_BASE_URL,
  apiErrorMessage,
  AssistantStore,
} from '@all-in-one/web/shared';

function tomorrowIso(): string {
  const d = new Date(Date.now() + 86_400_000);
  return d.toISOString().slice(0, 10);
}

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
    AioTranslate,
  ],
  providers: [
    provideIcons({
      lucideBell,
      lucideBellOff,
      lucideCompass,
      lucideExternalLink,
      lucidePin,
      lucidePlane,
      lucideRefreshCw,
      lucideSearch,
      lucideShoppingBag,
      lucideSparkles,
      lucideTrash2,
    }),
  ],
  template: `
    <div class="aio-applet-layout mx-auto max-w-5xl space-y-6 pb-24">
      <header
        class="flex flex-wrap items-start justify-between gap-4 border-b border-border/60 pb-5"
      >
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <aio-icon name="lucideCompass" size="lg" class="text-primary" />
            <h1 class="text-2xl font-bold tracking-tight">
              {{ 'نوچه' | aioTranslate }}
            </h1>
            <span aioBadge variant="secondary">
              {{ 'فقط ادمین (پیش‌نمایش)' | aioTranslate }}
            </span>
          </div>
          <p class="text-sm text-muted-foreground">
            {{
              'دستیار جست‌وجوی خرید (دیجی‌کالا و ترب)، بلیط و مسافرت، و داشبورد کارت‌های رصد زنده'
                | aioTranslate
            }}
          </p>
        </div>

        <button
          aioBtn
          type="button"
          class="min-h-11 gap-2"
          (click)="openAssistant()"
        >
          <aio-icon name="lucideSparkles" size="sm" />
          <span>{{ 'گفت‌وگو با نوچه' | aioTranslate }}</span>
        </button>
      </header>

      <!-- Quick search & pin card -->
      <section aioCard class="space-y-5 p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap gap-2">
            <button
              aioBtn
              type="button"
              class="min-h-11 gap-2"
              [variant]="activeTab() === 'shopping' ? 'default' : 'outline'"
              (click)="activeTab.set('shopping')"
            >
              <aio-icon name="lucideShoppingBag" size="sm" />
              <span>{{ 'خرید (دیجی‌کالا و ترب)' | aioTranslate }}</span>
            </button>
            <button
              aioBtn
              type="button"
              class="min-h-11 gap-2"
              [variant]="activeTab() === 'travel' ? 'default' : 'outline'"
              (click)="activeTab.set('travel')"
            >
              <aio-icon name="lucidePlane" size="sm" />
              <span>{{ 'بلیط و مسافرت' | aioTranslate }}</span>
            </button>
          </div>
        </div>

        @if (activeTab() === 'shopping') {
          <form
            class="grid gap-3 sm:grid-cols-12"
            (submit)="runShoppingSearch($event)"
          >
            <div class="space-y-1.5 sm:col-span-5">
              <label aioLabel for="noche-shop-query">{{
                'نام کالا یا مدل' | aioTranslate
              }}</label>
              <input
                aioInput
                id="noche-shop-query"
                type="text"
                class="min-h-11 w-full"
                [value]="shopQuery()"
                (input)="shopQuery.set($any($event.target).value)"
                placeholder="مثلاً: گوشی سامسونگ A55"
              />
            </div>

            <div class="space-y-1.5 sm:col-span-3">
              <label aioLabel for="noche-shop-budget">{{
                'سقف بودجه (تومان)' | aioTranslate
              }}</label>
              <input
                aioInput
                id="noche-shop-budget"
                type="number"
                min="0"
                class="min-h-11 w-full"
                [value]="shopMaxBudget()"
                (input)="shopMaxBudget.set($any($event.target).value)"
                placeholder="مثلاً: 100000000"
              />
            </div>

            <div class="space-y-1.5 sm:col-span-2">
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

            <div class="flex items-end sm:col-span-2">
              <button
                aioBtn
                type="submit"
                class="min-h-11 w-full gap-2"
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

          @if (shoppingResult(); as result) {
            <div class="space-y-3 border-t border-border/60 pt-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 text-sm">
                  <span class="font-medium">
                    {{ result.items.length.toLocaleString('fa-IR') }}
                    {{ 'گزینهٔ برتر' | aioTranslate }}
                  </span>
                  @if (result.lowestPriceToman) {
                    <span aioBadge variant="secondary">
                      {{ 'کمترین قیمت:' | aioTranslate }}
                      {{ formatToman(result.lowestPriceToman) }}
                    </span>
                  }
                  @if (result.cached) {
                    <span aioBadge variant="outline">{{
                      'از کش مشترک' | aioTranslate
                    }}</span>
                  }
                </div>

                <button
                  aioBtn
                  type="button"
                  variant="outline"
                  class="min-h-11 gap-2"
                  [disabled]="pinning()"
                  (click)="pinShopping(result)"
                >
                  <aio-icon name="lucidePin" size="sm" />
                  <span>{{ 'پین در داشبورد رصد' | aioTranslate }}</span>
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
                <div class="grid gap-3 sm:grid-cols-2">
                  @for (item of result.items; track item.id) {
                    <article
                      class="flex flex-col justify-between gap-2 rounded-2xl border border-border/60 bg-background/60 p-3.5"
                    >
                      <div class="space-y-1">
                        <div class="flex items-center justify-between gap-2">
                          <span aioBadge variant="outline">
                            {{
                              item.source === 'digikala' ? 'دیجی‌کالا' : 'ترب'
                            }}
                          </span>
                          @if (item.shopText) {
                            <span class="text-xs text-muted-foreground">{{
                              item.shopText
                            }}</span>
                          } @else if (item.rating) {
                            <span class="text-xs text-muted-foreground"
                              >امتیاز
                              {{ item.rating.toLocaleString('fa-IR') }}</span
                            >
                          }
                        </div>
                        <h3 class="line-clamp-2 text-sm font-medium leading-6">
                          {{ item.title }}
                        </h3>
                      </div>

                      <div class="flex items-center justify-between gap-2 pt-1">
                        <span class="text-sm font-bold text-primary">
                          {{ formatToman(item.priceToman) }}
                        </span>
                        <a
                          aioBtn
                          variant="ghost"
                          class="min-h-11 gap-1.5 text-xs"
                          [href]="item.url"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{{ 'مشاهده' | aioTranslate }}</span>
                          <aio-icon name="lucideExternalLink" size="xs" />
                        </a>
                      </div>
                    </article>
                  }
                </div>
              }
            </div>
          }
        } @else {
          <form
            class="grid gap-3 sm:grid-cols-12"
            (submit)="runTravelSearch($event)"
          >
            <div class="space-y-1.5 sm:col-span-2">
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

            <div class="space-y-1.5 sm:col-span-2">
              <label aioLabel for="noche-travel-origin">{{
                'مبدا' | aioTranslate
              }}</label>
              <input
                aioInput
                id="noche-travel-origin"
                type="text"
                class="min-h-11 w-full"
                [value]="travelOrigin()"
                (input)="travelOrigin.set($any($event.target).value)"
                placeholder="تهران"
              />
            </div>

            <div class="space-y-1.5 sm:col-span-2">
              <label aioLabel for="noche-travel-dest">{{
                'مقصد' | aioTranslate
              }}</label>
              <input
                aioInput
                id="noche-travel-dest"
                type="text"
                class="min-h-11 w-full"
                [value]="travelDest()"
                (input)="travelDest.set($any($event.target).value)"
                placeholder="کرمان"
              />
            </div>

            <div class="space-y-1.5 sm:col-span-3">
              <label aioLabel for="noche-travel-date">{{
                'تاریخ حرکت' | aioTranslate
              }}</label>
              <aio-date-input
                inputId="noche-travel-date"
                [value]="travelDate()"
                (valueChange)="travelDate.set($event || travelDate())"
              />
            </div>

            <div class="space-y-1.5 sm:col-span-1">
              <label aioLabel for="noche-travel-pax">{{
                'مسافر' | aioTranslate
              }}</label>
              <input
                aioInput
                id="noche-travel-pax"
                type="number"
                min="1"
                max="9"
                class="min-h-11 w-full"
                [value]="travelPassengers()"
                (input)="travelPassengers.set($any($event.target).value)"
              />
            </div>

            <div class="flex items-end sm:col-span-2">
              <button
                aioBtn
                type="submit"
                class="min-h-11 w-full gap-2"
                [disabled]="
                  searching() || !travelOrigin().trim() || !travelDest().trim()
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

          @if (travelResult(); as result) {
            <div class="space-y-3 border-t border-border/60 pt-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 text-sm">
                  <span class="font-medium">
                    {{ result.originName }} به {{ result.destinationName }}
                  </span>
                  @if (result.lowestPriceToman) {
                    <span aioBadge variant="secondary">
                      {{ 'شروع از:' | aioTranslate }}
                      {{ formatToman(result.lowestPriceToman) }}
                    </span>
                  }
                  @if (result.cached) {
                    <span aioBadge variant="outline">{{
                      'از کش مشترک' | aioTranslate
                    }}</span>
                  }
                </div>

                <button
                  aioBtn
                  type="button"
                  variant="outline"
                  class="min-h-11 gap-2"
                  [disabled]="pinning()"
                  (click)="pinTravel(result)"
                >
                  <aio-icon name="lucidePin" size="sm" />
                  <span>{{ 'پین در داشبورد رصد' | aioTranslate }}</span>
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
                    'در این تاریخ بلیطی پیدا نشد؛ می‌توانید این مسیر را پین کنید تا در داشبورد رصد بماند.'
                      | aioTranslate
                  }}
                </p>
              } @else {
                <div class="grid gap-3 sm:grid-cols-2">
                  @for (item of result.items; track item.id) {
                    <article
                      class="flex flex-col justify-between gap-2 rounded-2xl border border-border/60 bg-background/60 p-3.5"
                    >
                      <div class="space-y-1">
                        <div class="flex items-center justify-between gap-2">
                          <span aioBadge variant="outline">{{
                            item.carrier
                          }}</span>
                          <span class="text-xs text-muted-foreground">
                            @if (item.departureTime) {
                              ساعت {{ item.departureTime }}
                            }
                            @if (item.seatsLeft) {
                              ، {{ item.seatsLeft.toLocaleString('fa-IR') }}
                              صندلی
                            }
                          </span>
                        </div>
                        <h3 class="text-sm font-medium">{{ item.title }}</h3>
                      </div>

                      <div class="flex items-center justify-between gap-2 pt-1">
                        <span class="text-sm font-bold text-primary">
                          {{ formatToman(item.priceToman) }}
                        </span>
                        <a
                          aioBtn
                          variant="ghost"
                          class="min-h-11 gap-1.5 text-xs"
                          [href]="item.url"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{{ 'خرید در علی‌بابا' | aioTranslate }}</span>
                          <aio-icon name="lucideExternalLink" size="xs" />
                        </a>
                      </div>
                    </article>
                  }
                </div>
              }
            </div>
          }
        }
      </section>

      <!-- Watch cards dashboard ("رصدهای من") -->
      <section class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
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
                'بالا یک کالا یا بلیط جست‌وجو کنید و روی «پین در داشبورد رصد» بزنید، یا از دستیار نوچه بخواهید آن را پین کند.'
                  | aioTranslate
              }}
            </p>
          </section>
        } @else {
          <div class="grid gap-4 md:grid-cols-2">
            @for (watch of watchList(); track watch.id) {
              <article aioCard class="flex flex-col justify-between gap-4 p-4">
                <div class="space-y-3">
                  <div class="flex items-start justify-between gap-2">
                    <div class="space-y-1">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span aioBadge variant="secondary">
                          {{ watch.domain === 'shopping' ? 'خرید' : 'بلیط' }}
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
                      <h3 class="text-base font-semibold leading-6">
                        {{ watch.title }}
                      </h3>
                    </div>

                    <div class="flex items-center gap-1">
                      <button
                        aioBtn
                        type="button"
                        variant="ghost"
                        size="icon"
                        class="size-11"
                        [attr.aria-label]="'به‌روزرسانی' | aioTranslate"
                        [disabled]="busyWatchId() === watch.id"
                        (click)="refreshWatch(watch.id)"
                      >
                        <aio-icon name="lucideRefreshCw" size="sm" />
                      </button>
                      <button
                        aioBtn
                        type="button"
                        variant="ghost"
                        size="icon"
                        class="size-11 text-destructive"
                        [attr.aria-label]="'حذف کارت رصد' | aioTranslate"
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
                    } @else {
                      <span class="text-sm text-muted-foreground">
                        {{ 'موجود نیست / در انتظار بررسی' | aioTranslate }}
                      </span>
                    }
                    <span class="text-xs text-muted-foreground">
                      {{ watch.resultCount.toLocaleString('fa-IR') }}
                      {{ 'گزینه' | aioTranslate }}
                      @if (watch.lastCheckedAt) {
                        ، بررسی: {{ formatCheckedAt(watch.lastCheckedAt) }}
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
                    <ul class="space-y-1.5 border-t border-border/50 pt-2.5">
                      @for (
                        item of watch.topItems.slice(0, 3);
                        track item.url + item.title
                      ) {
                        <li
                          class="flex items-center justify-between gap-2 text-xs"
                        >
                          <a
                            class="min-w-0 flex-1 truncate hover:underline"
                            [href]="item.url"
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {{ item.title }}
                          </a>
                          <span class="shrink-0 font-medium">
                            {{ formatToman(item.priceToman) }}
                          </span>
                        </li>
                      }
                    </ul>
                  }
                </div>

                <!-- Explicit opt-in "خبرم کن" control -->
                <div class="space-y-2.5 border-t border-border/60 pt-3">
                  <div class="flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2 text-xs">
                      <aio-icon
                        [name]="
                          watch.notifyOnChange ? 'lucideBell' : 'lucideBellOff'
                        "
                        size="sm"
                        [class]="
                          watch.notifyOnChange
                            ? 'text-primary'
                            : 'text-muted-foreground'
                        "
                      />
                      <span class="font-medium">{{
                        'خبرم کن (هشدار افت قیمت یا باز شدن بلیط)'
                          | aioTranslate
                      }}</span>
                    </div>
                    <aio-switch
                      [checked]="watch.notifyOnChange"
                      [disabled]="busyWatchId() === watch.id"
                      [aria-label]="'خبرم کن' | aioTranslate"
                      (checkedChange)="toggleNotify(watch, $event)"
                    />
                  </div>

                  @if (watch.notifyOnChange) {
                    <div class="flex items-center gap-2">
                      <input
                        aioInput
                        type="number"
                        min="0"
                        class="min-h-11 flex-1 text-xs"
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
                        class="min-h-11 text-xs"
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
    </div>
  `,
})
export class NochePage {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly assistant = inject(AssistantStore);

  protected readonly activeTab = signal<NocheDomain>('shopping');
  protected readonly searching = signal(false);
  protected readonly pinning = signal(false);
  protected readonly busyWatchId = signal<string | null>(null);

  // Shopping form state
  protected readonly shopQuery = signal('');
  protected readonly shopMaxBudget = signal('');
  protected readonly shopSource = signal<'all' | NocheShoppingSource>('all');
  protected readonly shoppingResult = signal<NocheShoppingResult | null>(null);

  // Travel form state
  protected readonly travelMode = signal<NocheTravelMode>('flight');
  protected readonly travelOrigin = signal('تهران');
  protected readonly travelDest = signal('کرمان');
  protected readonly travelDate = signal(tomorrowIso());
  protected readonly travelPassengers = signal('1');
  protected readonly travelResult = signal<NocheTravelResult | null>(null);

  // Per-watch target price draft values
  protected readonly targetDrafts = signal<Record<string, string>>({});

  protected readonly watches = httpResource<NocheWatchDto[]>(
    () => `${this.api}/noche/watches`,
  );
  protected readonly watchList = computed(() =>
    this.watches.hasValue() ? this.watches.value() : [],
  );

  protected openAssistant(): void {
    this.assistant.ask('سلام نوچه! می‌خوام برام یه خرید یا بلیط رو بگردی.');
  }

  protected async runShoppingSearch(event: Event): Promise<void> {
    event.preventDefault();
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
        sort: 'cheapest' as const,
      };
      const result = await firstValueFrom(
        this.http.post<NocheShoppingResult>(
          `${this.api}/noche/search/shopping`,
          body,
        ),
      );
      this.shoppingResult.set(result);
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'جست‌وجوی خرید با خطا مواجه شد.'));
    } finally {
      this.searching.set(false);
    }
  }

  protected async runTravelSearch(event: Event): Promise<void> {
    event.preventDefault();
    const origin = this.travelOrigin().trim();
    const destination = this.travelDest().trim();
    if (!origin || !destination) return;

    this.searching.set(true);
    try {
      const pax = Math.min(
        Math.max(Number(this.travelPassengers()) || 1, 1),
        9,
      );
      const result = await firstValueFrom(
        this.http.post<NocheTravelResult>(`${this.api}/noche/search/travel`, {
          mode: this.travelMode(),
          origin,
          destination,
          date: this.travelDate(),
          passengers: pax,
        }),
      );
      this.travelResult.set(result);
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'جست‌وجوی بلیط با خطا مواجه شد.'));
    } finally {
      this.searching.set(false);
    }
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
