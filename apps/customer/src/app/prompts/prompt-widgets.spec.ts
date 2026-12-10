import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AioInAppNotifications, AioNotifications } from '@all-in-one/ui';
import {
  API_BASE_URL,
  GrowthAnalytics,
  PushSettings,
} from '@all-in-one/web/shared';
import { PushPrompt } from './prompt-widgets';

describe('reminders sheet', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function setup(
    review: string,
    { enabledAtStart = false, enableWorks = false } = {},
  ) {
    const track = vi.fn(async () => undefined);
    const message = signal('start');
    const enabled = signal(enabledAtStart);
    const enable = vi.fn(async () => {
      if (enableWorks) {
        enabled.set(true);
        message.set('یادآوری‌ها روشن شد.');
      } else
        message.set(
          'اجازهٔ اعلان بسته است؛ آن را در تنظیمات مرورگر یا گوشی فعال کن.',
        );
    });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: GrowthAnalytics, useValue: { track } },
        { provide: AioNotifications, useValue: {} },
        { provide: AioInAppNotifications, useValue: { finish: vi.fn() } },
        {
          provide: PushSettings,
          useValue: {
            enabled,
            busy: signal(false),
            message,
            enable,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(PushPrompt);
    fixture.componentRef.setInput('review', review);
    const http = TestBed.inject(HttpTestingController);
    const element: HTMLElement = fixture.nativeElement;
    const settle = async () => {
      for (let turn = 0; turn < 3; turn++) {
        await new Promise((resolve) => setTimeout(resolve));
        fixture.detectChanges();
      }
    };
    const status = async (available = true, linked = false) => {
      http.expectOne('/api/telegram/status').flush({ available, linked });
      await settle();
    };
    const click = async (label: string) => {
      const button = Array.from(element.querySelectorAll('button')).find(
        (item) => item.textContent?.includes(label),
      );
      if (!button) throw new Error(`No button: ${label}`);
      button.click();
      await settle();
    };
    fixture.detectChanges();
    return { element, http, settle, status, click, track };
  }

  it('offers Telegram beside the review reminder, then as the way out of a failure', async () => {
    const { element, http, status, click, track } = await setup('20:00');
    await status();
    expect(element.textContent).toContain('روشن‌کردن یادآوری‌ها');
    expect(element.textContent).toContain('یادآور در تلگرام');
    expect(track.mock.calls).toEqual([['tg_offer_viewed_review_end']]);

    await click('روشن‌کردن یادآوری‌ها');
    // The option stays in place; only its entry point changes.
    http.expectNone('/api/telegram/status');
    await click('یادآور در تلگرام');
    expect(element.textContent).toContain('اجازهٔ اعلان بسته است');
    expect(track.mock.calls).toContainEqual(['tg_offer_viewed_notify']);
    const link = http.expectOne('/api/telegram/link');
    expect(link.request.body).toEqual({
      language: 'fa',
      entry: 'notify_failed',
    });
    link.flush({ url: 'https://t.me/b' });
  });

  it('offers Telegram from the start on the general reminders sheet too', async () => {
    const { element, http, status, click, track } = await setup('');
    await status();
    expect(element.textContent).toContain('روشن‌کردن یادآوری‌ها');
    expect(element.textContent).toContain('یادآور در تلگرام');
    expect(track.mock.calls).toEqual([['tg_offer_viewed_notify']]);
    await click('روشن‌کردن یادآوری‌ها');
    http.expectNone('/api/telegram/status');
    expect(element.textContent).toContain('اجازهٔ اعلان بسته است');
  });

  // QA round 1 on PR #42: with device reminders already on, the sheet showed only «تمام» and no Telegram.
  it('still offers Telegram when device reminders are already on (review sheet)', async () => {
    const { element, http, status, click, track } = await setup('20:00', {
      enabledAtStart: true,
    });
    await status();
    expect(element.textContent).toContain(
      'یادآوری‌ها روی این دستگاه روشن است.',
    );
    expect(element.textContent).not.toContain('روشن‌کردن یادآوری‌ها');
    expect(element.querySelector('web-telegram-offer')).not.toBeNull();
    expect(element.textContent).toContain('یادآور در تلگرام');
    expect(track.mock.calls).toEqual([['tg_offer_viewed_review_end']]);
    await click('یادآور در تلگرام');
    const link = http.expectOne('/api/telegram/link');
    expect(link.request.body).toEqual({ language: 'fa', entry: 'review_end' });
    link.flush({ url: 'https://t.me/b' });
  });

  it('still offers Telegram when device reminders are already on (general sheet)', async () => {
    const { element, status, click, track } = await setup('', {
      enabledAtStart: true,
    });
    await status();
    expect(element.textContent).toContain('یادآور در تلگرام');
    expect(track.mock.calls).toEqual([['tg_offer_viewed_notify']]);
    // «تمام» stays available beside the offer.
    await click('تمام');
    expect(
      TestBed.inject(AioInAppNotifications).finish as ReturnType<typeof vi.fn>,
    ).toHaveBeenCalled();
  });

  it('keeps the same Telegram offer on screen after turning device reminders on', async () => {
    const { element, http, status, click } = await setup('20:00', {
      enableWorks: true,
    });
    await status();
    await click('روشن‌کردن یادآوری‌ها');
    const review = http.expectOne('/api/push/review-settings');
    expect(review.request.body).toEqual({ enabled: true, time: '20:00' });
    review.flush({});
    await new Promise((resolve) => setTimeout(resolve));
    // Not re-mounted: no second status request.
    http.expectNone('/api/telegram/status');
    expect(element.textContent).toContain(
      'یادآوری‌ها روی این دستگاه روشن است.',
    );
    expect(element.textContent).toContain('یادآور در تلگرام');
  });

  it('shows no Telegram button when Telegram is already linked, even with reminders on', async () => {
    const { element, status, track } = await setup('20:00', {
      enabledAtStart: true,
    });
    await status(true, true);
    expect(element.textContent).not.toContain('یادآور در تلگرام');
    expect(element.textContent).toContain('تلگرام وصل است.');
    expect(track).not.toHaveBeenCalled();
  });

  it('shows nothing for Telegram when the bot is unavailable, with reminders on or off', async () => {
    for (const enabledAtStart of [true, false]) {
      const { element, status, track } = await setup('', { enabledAtStart });
      await status(false, false);
      expect(element.textContent).not.toContain('یادآور در تلگرام');
      expect(element.textContent).not.toContain('تلگرام وصل است.');
      expect(track).not.toHaveBeenCalled();
      TestBed.resetTestingModule();
    }
  });
});
