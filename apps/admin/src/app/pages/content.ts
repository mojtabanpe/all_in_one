import { httpResource } from '@angular/common/http';
import { Component, computed, inject } from '@angular/core';
import type {
  DialogueUsage,
  StarterDeck,
} from '@all-in-one/applets/english-learning/contracts';
import {
  type Diet,
  MEAL_TYPE_LABELS,
  type Recipe,
  type WorkoutProgram,
} from '@all-in-one/applets/health/contracts';
import {
  AioButton,
  AioCardDirectives,
  AioTranslate,
  AioCatalogCard,
  type AioCatalogItem,
  AioLocale,
} from '@all-in-one/ui';
import { API_BASE_URL } from '@all-in-one/web/shared';

interface Catalog {
  title: string;
  description: string;
  items: AioCatalogItem[];
}

/** Read-only view of the applet catalogs seeded in the database. */
@Component({
  selector: 'admin-content',
  imports: [AioButton, AioCardDirectives, AioCatalogCard, AioTranslate],
  template: `
    <div class="flex flex-col gap-4">
      <h1 class="text-2xl font-bold">{{ 'محتوای اپلت‌ها' | aioTranslate }}</h1>
      @if (dialogues.error()) {
        <section aioCard size="sm">
          <div aioCardContent class="flex flex-wrap items-center gap-3">
            <p role="alert">
              {{ 'گزارش گفتگوهای آمادهٔ شدوینگ دریافت نشد.' | aioTranslate }}
            </p>
            <button
              aioBtn
              type="button"
              variant="outline"
              class="min-h-11"
              (click)="dialogues.reload()"
            >
              {{ 'تلاش دوباره' | aioTranslate }}
            </button>
          </div>
        </section>
      }
      <div class="grid gap-3 md:grid-cols-2">
        @for (catalog of catalogs(); track catalog.title) {
          <section
            aioCatalogCard
            [title]="catalog.title | aioTranslate"
            [description]="catalog.description | aioTranslate"
            [items]="catalog.items"
          ></section>
        }
      </div>
    </div>
  `,
})
export class Content {
  protected readonly locale = inject(AioLocale);

  private readonly api = inject(API_BASE_URL);
  protected readonly decks = httpResource<StarterDeck[]>(
    () => `${this.api}/english/starter-decks`,
  );
  /** Use of the ready shadowing dialogues (staff excluded): which to write more of. */
  protected readonly dialogues = httpResource<DialogueUsage[]>(
    () => `${this.api}/english/dialogues/usage`,
  );
  protected readonly diets = httpResource<Diet[]>(
    () => `${this.api}/health/diets`,
  );
  protected readonly recipes = httpResource<Recipe[]>(
    () => `${this.api}/health/recipes`,
  );
  protected readonly programs = httpResource<WorkoutProgram[]>(
    () => `${this.api}/health/programs`,
  );
  /** No card until the report arrives: a pending or failed request is not zero use. */
  private readonly dialogueCatalog = computed<Catalog[]>(() => {
    if (!this.dialogues.hasValue()) return [];
    const rows = this.dialogues.value();
    return [
      {
        title: 'گفتگوهای آماده شدوینگ',
        description: `${this.locale.number(rows.length)} گفتگو، به ترتیب بیشترین باز شدن`,
        items: rows.map((d) => ({
          id: d.slug,
          title: d.title,
          badge: d.level,
          badgeDirection: 'ltr',
          description: [
            `${this.locale.number(d.opens)} بار باز شده (${this.locale.number(d.users)} کاربر)`,
            `${this.locale.number(d.finishes)} بار تا آخر`,
            d.avgScore === null
              ? 'بدون نمره'
              : `میانگین نمره ${this.locale.number(d.avgScore)}`,
            `۷ روز اخیر: ${this.locale.number(d.opens7d)}`,
          ].join('، '),
        })),
      },
    ];
  });
  protected readonly catalogs = computed<readonly Catalog[]>(() => [
    {
      title: 'دسته‌های آماده انگلیسی',
      description: `${this.locale.number((this.decks.value() ?? []).length)} دسته`,
      items: (this.decks.value() ?? []).map((d) => ({
        id: d.slug,
        title: d.title,
        badge: `${d.level}، ${this.locale.number(d.cardCount)}`,
        badgeDirection: 'ltr',
      })),
    },
    ...this.dialogueCatalog(),
    {
      title: 'رژیم‌ها',
      description: `${this.locale.number((this.diets.value() ?? []).length)} رژیم`,
      items: (this.diets.value() ?? []).map((d) => ({
        id: d.slug,
        title: d.name,
        description: d.summary,
      })),
    },
    {
      title: 'دستور پخت‌ها',
      description: `${this.locale.number((this.recipes.value() ?? []).length)} دستور`,
      items: (this.recipes.value() ?? []).map((r) => ({
        id: r.slug,
        title: r.title,
        badge: `${MEAL_TYPE_LABELS[r.mealType]}، ${this.locale.number(r.calories)}`,
        badgeVariant: 'secondary',
      })),
    },
    {
      title: 'برنامه‌های تمرینی',
      description: `${this.locale.number((this.programs.value() ?? []).length)} برنامه`,
      items: (this.programs.value() ?? []).map((p) => ({
        id: p.slug,
        title: p.title,
      })),
    },
  ]);
}
