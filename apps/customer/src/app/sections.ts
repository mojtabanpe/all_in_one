import {
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AioButton,
  AioCard,
  AioIcon,
  AioSwitch,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import { AuthStore } from '@all-in-one/web/shared';
import {
  availableMobileNavSections,
  MOBILE_NAV_LIMIT,
  resolveMobileNavSections,
  type MobileNavSection,
} from '@all-in-one/shared/schemas';
import { lucideChevronLeft } from '@ng-icons/lucide';
import { sectionIcons, sections } from './section-navigation';

@Component({
  selector: 'customer-sections',
  imports: [AioButton, AioCard, AioIcon, AioTranslate, RouterLink],
  providers: [provideIcons({ ...sectionIcons, lucideChevronLeft })],
  template: `
    <div class="mx-auto max-w-lg space-y-5">
      <h1 class="aio-page-title">{{ 'همهٔ بخش‌ها' | aioTranslate }}</h1>
      @if (query()?.get('noche') === 'unavailable') {
        <p role="status" class="text-sm text-muted-foreground">
          {{ 'نوچه موقتاً در دسترس نیست.' | aioTranslate }}
        </p>
      }
      <ul aioCard class="gap-0 px-3 py-1">
        @for (section of catalog(); track section.key) {
          <li class="not-last:border-border not-last:border-b">
            <a
              aioBtn
              variant="ghost"
              [routerLink]="section.available ? section.link : '/account'"
              [fragment]="section.available ? undefined : 'enabled-applets'"
              class="h-auto min-h-16 w-full justify-start gap-3 px-2 py-2 text-start"
            >
              <span
                class="bg-accent text-accent-foreground grid size-10 shrink-0 place-items-center rounded-xl"
              >
                <aio-icon [name]="section.icon" />
              </span>
              <span class="flex min-w-0 flex-1 flex-col items-start">
                <span class="text-base font-semibold">{{
                  section.label | aioTranslate
                }}</span>
                <span class="text-muted-foreground text-xs">
                  {{
                    (section.available
                      ? section.description
                      : 'در تنظیمات فعال کن'
                    ) | aioTranslate
                  }}
                </span>
              </span>
              <aio-icon
                name="lucideChevronLeft"
                size="sm"
                class="text-muted-foreground ltr:rotate-180"
              />
            </a>
          </li>
        }
      </ul>
    </div>
  `,
})
export class SectionsPage {
  protected readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  private readonly auth = inject(AuthStore);
  protected readonly catalog = computed(() => {
    const user = this.auth.user();
    const available = availableMobileNavSections(
      user?.enabledApplets,
      user?.role,
      user?.nocheAvailable,
    );
    return sections
      .filter(
        (section) => section.key !== 'noche' || available.includes('noche'),
      )
      .map((section) => ({
        ...section,
        available: available.includes(section.key),
      }));
  });
}

@Component({
  selector: 'customer-mobile-navigation-settings',
  imports: [AioButton, AioCard, AioIcon, AioSwitch, AioTranslate, RouterLink],
  providers: [provideIcons({ ...sectionIcons, lucideChevronLeft })],
  template: `
    <div class="mx-auto max-w-lg space-y-5">
      <a aioBtn variant="ghost" routerLink="/account" class="min-h-11">
        <aio-icon name="lucideChevronLeft" size="sm" class="rtl:rotate-180" />
        {{ 'تنظیمات' | aioTranslate }}
      </a>
      <header class="space-y-1">
        <h1 class="aio-page-title">{{ 'نوار پایین' | aioTranslate }}</h1>
        <p id="mobile-nav-help" class="text-muted-foreground text-sm">
          {{ 'حداکثر ۳ بخش برای دسترسی سریع انتخاب کن.' | aioTranslate }}
        </p>
      </header>
      <form class="space-y-4" (submit)="$event.preventDefault(); save()">
        <fieldset
          aioCard
          aria-describedby="mobile-nav-help"
          class="gap-0 px-3 py-1"
        >
          <legend class="sr-only">
            {{ 'بخش‌های نوار پایین' | aioTranslate }}
          </legend>
          @for (option of options(); track option.key) {
            <div
              class="not-last:border-border flex min-h-14 items-center justify-between gap-4 px-2 not-last:border-b"
            >
              <label
                class="flex min-h-11 flex-1 cursor-pointer items-center gap-3"
                [attr.for]="'mobile-nav-' + option.key"
              >
                <span
                  class="bg-accent text-accent-foreground grid size-9 shrink-0 place-items-center rounded-lg"
                >
                  <aio-icon [name]="option.icon" size="sm" />
                </span>
                {{ option.label | aioTranslate }}
              </label>
              <aio-switch
                [inputId]="'mobile-nav-' + option.key"
                [aria-label]="option.label"
                [checked]="selected().includes(option.key)"
                [disabled]="
                  saving() || (!selected().includes(option.key) && atLimit())
                "
                (checkedChange)="toggle(option.key, $event)"
              />
            </div>
          }
        </fieldset>
        <p class="text-muted-foreground text-sm">
          {{ 'همهٔ بخش‌ها از منوی «بخش‌ها» در دسترس‌اند.' | aioTranslate }}
        </p>
        @if (message(); as status) {
          <p
            role="status"
            class="text-sm"
            [class.text-destructive]="status.failed"
          >
            {{ status.label | aioTranslate }}
          </p>
        }
        <button
          aioBtn
          type="submit"
          class="min-h-11 w-full"
          [disabled]="saving() || !dirty()"
        >
          {{ (saving() ? 'در حال ذخیره…' : 'ذخیرهٔ چیدمان') | aioTranslate }}
        </button>
      </form>
    </div>
  `,
})
export class MobileNavigationSettingsPage {
  private readonly auth = inject(AuthStore);
  private readonly available = computed(() => {
    const user = this.auth.user();
    return availableMobileNavSections(
      user?.enabledApplets,
      user?.role,
      user?.nocheAvailable,
    );
  });
  private readonly saved = computed(() =>
    resolveMobileNavSections(
      this.auth.user()?.mobileNavSections,
      this.available(),
    ),
  );
  protected readonly options = computed(() =>
    sections.filter((section) => this.available().includes(section.key)),
  );
  protected readonly selected = linkedSignal(() => this.saved());
  protected readonly atLimit = computed(
    () => this.selected().length === MOBILE_NAV_LIMIT,
  );
  protected readonly dirty = computed(() => {
    const saved = this.saved();
    const selected = this.selected();
    return (
      saved.length !== selected.length ||
      selected.some((section) => !saved.includes(section))
    );
  });
  protected readonly saving = signal(false);
  protected readonly message = signal<{
    label: string;
    failed?: boolean;
  } | null>(null);

  protected toggle(section: MobileNavSection, checked: boolean): void {
    const selected = this.selected();
    if (this.saving() || !this.available().includes(section)) return;
    if (checked && (this.atLimit() || selected.includes(section))) return;
    this.selected.set(
      checked
        ? [...selected, section]
        : selected.filter((item) => item !== section),
    );
    this.message.set(null);
  }

  protected async save(): Promise<void> {
    if (this.saving() || !this.dirty()) return;
    this.saving.set(true);
    this.message.set(null);
    try {
      await this.auth.updateMobileNav(this.selected());
      this.message.set({ label: 'چیدمان ذخیره شد.' });
    } catch {
      this.message.set({
        label: 'چیدمان ذخیره نشد. دوباره تلاش کن.',
        failed: true,
      });
    } finally {
      this.saving.set(false);
    }
  }
}
