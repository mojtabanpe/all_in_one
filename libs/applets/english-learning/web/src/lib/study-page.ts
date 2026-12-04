import {
  Component,
  computed,
  effect,
  HostListener,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  type Card,
  cardParts,
  type Deck,
  previewInterval,
  type Rating,
  RATING_LABELS,
} from '@all-in-one/applets/english-learning/contracts';
import {
  AioTranslate,
  AioButton,
  AioConfirm,
  AioIcon,
  AioProgressDirectives,
  AioSkeleton,
  provideIcons,
  AioEmptyState,
  AioSectionHeading,
  AioSkeletonLines,
  AioLocale,
  AioNotifications,
  AioInAppNotifications,
} from '@all-in-one/ui';
import { englishErrorMessage as apiErrorMessage } from './english-locale';
import {
  lucideBookOpen,
  lucideListChecks,
  lucidePartyPopper,
  lucideTarget,
  lucideTrash2,
  lucideVolume2,
  lucideX,
  lucideZap,
} from '@ng-icons/lucide';
import { EnglishApi, exampleLines } from './english-api';
import { Tts } from './tts';

/** 3D rating buttons: each recolours spartan's --primary on itself (literal for Tailwind). */
const RATING_STYLE: Record<
  Rating,
  { variant: 'default' | 'outline'; class: string; key: string }
> = {
  again: {
    variant: 'default',
    key: '1',
    class:
      '[--primary:var(--destructive)] [--primary-edge:color-mix(in_oklch,var(--destructive)_72%,black)]',
  },
  hard: { variant: 'outline', key: '2', class: '' },
  good: { variant: 'default', key: '3', class: '' },
  easy: {
    variant: 'default',
    key: '4',
    class:
      '[--primary:var(--gem)] [--primary-edge:color-mix(in_oklch,var(--gem)_72%,black)]',
  },
};
const POINTS: Record<Rating, number> = {
  again: 2,
  hard: 6,
  good: 10,
  easy: 12,
};

/** Study a deck's due cards (Recall study page) as a Duolingo-style session. */
@Component({
  selector: 'english-learning-study',
  imports: [
    AioButton,
    AioIcon,
    AioProgressDirectives,
    AioSkeleton,
    RouterLink,
    AioEmptyState,
    AioSectionHeading,
    AioSkeletonLines,
    AioTranslate,
  ],
  providers: [
    provideIcons({
      lucideBookOpen,
      lucideListChecks,
      lucidePartyPopper,
      lucideTarget,
      lucideTrash2,
      lucideVolume2,
      lucideX,
      lucideZap,
    }),
  ],
  template: `
    <div
      class="applet-english lx-stage mx-auto flex min-w-0 min-h-[calc(100dvh-var(--bottom-nav-space)-6rem)] w-full max-w-lg flex-col gap-6 md:min-h-[calc(100dvh-80px-4rem)] [@media(max-height:800px)]:gap-4"
    >
      <!-- md+: the shell header (80px) and top padding (2.5rem) sit above this
           stage, so it leaves 1.5rem under the bottom buttons instead of
           pushing them past the fold. Short screens get a smaller card and
           gaps so the rating buttons on the back fit too (PG-022). -->
      <header class="flex items-center gap-3">
        <a
          aioBtn
          variant="ghost"
          size="icon"
          routerLink=".."
          [attr.aria-label]="'End review' | aioTranslate"
        >
          <aio-icon name="lucideX" />
        </a>
        <div
          aioProgress
          class="bg-muted h-4 flex-1 rounded-full"
          [value]="progress()"
          [attr.aria-label]="'Review progress' | aioTranslate"
        >
          <div aioProgressIndicator class="rounded-full"></div>
        </div>
        @if (queue().length) {
          <span class="text-muted-foreground text-sm">{{
            fa(queue().length) | aioTranslate
          }}</span>
        }
      </header>

      @if (loading()) {
        <div aioSkeleton class="h-5 w-40 rounded-lg" aria-hidden="true"></div>
        <div
          aioSkeleton
          class="min-h-64 rounded-3xl"
          [attr.aria-label]="'Loading review' | aioTranslate"
          role="status"
        ></div>
        <div
          class="flex justify-center gap-2"
          aria-hidden="true"
          aioSkeletonLines
          [lines]="['size-12 rounded-2xl', 'size-12 rounded-2xl']"
        ></div>
        <div aioSkeleton class="h-12 rounded-2xl" aria-hidden="true"></div>
      } @else if (loadError()) {
        <div
          class="lx-glass rounded-3xl"
          aioEmptyState
          [title]="'Unable to load review' | aioTranslate"
          [description]="loadError() | aioTranslate"
          [level]="1"
        >
          <button aioBtn (click)="load()">{{ 'Again' | aioTranslate }}</button>
        </div>
      } @else if (current(); as card) {
        <h1 class="text-muted-foreground text-sm font-bold">
          {{ currentDeckName() }}
        </h1>
        <button
          type="button"
          class="lx-glass flex min-h-64 flex-col items-center justify-center gap-4 rounded-3xl p-6 text-center [@media(max-height:800px)]:min-h-40"
          (click)="toggle()"
          [attr.aria-label]="
            (flipped() ? 'Show front' : 'Show answer') | aioTranslate
          "
          aria-live="polite"
        >
          @if (flipped()) {
            @if (parts(card).unit; as u) {
              <span
                class="bg-accent text-accent-foreground rounded-full px-2 text-xs"
                dir="ltr"
                >{{ u }}</span
              >
            }
            <span dir="ltr" class="text-xl font-semibold">{{
              parts(card).body | aioTranslate
            }}</span>
          } @else {
            <span dir="ltr" lang="en" class="text-4xl font-bold">{{
              card.front
            }}</span>
          }
        </button>

        <div class="flex items-center justify-center gap-2">
          <button
            aioBtn
            size="icon-lg"
            class="size-12 rounded-2xl [--primary:var(--gem)]"
            (click)="speak()"
            [attr.aria-label]="'Pronunciation' | aioTranslate"
          >
            <aio-icon name="lucideVolume2" />
          </button>
          @if (examples().length) {
            <button
              aioBtn
              variant="outline"
              (click)="examplesOpen.update((o) => !o)"
              [attr.aria-expanded]="examplesOpen()"
            >
              <aio-icon name="lucideListChecks" size="sm" />
              {{
                (examplesOpen() ? 'Hide examples' : 'Examples') | aioTranslate
              }}
            </button>
          }
          <button
            aioBtn
            variant="ghost"
            size="icon"
            class="text-destructive"
            (click)="deleteCurrent()"
            [attr.aria-label]="'Delete this card' | aioTranslate"
          >
            <aio-icon name="lucideTrash2" size="sm" />
          </button>
        </div>
        @if (examplesOpen()) {
          <ul
            dir="ltr"
            lang="en"
            class="lx-glass text-muted-foreground flex list-disc flex-col gap-1 rounded-2xl py-3 ps-8 pe-4 text-sm"
          >
            @for (line of examples(); track $index) {
              <li>{{ line }}</li>
            }
          </ul>
        }

        <div class="mt-auto flex flex-col gap-3">
          @if (flipped()) {
            <p class="text-sm font-bold">
              {{ 'How well did you remember?' | aioTranslate }}
            </p>
            <div
              class="grid grid-cols-2 gap-3"
              role="group"
              [attr.aria-label]="'How well did you remember?' | aioTranslate"
            >
              @for (r of ratings; track r) {
                <button
                  aioBtn
                  size="lg"
                  class="h-auto min-h-14 flex-col gap-0 rounded-2xl py-2"
                  [variant]="style[r].variant"
                  [class]="style[r].class"
                  [disabled]="busy()"
                  [attr.aria-keyshortcuts]="style[r].key"
                  (click)="rate(r)"
                >
                  <span>{{ labels[r] | aioTranslate }}</span>
                  <span class="text-xs font-normal opacity-80">{{
                    previewFor(r) | aioTranslate
                  }}</span>
                </button>
              }
            </div>
          } @else {
            <button
              aioBtn
              size="lg"
              class="h-14 w-full rounded-2xl"
              (click)="toggle()"
            >
              {{ 'Show answer' | aioTranslate }}
            </button>
          }
        </div>
      } @else if (reviewed() > 0) {
        <section
          class="flex flex-1 flex-col items-center justify-center gap-6 text-center"
          aria-live="polite"
        >
          <div
            class="bg-primary/15 text-primary flex size-24 items-center justify-center rounded-full"
          >
            <aio-icon name="lucidePartyPopper" size="xl" />
          </div>
          <div
            class="flex flex-col gap-2"
            aioSectionHeading
            [title]="'Well done! You did it' | aioTranslate"
            [description]="
              (isAllDecks()
                ? 'You finished reviewing all due cards. Come back tomorrow to keep your streak going.'
                : 'You finished reviewing this deck. Come back tomorrow to keep your streak going.'
              ) | aioTranslate
            "
            [level]="1"
            titleClass="text-primary text-3xl font-bold"
            descriptionClass="text-muted-foreground"
            textClass="flex flex-col gap-1"
          ></div>
          <div class="grid w-full grid-cols-3 gap-3">
            @for (tile of summary(); track tile.label) {
              <div
                class="flex flex-col overflow-hidden rounded-2xl border-2"
                [style.border-color]="tile.color"
              >
                <span
                  class="py-1 text-sm font-bold text-white"
                  [style.background-color]="tile.color"
                  >{{ tile.label | aioTranslate }}</span
                >
                <span
                  class="flex items-center justify-center gap-1 py-3 text-lg font-bold"
                  [style.color]="tile.color"
                >
                  <aio-icon [name]="tile.icon" size="sm" />{{
                    tile.value | aioTranslate
                  }}</span
                >
              </div>
            }
          </div>
          <div class="mt-auto flex w-full flex-col gap-3">
            <a
              aioBtn
              size="lg"
              class="h-14 w-full rounded-2xl"
              routerLink=".."
              >{{ 'Continue' | aioTranslate }}</a
            >
            <a
              aioBtn
              size="lg"
              variant="outline"
              class="min-h-11 w-full rounded-2xl"
              [routerLink]="practiceLink()"
              [queryParams]="{ mode: 'shadowing' }"
            >
              <aio-icon name="lucideVolume2" size="sm" />
              {{ 'Ready conversation' | aioTranslate }}
            </a>
          </div>
        </section>
      } @else {
        <div
          class="lx-glass rounded-3xl"
          aioEmptyState
          [title]="'No cards due right now' | aioTranslate"
          [description]="'Add new cards or come back later.' | aioTranslate"
          [level]="1"
          icon="lucideBookOpen"
          iconClass="text-primary"
        >
          <a aioBtn routerLink="..">{{
            (isAllDecks() ? 'Back to library' : 'Back to deck') | aioTranslate
          }}</a>
        </div>
      }
    </div>
  `,
})
export class StudyPage {
  protected readonly locale = inject(AioLocale);

  private readonly notifications = inject(AioNotifications);

  /** Route param, bound by withComponentInputBinding(). */
  readonly id = input<string>();
  private readonly api = inject(EnglishApi);
  private readonly tts = inject(Tts);
  private readonly confirm = inject(AioConfirm);
  private readonly route = inject(ActivatedRoute);
  private readonly inApp = inject(AioInAppNotifications, { optional: true });

  protected readonly ratings: Rating[] = ['again', 'hard', 'good', 'easy'];
  protected readonly labels = RATING_LABELS;
  protected readonly style = RATING_STYLE;
  protected readonly deck = signal<Deck | null>(null);
  private readonly decksById = signal<ReadonlyMap<string, Deck>>(new Map());
  protected readonly queue = signal<Card[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal('');
  protected readonly flipped = signal(false);
  protected readonly examplesOpen = signal(false);
  protected readonly busy = signal(false);
  protected readonly reviewed = signal(0);
  private readonly startCount = signal(0);
  private readonly remembered = signal(0);
  private readonly points = signal(0);

  protected readonly fa = (n: number) => this.locale.number(n);
  protected readonly parts = cardParts;
  protected readonly current = computed(() => this.queue()[0] ?? null);
  protected readonly isAllDecks = computed(() => !this.deckId());
  protected readonly practiceLink = computed(() =>
    this.isAllDecks() ? '../practice' : '../../../practice',
  );
  protected readonly currentDeckName = computed(() => {
    const card = this.current();
    return (
      (card ? this.decksById().get(card.deckId)?.name : undefined) ??
      this.deck()?.name ??
      ''
    );
  });
  protected readonly examples = computed(() =>
    exampleLines(this.current()?.examples ?? ''),
  );
  protected readonly progress = computed(() => {
    const total = this.startCount();
    return total
      ? Math.min(100, ((total - this.queue().length) / total) * 100)
      : 0;
  });
  protected readonly summary = computed(() => [
    {
      label: 'Points',
      value: this.locale.number(this.points()),
      icon: 'lucideZap',
      color: 'var(--streak)',
    },
    {
      label: 'Review',
      value: this.locale.number(this.reviewed()),
      icon: 'lucideBookOpen',
      color: 'var(--gem)',
    },
    {
      label: 'Recall',
      value: `${this.locale.number(Math.round((this.remembered() / Math.max(this.reviewed(), 1)) * 100))}%`,
      icon: 'lucideTarget',
      color: 'var(--primary)',
    },
  ]);

  /** At least one card was reviewed and none is left: the end screen. */
  private readonly sessionDone = computed(
    () => !this.loading() && !this.current() && this.reviewed() > 0,
  );

  constructor() {
    // The reminder sheet exists on the server only after the first review, so ask for it now, not on the next visit.
    effect(() => {
      if (this.sessionDone()) untracked(() => this.inApp?.requestCheck());
    });
    queueMicrotask(() => this.load());
  }

  private deckId(): string {
    return this.id() ?? this.route.snapshot.paramMap.get('id') ?? '';
  }

  protected async load() {
    this.loading.set(true);
    this.loadError.set('');
    try {
      const deckId = this.deckId();
      if (deckId) {
        const [deck, due] = await Promise.all([
          this.api.deck(deckId),
          this.api.cards(deckId, true),
        ]);
        this.deck.set(deck);
        this.decksById.set(new Map([[deck.id, deck]]));
        this.queue.set(due);
        this.startCount.set(due.length);
      } else {
        const [decks, due] = await Promise.all([
          this.api.decks(),
          this.api.cards(undefined, true),
        ]);
        this.deck.set(null);
        this.decksById.set(new Map(decks.map((d) => [d.id, d])));
        const deckOrder = new Map(
          [...decks]
            .sort((a, b) => b.due - a.due)
            .map((d, index) => [d.id, index]),
        );
        const ordered = [...due].sort(
          (a, b) =>
            (deckOrder.get(a.deckId) ?? Number.MAX_SAFE_INTEGER) -
            (deckOrder.get(b.deckId) ?? Number.MAX_SAFE_INTEGER),
        );
        this.queue.set(ordered);
        this.startCount.set(ordered.length);
      }
    } catch (error) {
      this.loadError.set(apiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  protected toggle() {
    if (this.busy()) return;
    this.examplesOpen.set(false);
    this.flipped.update((f) => !f);
  }

  protected previewFor(rating: Rating): string {
    const card = this.current();
    return card ? previewInterval(card, rating) : '';
  }

  protected speak() {
    const card = this.current();
    if (card)
      void this.tts.speak(this.flipped() ? cardParts(card).body : card.front);
  }

  protected async rate(rating: Rating) {
    const card = this.current();
    if (!card || this.busy() || !this.flipped()) return;
    this.busy.set(true);
    try {
      const updated = await this.api.review(card.id, rating);
      this.examplesOpen.set(false);
      this.reviewed.update((n) => n + 1);
      this.points.update((p) => p + POINTS[rating]);
      if (rating === 'good' || rating === 'easy')
        this.remembered.update((n) => n + 1);
      this.flipped.set(false);
      // A fresh leech leaves the queue instead of cycling back.
      if (updated.suspended) {
        this.notifications.info(
          'This card was repeatedly forgotten and has been paused.',
        );
        this.queue.update((q) => q.slice(1));
        return;
      }
      // A failed card comes back later in this session.
      this.queue.update((q) =>
        rating === 'again' ? [...q.slice(1), updated] : q.slice(1),
      );
    } catch (error) {
      this.notifications.error(
        apiErrorMessage(error, 'Unable to save your review.'),
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected async deleteCurrent() {
    const card = this.current();
    if (!card || this.busy()) return;
    const ok = await this.confirm.ask({
      title: 'Delete this card?',
      description: `“${card.front}” will be permanently deleted.`,
      confirmText: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.removeCard(card.id);
      this.queue.update((q) => q.filter((c) => c.id !== card.id));
      this.startCount.update((n) => Math.max(0, n - 1));
      this.flipped.set(false);
      this.notifications.success('Card deleted');
    } catch (error) {
      this.notifications.error(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  /** Space/Enter flips; 1–4 rate once the answer shows (as in Recall). */
  @HostListener('window:keydown', ['$event'])
  protected onKey(event: KeyboardEvent) {
    if (this.loading() || !this.current() || this.busy()) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        'input, textarea, select, [contenteditable="true"], [role="dialog"]',
      )
    )
      return;
    if (event.code === 'Space' || event.code === 'Enter') {
      if (target?.closest('button, a')) return;
      event.preventDefault();
      this.toggle();
      return;
    }
    if (!this.flipped()) return;
    const rating = this.ratings.find((r) => RATING_STYLE[r].key === event.key);
    if (rating) {
      event.preventDefault();
      void this.rate(rating);
    }
  }
}
