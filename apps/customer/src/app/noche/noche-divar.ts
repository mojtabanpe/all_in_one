import { HttpClient } from '@angular/common/http';
import {
  Component,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  lucideExternalLink,
  lucideEye,
  lucideImageOff,
  lucideMapPin,
  lucidePin,
  lucideSearch,
} from '@ng-icons/lucide';
import {
  type NocheDivarCategory,
  type NocheDivarQuery,
  type NocheDivarResult,
  type NocheWatchDto,
} from '@all-in-one/shared/schemas';
import {
  AioBadge,
  AioButton,
  AioIcon,
  AioInput,
  AioLabel,
  AioNativeSelect,
  AioNativeSelectOption,
  AioSpinner,
  aioToast,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import {
  API_BASE_URL,
  apiErrorMessage,
  AuthStore,
} from '@all-in-one/web/shared';
import { NocheSession } from './noche-session';
import { type NochePreviewTarget, previewableUrl } from './noche-preview';

/** Divar categories offered in the form, with Persian labels. */
export const DIVAR_CATEGORY_LABELS: Record<NocheDivarCategory, string> = {
  'real-estate': 'همهٔ املاک',
  'apartment-sell': 'خرید آپارتمان',
  'apartment-rent': 'اجارهٔ آپارتمان',
  vehicles: 'همهٔ وسایل نقلیه',
  cars: 'خودرو',
  motorcycles: 'موتورسیکلت',
  'electronic-devices': 'همهٔ کالای دیجیتال',
  'mobile-phones': 'موبایل',
  laptops: 'لپ‌تاپ',
  'home-kitchen': 'خانه و آشپزخانه',
  services: 'خدمات',
  'tools-materials-equipment': 'ابزار و تجهیزات',
  jobs: 'استخدام',
};

/** A search the AI step built; `seq` makes the same query run again. */
export interface NocheDivarRequest {
  query: NocheDivarQuery;
  seq: number;
}

const SECONDARY_BTN =
  'min-h-11 gap-2 border-primary/30 text-primary hover:bg-primary/10';

/** Divar classifieds search inside Noocheh: read-only, no login, no phone numbers. */
@Component({
  selector: 'customer-noche-divar',
  imports: [
    AioBadge,
    AioButton,
    AioIcon,
    AioInput,
    AioLabel,
    AioNativeSelect,
    AioNativeSelectOption,
    AioSpinner,
    AioTranslate,
  ],
  providers: [
    provideIcons({
      lucideExternalLink,
      lucideEye,
      lucideImageOff,
      lucideMapPin,
      lucidePin,
      lucideSearch,
    }),
  ],
  template: `
    @if (showDetails()) {
      <form
        id="noche-details"
        class="grid min-w-0 gap-3 rounded-2xl border border-border bg-muted/30 p-3.5 sm:grid-cols-12"
        data-testid="noche-divar-form"
        (submit)="runSearch($event)"
      >
        <div class="min-w-0 space-y-1.5 sm:col-span-4">
          <label aioLabel for="noche-divar-query">{{
            'دنبال چه آگهی‌ای هستی؟' | aioTranslate
          }}</label>
          <input
            aioInput
            id="noche-divar-query"
            type="text"
            maxlength="120"
            class="min-h-11 w-full min-w-0"
            [value]="query()"
            (input)="query.set($any($event.target).value)"
            placeholder="مثلاً: پژو ۲۰۷ یا یخچال"
          />
        </div>

        <div class="min-w-0 space-y-1.5 sm:col-span-3">
          <label aioLabel for="noche-divar-city">{{
            'شهر' | aioTranslate
          }}</label>
          <input
            aioInput
            id="noche-divar-city"
            type="text"
            maxlength="60"
            class="min-h-11 w-full min-w-0"
            [value]="city()"
            (input)="city.set($any($event.target).value)"
            placeholder="تهران"
          />
        </div>

        <div class="min-w-0 space-y-1.5 sm:col-span-5">
          <label aioLabel for="noche-divar-category">{{
            'دسته' | aioTranslate
          }}</label>
          <aio-native-select
            inputId="noche-divar-category"
            [value]="category()"
            (valueChange)="category.set($any($event))"
          >
            <option aioNativeSelectOption value="">
              {{ 'همهٔ دسته‌ها' | aioTranslate }}
            </option>
            @for (slug of categories; track slug) {
              <option aioNativeSelectOption [value]="slug">
                {{ categoryLabels[slug] | aioTranslate }}
              </option>
            }
          </aio-native-select>
        </div>

        <div class="min-w-0 space-y-1.5 sm:col-span-3">
          <label aioLabel for="noche-divar-min">{{
            'حداقل قیمت (تومان)' | aioTranslate
          }}</label>
          <input
            aioInput
            id="noche-divar-min"
            type="number"
            inputmode="numeric"
            min="0"
            class="min-h-11 w-full min-w-0"
            [value]="minPrice()"
            (input)="minPrice.set($any($event.target).value)"
          />
        </div>

        <div class="min-w-0 space-y-1.5 sm:col-span-3">
          <label aioLabel for="noche-divar-max">{{
            'حداکثر قیمت (تومان)' | aioTranslate
          }}</label>
          <input
            aioInput
            id="noche-divar-max"
            type="number"
            inputmode="numeric"
            min="0"
            class="min-h-11 w-full min-w-0"
            [value]="maxPrice()"
            (input)="maxPrice.set($any($event.target).value)"
          />
        </div>

        <div class="flex items-end sm:col-span-6">
          <button
            aioBtn
            type="submit"
            class="min-h-11 w-full gap-2 sm:w-auto"
            [disabled]="searching() || !query().trim() || !city().trim()"
          >
            @if (searching()) {
              <aio-spinner size="sm" />
            } @else {
              <aio-icon name="lucideSearch" size="sm" />
            }
            <span>{{ 'جست‌وجو در دیوار' | aioTranslate }}</span>
          </button>
        </div>
      </form>
    }

    @if (searching() && !result()) {
      <div class="flex justify-center py-8"><aio-spinner /></div>
    }

    @if (result(); as res) {
      <div class="min-w-0 space-y-3" data-testid="noche-divar-results">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            <span class="font-medium break-words">
              «{{ res.query.query }}» {{ 'در' | aioTranslate }}
              {{ res.cityName }}
            </span>
            <span class="text-muted-foreground">
              {{ res.items.length.toLocaleString('fa-IR') }}
              {{ 'آگهی' | aioTranslate }}
            </span>
            @if (res.lowestPriceToman) {
              <span aioBadge variant="secondary">
                {{ 'کمترین قیمت:' | aioTranslate }}
                {{ formatToman(res.lowestPriceToman) }}
              </span>
            }
            @if (searching()) {
              <aio-spinner size="sm" />
            }
          </div>

          @if (res.items.length > 0 || res.warnings.length === 0) {
            <button
              aioBtn
              type="button"
              variant="outline"
              [class]="secondaryBtn"
              [disabled]="pinning()"
              (click)="pin(res)"
            >
              <aio-icon name="lucidePin" size="sm" />
              <span>{{ 'پین در رصدهای من' | aioTranslate }}</span>
            </button>
          }
        </div>

        @for (warning of res.warnings; track warning) {
          <p
            class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
          >
            {{ warning }}
          </p>
        }

        @if (res.items.length === 0) {
          @if (res.warnings.length === 0) {
            <p class="text-sm text-muted-foreground">
              {{ 'آگهی‌ای با این فیلتر پیدا نشد.' | aioTranslate }}
            </p>
          }
        } @else {
          <p class="text-xs text-muted-foreground">
            {{
              'قیمت‌ها پیشنهاد فروشنده‌اند. شمارهٔ تماس فقط در خود دیوار دیده می‌شود.'
                | aioTranslate
            }}
          </p>
          <div class="grid min-w-0 gap-3 sm:grid-cols-2">
            @for (item of res.items; track item.id) {
              <article
                class="flex min-w-0 gap-3 rounded-2xl border border-border bg-card p-3 shadow-sm"
                data-testid="noche-divar-item"
              >
                <div
                  class="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted"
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
                </div>
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <h3
                    class="line-clamp-2 text-sm leading-6 font-medium break-words"
                    [title]="item.title"
                  >
                    {{ item.title }}
                  </h3>
                  @if (item.priceText) {
                    <p class="text-sm font-bold break-words text-primary">
                      {{ item.priceText }}
                    </p>
                  } @else if (item.priceToman) {
                    <p class="text-sm font-bold text-primary">
                      {{ formatToman(item.priceToman) }}
                    </p>
                  }
                  @if (item.detail) {
                    <p class="truncate text-xs text-muted-foreground">
                      {{ item.detail }}
                    </p>
                  }
                  @if (item.placeText) {
                    <p
                      class="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
                    >
                      <aio-icon
                        name="lucideMapPin"
                        size="xs"
                        class="shrink-0"
                      />
                      <span class="truncate">{{ item.placeText }}</span>
                    </p>
                  }
                  @if (canPreview(item.url)) {
                    <button
                      aioBtn
                      type="button"
                      variant="outline"
                      [class]="secondaryBtn + ' mt-auto w-full text-xs'"
                      (click)="
                        preview.emit({ title: item.title, url: item.url })
                      "
                    >
                      <aio-icon name="lucideEye" size="sm" />
                      <span>{{ 'دیدن آگهی در دیوار' | aioTranslate }}</span>
                    </button>
                  } @else {
                    <a
                      aioBtn
                      variant="outline"
                      [class]="secondaryBtn + ' mt-auto w-full text-xs'"
                      [href]="item.url"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>{{ 'دیدن آگهی در دیوار' | aioTranslate }}</span>
                      <aio-icon name="lucideExternalLink" size="sm" />
                    </a>
                  }
                </div>
              </article>
            }
          </div>
        }
      </div>
    } @else if (!searching() && !showDetails()) {
      <p class="py-4 text-center text-sm text-muted-foreground">
        {{
          'بالا بنویس در کدام شهر دنبال چه آگهی‌ای هستی، یا «جزئیات جست‌وجو» رو باز کن.'
            | aioTranslate
        }}
      </p>
    }
  `,
})
export class NocheDivarPanel {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);

  readonly showDetails = input(false);
  /** A search built by Noocheh's AI step; runs once per `seq`. */
  readonly request = input<NocheDivarRequest | null>(null);
  readonly pinned = output<NocheWatchDto>();
  /** A search finished; Noocheh's personal suggestions change with it (PG-050). */
  readonly searched = output<void>();
  /** Opens a Divar listing inside the shared Noocheh preview iframe (PG-053). */
  readonly preview = output<NochePreviewTarget>();

  protected canPreview(url: string): boolean {
    return previewableUrl(url) !== null;
  }

  protected readonly secondaryBtn = SECONDARY_BTN;
  protected readonly categories = Object.keys(
    DIVAR_CATEGORY_LABELS,
  ) as NocheDivarCategory[];
  protected readonly categoryLabels = DIVAR_CATEGORY_LABELS;

  /** Kept while the user visits other tabs (PG-051). */
  private readonly session = inject(NocheSession).for(
    inject(AuthStore).user()?.id,
  );
  protected readonly query = this.session.divarQuery;
  protected readonly city = this.session.divarCity;
  protected readonly category = this.session.divarCategory;
  protected readonly minPrice = this.session.divarMinPrice;
  protected readonly maxPrice = this.session.divarMaxPrice;
  protected readonly searching = signal(false);
  protected readonly pinning = signal(false);
  protected readonly result = this.session.divarResult;
  protected readonly brokenImages = signal<ReadonlySet<string>>(new Set());

  constructor() {
    effect(() => {
      const req = this.request();
      // Coming back to the tab must not search again for a request already handled (PG-051).
      if (!req || req === this.session.divarHandled) return;
      this.session.divarHandled = req;
      untracked(() => {
        this.fill(req.query);
        void this.search();
      });
    });
  }

  private fill(q: NocheDivarQuery): void {
    this.query.set(q.query);
    this.city.set(q.city);
    this.category.set(q.category ?? '');
    this.minPrice.set(q.minPriceToman ? String(q.minPriceToman) : '');
    this.maxPrice.set(q.maxPriceToman ? String(q.maxPriceToman) : '');
  }

  protected async runSearch(event: Event): Promise<void> {
    event.preventDefault();
    await this.search();
  }

  private buildQuery(): NocheDivarQuery | null {
    const query = this.query().trim();
    const city = this.city().trim();
    if (!query || !city) return null;
    const price = (raw: string) => {
      const n = Math.round(Number(raw));
      return raw.trim() && Number.isFinite(n) && n > 0 ? n : undefined;
    };
    let min = price(this.minPrice());
    let max = price(this.maxPrice());
    if (min !== undefined && max !== undefined && min > max)
      [min, max] = [max, min];
    const category = this.category();
    return {
      query,
      city,
      ...(category ? { category } : {}),
      ...(min !== undefined ? { minPriceToman: min } : {}),
      ...(max !== undefined ? { maxPriceToman: max } : {}),
    };
  }

  private async search(): Promise<void> {
    const body = this.buildQuery();
    if (!body) return;
    this.searching.set(true);
    try {
      const res = await firstValueFrom(
        this.http.post<NocheDivarResult>(
          `${this.api}/noche/search/divar`,
          body,
        ),
      );
      this.brokenImages.set(new Set());
      this.result.set(res);
      this.searched.emit();
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'جست‌وجوی دیوار با خطا مواجه شد.'));
    } finally {
      this.searching.set(false);
    }
  }

  protected async pin(res: NocheDivarResult): Promise<void> {
    this.pinning.set(true);
    try {
      const watch = await firstValueFrom(
        this.http.post<NocheWatchDto>(`${this.api}/noche/watches`, {
          domain: 'divar',
          divar: res.query,
          // Strictly OFF until the user turns on «خبرم کن».
          notifyOnChange: false,
        }),
      );
      aioToast.success('در داشبورد «رصدهای من» پین شد (هشدار خاموش است).');
      this.pinned.emit(watch);
    } catch (error) {
      aioToast.error(apiErrorMessage(error, 'پین کردن کارت رصد ناموفق بود.'));
    } finally {
      this.pinning.set(false);
    }
  }

  protected markImageBroken(id: string): void {
    this.brokenImages.update((ids) => new Set(ids).add(id));
  }

  protected formatToman(amount: number): string {
    return `${amount.toLocaleString('fa-IR')} تومان`;
  }
}
