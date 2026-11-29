import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  Router,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AioLocale } from '@all-in-one/ui';
import { englishLearningRoutes } from './english.routes';
import { Tts } from './tts';

const MODE_KEY = 'aio.english.practice.mode';
const LEVEL_KEY = 'aio.english.shadowing.level';

/** The «Ready conversation» links and the practice page they open, on the applet's real routes. */
describe('ready dialogue entry points', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
    document.cookie = 'poshtetgarm_language=; Path=/; Max-Age=0';
  });

  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(
          [{ path: 'english', children: englishLearningRoutes }],
          withComponentInputBinding(),
        ),
        { provide: Tts, useValue: { rate: 1, stop: vi.fn() } },
      ],
    });
    TestBed.inject(AioLocale).setLanguage('en');
    const harness = await RouterTestingHarness.create(url);
    const settle = async () => {
      for (let turn = 0; turn < 5; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        harness.detectChanges();
      }
    };
    await settle();
    const el = () => harness.fixture.nativeElement as HTMLElement;
    const link = () =>
      [...el().querySelectorAll('a')].find((a) =>
        a.textContent?.includes('Ready conversation'),
      );
    const follow = async () => {
      link()!.click();
      await vi.waitFor(() =>
        expect(TestBed.inject(Router).url).toBe(
          '/english/practice?mode=shadowing',
        ),
      );
      await settle();
    };
    const readyList = () =>
      el().querySelectorAll(
        'ul[aria-labelledby="ready-dialogues-title"] button',
      );
    return {
      el,
      link,
      follow,
      readyList,
      settle,
      http: TestBed.inject(HttpTestingController),
    };
  }

  it('opens the ready list from the English home, at the level chosen before', async () => {
    localStorage.setItem(LEVEL_KEY, 'B1');
    const page = await open('/english');
    expect(page.link()?.getAttribute('href')).toBe(
      '/english/practice?mode=shadowing',
    );

    await page.follow();

    expect(page.readyList().length).toBe(3);
    expect(
      [...page.el().querySelectorAll('button[data-state="on"]')].map((b) =>
        b.textContent?.trim(),
      ),
    ).toContain('B1');
    expect(localStorage.getItem(MODE_KEY)).toBe('shadowing');
  });

  it('offers it as a second action when a card review ends', async () => {
    const page = await open('/english/deck/d1/study');
    page.http.expectOne('/api/english/decks/d1').flush({ id: 'd1', name: 'D' });
    page.http.expectOne('/api/english/cards?deckId=d1&due=true').flush([
      {
        id: 'c1',
        deckId: 'd1',
        front: 'take',
        back: 'to carry',
        unit: '',
        examples: '',
        easeFactor: 2.5,
        intervalDays: 0,
        repetitions: 0,
        lapses: 0,
      },
    ]);
    await page.settle();
    expect(page.link()).toBeUndefined();
    const press = async (label: string) => {
      [...page.el().querySelectorAll('button')]
        .find((b) => b.textContent?.includes(label))!
        .click();
      await page.settle();
    };
    await press('Show answer');
    await press('Good');
    page.http
      .expectOne('/api/english/cards/c1/review')
      .flush({ id: 'c1', suspended: false });
    await page.settle();

    const actions = [...page.el().querySelectorAll('section a')].map((a) =>
      a.textContent?.trim(),
    );
    expect(actions).toEqual(['Continue', 'Ready conversation']);

    await page.follow();
    expect(page.readyList().length).toBe(3);
  });

  it.each([
    ['the address wins', '/english/practice?mode=shadowing', 'writing', 3],
    ['the last mode is remembered', '/english/practice', 'shadowing', 3],
    [
      'an unknown mode falls back to it',
      '/english/practice?mode=x',
      'shadowing',
      3,
    ],
    ['writing stays the first default', '/english/practice', null, 0],
  ])('practice mode: %s', async (_, url, saved, dialogues) => {
    if (saved) localStorage.setItem(MODE_KEY, saved);
    const page = await open(url);
    expect(page.readyList().length).toBe(dialogues);
  });

  it('remembers a mode picked on the page', async () => {
    const page = await open('/english/practice?mode=shadowing');
    [...page.el().querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Listening')!
      .click();
    await page.settle();
    expect(localStorage.getItem(MODE_KEY)).toBe('listening');
  });
});
