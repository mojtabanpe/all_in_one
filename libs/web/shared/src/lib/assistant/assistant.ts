import {
  HttpClient,
  HttpErrorResponse,
  httpResource,
} from '@angular/common/http';
import {
  afterNextRender,
  booleanAttribute,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injectable,
  input,
  OnDestroy,
  signal,
  viewChild,
} from '@angular/core';
import { formatReply } from './reply-format';
import type {
  AiStatus,
  AssistantContext,
  AssistantReply,
} from '@all-in-one/shared/schemas';
import {
  AioTranslate,
  AioLocale,
  AioButton,
  AioDialog,
  AioDialogBody,
  AioIcon,
  AioInputGroupDirectives,
  AioSpinner,
  provideIcons,
  AioNotifications,
} from '@all-in-one/ui';
import {
  lucideMic,
  lucideSend,
  lucideSparkles,
  lucideSquare,
  lucideTrash2,
} from '@ng-icons/lucide';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../api/api-base-url';
import { PageRefresh } from '../page-refresh/page-refresh';
import { aiUpgradeReason, apiErrorMessage } from '../auth/auth.guards';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  /** Tools the assistant used for this answer */
  actions?: number;
  /** The server's tool log for this answer: sent back so the assistant remembers what it did. */
  log?: string;
}

/** How long the page must stop scrolling before the tucked floating button comes back. */
const ASSISTANT_SCROLL_IDLE_MS = 600;

const SUGGESTIONS: Record<AssistantContext, string[]> = {
  home: [
    'امروز چه کارهایی دارم؟',
    'ناهار امروز: قورمه‌سبزی با برنج',
    'برای امشب ۳۰ دقیقه پیاده‌روی ثبت کن',
  ],
  planner: [
    'کارهای امروزم را بگو',
    'فردا ساعت ۱۰ جلسه با تیم، اولویت بالا',
    'کارهای عقب‌افتاده را به فردا ببر',
  ],
  health: [
    'ناهار امروزم را عوض کن به چلوکباب',
    'امروز چقدر کالری خوردم؟',
    '۴۵ دقیقه باشگاه با شدت زیاد ثبت کن',
  ],
  english: [
    'Create 10 cards for travel vocabulary',
    'How many cards are due today?',
    'Create and save a B1 reading about sports',
  ],
  expenses: [
    'مخارج این ماهم چقدر شده؟',
    '۸۵ هزار تومان خرید سوپرمارکت ثبت کن',
    'بیشترین هزینه‌ام مربوط به چه دسته‌ای بوده؟',
  ],
  noche: [
    'گوشی تا ۱۰۰ میلیون در دیجی‌کالا و ترب بگرد',
    'بلیط پرواز تهران به کرمان برای فردا پیدا کن',
    'کارت‌های رصد من الان چه قیمتی دارن؟',
  ],
};

/** The conversation survives closing the sheet and switching pages (not reloads). */
@Injectable({ providedIn: 'root' })
export class AssistantStore {
  readonly messages = signal<Message[]>([]);
  readonly englishMessages = signal<Message[]>([]);
  /** A question another page wants to put in the composer; the open assistant takes it and clears it. */
  readonly prompt = signal<string | null>(null);
  ask(text: string): void {
    this.prompt.set(text);
  }
}

/**
 * The in-app AI assistant: a header button and a chat sheet. It runs on the
 * managed AI service with the same tools as the ChatGPT
 * connection, so it can change tasks, meals, cards and more.
 */
@Component({
  selector: 'web-assistant',
  imports: [
    AioButton,
    AioDialog,
    AioDialogBody,
    AioIcon,
    AioInputGroupDirectives,
    AioSpinner,
    AioTranslate,
  ],
  providers: [
    provideIcons({
      lucideMic,
      lucideSend,
      lucideSparkles,
      lucideSquare,
      lucideTrash2,
    }),
  ],
  template: `
    @if (floating()) {
      <!-- Floating action button: above the phone bottom nav, bottom corner on larger screens. -->
      <button
        aioBtn
        size="icon"
        class="aio-floating-assistant z-40 shadow-lg transition-[translate,opacity] duration-200 ease-out motion-reduce:transition-none md:fixed md:end-6 md:bottom-6"
        [class]="
          docked()
            ? 'h-auto min-h-14 w-14 self-stretch rounded-[1.375rem] md:size-14 md:rounded-full'
            : 'fixed end-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] size-14 rounded-full'
        "
        [class.translate-y-[calc(100%+6rem)]]="tucked()"
        [class.opacity-0]="tucked()"
        [class.pointer-events-none]="tucked()"
        [attr.aria-hidden]="tucked() ? 'true' : null"
        [attr.tabindex]="tucked() ? -1 : null"
        [attr.aria-label]="
          copy('دستیار هوش مصنوعی', 'AI assistant') | aioTranslate
        "
        [title]="copy('دستیار هوش مصنوعی', 'AI assistant') | aioTranslate"
        (click)="open.set(true)"
      >
        <aio-icon name="lucideSparkles" [size]="docked() ? 'lg' : 'base'" />
      </button>
    } @else {
      <button
        aioBtn
        variant="ghost"
        class="text-primary h-11"
        [attr.aria-label]="
          copy('دستیار هوش مصنوعی', 'AI assistant') | aioTranslate
        "
        (click)="open.set(true)"
      >
        <aio-icon name="lucideSparkles" size="sm" />
        <span class="hidden sm:inline">{{
          copy('دستیار', 'Assistant') | aioTranslate
        }}</span>
      </button>
    }

    <aio-dialog
      [(open)]="open"
      (openChange)="$event || closed()"
      [title]="copy('دستیار', 'Assistant') | aioTranslate"
      [language]="english() ? 'en' : 'fa'"
      [description]="
        copy(
          'بگو چه کار کنم؛ کارها، وعده‌ها، ورزش و کارت‌هایت را خودم تغییر می‌دهم.',
          'Ask me to manage tasks, meals, workouts and flashcards.'
        ) | aioTranslate
      "
      [contentClass]="'sm:max-w-lg ' + accent()"
    >
      <ng-template aioDialogBody>
        @if (status.hasValue() && !status.value().chat) {
          <div
            class="bg-accent text-accent-foreground mb-3 rounded-2xl p-4 text-sm"
          >
            {{
              copy(
                'دستیار فعلاً در دسترس نیست.',
                'The assistant is currently unavailable.'
              ) | aioTranslate
            }}
          </div>
        }
        <div
          #log
          class="flex max-h-[min(50dvh,calc(var(--aio-sheet-viewport-height,100dvh)-21rem))] min-h-20 flex-col gap-3 overflow-y-auto overscroll-contain pb-2"
          aria-live="polite"
        >
          @for (m of conversation(); track $index; let i = $index) {
            <div
              class="min-w-0 max-w-[85%] rounded-2xl px-4 py-2.5 text-sm wrap-anywhere"
              [class]="
                m.role === 'user'
                  ? 'bg-primary text-primary-foreground self-start whitespace-pre-wrap'
                  : 'bg-muted self-end leading-7'
              "
            >
              @if (replies()[i]; as blocks) {
                @for (b of blocks; track $index) {
                  @switch (b.kind) {
                    @case ('gap') {
                      <span class="block h-2" aria-hidden="true"></span>
                    }
                    @case ('item') {
                      <span class="flex gap-2">
                        <span class="text-muted-foreground shrink-0">{{
                          b.marker ?? '•'
                        }}</span>
                        <span class="min-w-0">
                          @for (s of b.spans; track $index) {
                            @if (s.bold) {
                              <strong class="font-semibold">{{
                                s.text
                              }}</strong>
                            } @else {
                              {{ s.text }}
                            }
                          }
                        </span>
                      </span>
                    }
                    @default {
                      <span
                        class="block"
                        [class.font-semibold]="b.kind === 'heading'"
                      >
                        @for (s of b.spans; track $index) {
                          @if (s.bold) {
                            <strong class="font-semibold">{{ s.text }}</strong>
                          } @else {
                            {{ s.text }}
                          }
                        }
                      </span>
                    }
                  }
                }
              } @else {
                {{ m.content }}
              }
              @if (m.actions) {
                <span class="mt-1 block text-xs opacity-70"
                  >{{ fa(m.actions) }}
                  {{ copy('تغییر ثبت شد', 'changes saved') }}</span
                >
              }
            </div>
          } @empty {
            <div class="flex flex-col gap-2">
              <span class="text-muted-foreground text-sm">{{
                copy('مثلاً:', 'Try asking:')
              }}</span>
              @for (s of suggestions(); track s) {
                <button
                  aioBtn
                  variant="outline"
                  class="h-auto min-h-11 justify-start whitespace-normal text-start"
                  (click)="send(s)"
                >
                  {{ s }}
                </button>
              }
            </div>
          }
          @if (busy()) {
            <div
              class="bg-muted text-muted-foreground flex items-center gap-2 self-end rounded-2xl px-4 py-2.5 text-sm"
            >
              <aio-spinner
                [aria-label]="copy('در حال بارگذاری', 'Loading') | aioTranslate"
              />
              {{ copy('دارم انجامش می‌دهم…', 'Working…') | aioTranslate }}
            </div>
          }
        </div>

        <form
          aioInputGroup
          class="border-input! bg-card mt-2 h-auto! min-w-0 flex-col items-stretch rounded-[1.25rem] px-0 shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-0 has-[[data-slot=input-group-control]:focus-visible]:outline-2 has-[[data-slot=input-group-control]:focus-visible]:-outline-offset-2 has-[[data-slot=input-group-control]:focus-visible]:outline-solid has-[[data-slot=input-group-control]:focus-visible]:outline-ring"
          (submit)="$event.preventDefault(); send(draft())"
        >
          <textarea
            aioInputGroupTextarea
            id="assistant-message"
            name="assistant-message"
            class="min-h-16 max-h-48 w-full min-w-0 resize-none overflow-x-hidden overflow-y-auto px-3.5 pt-3 pb-2 leading-relaxed whitespace-pre-wrap wrap-anywhere [field-sizing:content]"
            rows="2"
            wrap="soft"
            autocomplete="off"
            enterkeyhint="enter"
            [placeholder]="
              copy('بنویس یا با میکروفون بگو…', 'Type or use the microphone…')
                | aioTranslate
            "
            [attr.aria-label]="
              copy('پیام به دستیار', 'Message the assistant') | aioTranslate
            "
            [disabled]="busy()"
            [value]="draft()"
            (input)="draft.set($any($event.target).value)"
            (focus)="keepLatestVisible()"
          ></textarea>
          <aio-input-group-addon
            align="block-end"
            class="cursor-default justify-end gap-1.5 px-2 pb-2"
          >
            @if (status.hasValue() && status.value().stt) {
              <button
                aioInputGroupButton
                type="button"
                size="icon-sm"
                class="size-11 rounded-xl"
                [attr.aria-label]="
                  (recording()
                    ? copy('پایان ضبط', 'Stop recording')
                    : copy('گفتن با صدا', 'Speak')
                  ) | aioTranslate
                "
                [attr.aria-pressed]="recording()"
                [disabled]="busy()"
                (click)="recording() ? stopRecording() : startRecording()"
              >
                <aio-icon
                  [name]="recording() ? 'lucideSquare' : 'lucideMic'"
                  size="sm"
                  [class.text-destructive]="recording()"
                />
              </button>
            }
            <button
              aioInputGroupButton
              type="submit"
              size="icon-sm"
              variant="default"
              class="size-11 rounded-xl"
              [attr.aria-label]="copy('فرستادن', 'Send') | aioTranslate"
              [disabled]="busy() || !draft().trim()"
            >
              <aio-icon name="lucideSend" size="sm" />
            </button>
          </aio-input-group-addon>
        </form>
        @if (conversation().length) {
          <button
            aioBtn
            variant="ghost"
            size="sm"
            class="text-muted-foreground mt-2"
            (click)="conversation.set([])"
          >
            <aio-icon name="lucideTrash2" size="xs" />
            {{ copy('گفتگوی تازه', 'New conversation') | aioTranslate }}
          </button>
        }
      </ng-template>
    </aio-dialog>
  `,
})
export class Assistant implements OnDestroy {
  protected readonly locale = inject(AioLocale);

  private readonly notifications = inject(AioNotifications);

  private readonly http = inject(HttpClient);
  private readonly pageRefresh = inject(PageRefresh);
  private readonly api = inject(API_BASE_URL);
  protected readonly store = inject(AssistantStore);

  /** Which part of the app the user is in (focuses the assistant). */
  readonly context = input<AssistantContext>('home');

  /** Show the trigger as a floating round button instead of a header button. */
  readonly floating = input(false, { transform: booleanAttribute });
  /** Place the icon-only trigger in the mobile dock while keeping it floating on desktop. */
  readonly docked = input(false, { transform: booleanAttribute });
  /**
   * The floating button steps aside while the page scrolls down (it would cover whatever passes under it) and comes
   * back on scrolling up, near the top or bottom, and once scrolling stops. Pages also leave room under their
   * content for it (app shell).
   */
  protected readonly tucked = signal(false);
  private stopScrollWatch?: () => void;
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly draft = signal('');
  /** Opens with a prepared question; the user still reads it and presses send. */
  private readonly prompted = effect(() => {
    const prompt = this.store.prompt();
    if (prompt === null) return;
    this.draft.set(prompt);
    this.open.set(true);
    this.store.prompt.set(null);
  });
  protected readonly recording = signal(false);
  private changed = false;
  private recorder: MediaRecorder | null = null;
  private readonly log = viewChild<ElementRef<HTMLElement>>('log');

  protected readonly status = httpResource<AiStatus>(() =>
    this.open() ? `${this.api}/ai/status` : undefined,
  );
  /** Replies as formatted blocks (bold, lists); the user's own messages stay as typed. */
  protected readonly replies = computed(() =>
    this.conversation().map((m) =>
      m.role === 'user' ? null : formatReply(m.content),
    ),
  );
  protected readonly suggestions = computed(() =>
    SUGGESTIONS[this.context()].map((s) => this.locale.text(s)),
  );
  protected readonly accent = computed(
    () =>
      ({
        planner: 'applet-planner',
        health: 'applet-health',
        english: 'applet-english',
        expenses: 'applet-expenses',
        noche: '',
        home: '',
      })[this.context()],
  );

  protected readonly english = this.locale.english;
  protected copy(fa: string, en: string): string {
    return this.english() ? en : fa;
  }
  protected get conversation() {
    return this.english() ? this.store.englishMessages : this.store.messages;
  }
  protected readonly fa = (n: number) =>
    n.toLocaleString(this.english() ? 'en-US' : 'fa-IR');
  private errorMessage(error: unknown): string {
    return this.english()
      ? 'Unable to complete the request. Try again.'
      : apiErrorMessage(error);
  }

  protected async send(text: string) {
    const content = text.trim();
    if (!content || this.busy()) return;
    const conversation = this.conversation;
    const context = this.context();
    this.draft.set('');
    conversation.update((list) => [...list, { role: 'user', content }]);
    this.busy.set(true);
    this.scroll();
    try {
      const result = await firstValueFrom(
        this.http.post<AssistantReply>(`${this.api}/assistant/chat`, {
          language: this.locale.language(),
          messages: conversation()
            .slice(-20)
            .map(({ role, content, log }) => ({
              role,
              content: content.slice(0, 4000),
              log,
            })),
          context,
        }),
      );
      if (result.changed) this.changed = true;
      const done = result.actions.filter(
        (a) => a.ok && a.kind !== 'read',
      ).length;
      conversation.update((list) => [
        ...list,
        {
          role: 'assistant',
          content: result.reply,
          actions: done,
          log: result.log,
        },
      ]);
    } catch (error) {
      if (aiUpgradeReason(error)) {
        conversation.update((list) => list.slice(0, -1));
        this.draft.set(content);
        this.open.set(false);
        return;
      }
      conversation.update((list) => [
        ...list,
        { role: 'assistant', content: this.errorMessage(error) },
      ]);
    } finally {
      this.busy.set(false);
      this.scroll();
    }
  }

  /** After changes, re-open the current page so it shows the new data. */
  protected closed() {
    this.stopRecording();
    if (!this.changed) return;
    this.changed = false;
    this.pageRefresh.refresh();
  }

  protected async startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type =
        ['audio/webm', 'audio/mp4', 'audio/ogg'].find((t) =>
          MediaRecorder.isTypeSupported(t),
        ) ?? '';
      const recorder = new MediaRecorder(
        stream,
        type ? { mimeType: type } : undefined,
      );
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        void this.transcribe(
          new Blob(chunks, {
            type: recorder.mimeType.split(';')[0] || 'audio/webm',
          }),
        );
      };
      recorder.start();
      this.recorder = recorder;
      this.recording.set(true);
      // Recordings are capped on the server (~1.5 MB): stop after 60 s.
      setTimeout(() => this.stopRecording(), 60_000);
    } catch {
      this.notifications.error(
        this.copy(
          'به میکروفون دسترسی نداریم.',
          'Unable to access the microphone.',
        ),
      );
    }
  }

  protected stopRecording() {
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.recorder = null;
    this.recording.set(false);
  }

  private async transcribe(audio: Blob) {
    if (!audio.size) return;
    this.busy.set(true);
    try {
      const { text } = await firstValueFrom(
        this.http.post<{ text: string }>(
          `${this.api}/assistant/transcribe`,
          audio,
          {
            headers: { 'Content-Type': audio.type },
          },
        ),
      );
      this.busy.set(false);
      await this.send(text);
    } catch (error) {
      this.busy.set(false);
      if (aiUpgradeReason(error)) {
        this.open.set(false);
        return;
      }
      this.notifications.error(this.errorMessage(error));
    }
  }

  /**
   * The phone keyboard shrinks the sheet (its height follows the visible viewport), so the message list gets shorter;
   * once it has settled, bring the latest messages back into view.
   */
  protected keepLatestVisible() {
    setTimeout(() => this.scroll(), 350);
  }

  private scroll() {
    setTimeout(() => {
      const el = this.log()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  constructor() {
    afterNextRender(() => {
      if (!this.floating()) return;
      let last = window.scrollY;
      let idle: ReturnType<typeof setTimeout> | undefined;
      const desktop = window.matchMedia('(min-width: 768px)');
      const onViewportChange = () => this.tucked.set(false);
      if (this.docked()) desktop.addEventListener('change', onViewportChange);
      const onScroll = () => {
        if (this.docked() && !desktop.matches) return;
        const y = window.scrollY;
        const delta = y - last;
        const atEnd =
          y + window.innerHeight >= document.documentElement.scrollHeight - 80;
        if (y < 80 || atEnd) this.tucked.set(false);
        else if (delta > 8) this.tucked.set(true);
        else if (delta < -8) this.tucked.set(false);
        if (Math.abs(delta) > 8 || y < 80) last = y;
        // Back as soon as the page stops moving, so it never stays hidden at the end of a scroll.
        clearTimeout(idle);
        idle = setTimeout(
          () => this.tucked.set(false),
          ASSISTANT_SCROLL_IDLE_MS,
        );
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      this.stopScrollWatch = () => {
        clearTimeout(idle);
        window.removeEventListener('scroll', onScroll);
        desktop.removeEventListener('change', onViewportChange);
      };
    });
  }

  ngOnDestroy() {
    this.stopRecording();
    this.stopScrollWatch?.();
  }
}
