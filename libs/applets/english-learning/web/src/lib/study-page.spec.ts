import { AioInAppNotifications, AioLocale } from '@all-in-one/ui';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import type { Card } from '@all-in-one/applets/english-learning/contracts';
import { StudyPage } from './study-page';

const DECK = '0190f5e2-0000-7000-8000-000000000001';
const card = (
  id: string,
  front: string,
  back: string,
  over: Partial<Card> = {},
): Card => ({
  id,
  deckId: DECK,
  front,
  back,
  unit: '',
  examples: '',
  easeFactor: 2.5,
  intervalDays: 0,
  repetitions: 0,
  lapses: 0,
  suspended: false,
  suspensions: 0,
  dueAt: new Date().toISOString(),
  lastReviewedAt: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...over,
});

describe('StudyPage (Recall study)', () => {
  async function setup(due: Card[]) {
    TestBed.configureTestingModule({
      providers: [
        AioInAppNotifications,
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: DECK }) } },
        },
      ],
    });
    TestBed.inject(AioLocale).setLanguage('en');
    const fixture = TestBed.createComponent(StudyPage);
    // Let promise chains (firstValueFrom) resolve before checking the DOM.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
    };
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await Promise.resolve();
    http.expectOne(`/api/english/decks/${DECK}`).flush({
      id: DECK,
      name: 'Tactics',
      description: '',
      color: 'sky',
      createdAt: '',
      updatedAt: '',
    });
    http.expectOne(`/api/english/cards?deckId=${DECK}&due=true`).flush(due);
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...el.querySelectorAll('button')].find((b) =>
        b.textContent?.includes(text),
      ) as HTMLButtonElement;
    return { fixture, http, el, button, settle };
  }

  it('flips the card, sends the rating and celebrates at the end', async () => {
    const { fixture, http, el, button, settle } = await setup([
      card('c1', 'take', 'to carry'),
    ]);
    expect(el.textContent).toContain('take');
    expect(el.textContent).not.toContain('to carry');
    button('Show answer').click();
    await fixture.whenStable();
    expect(el.textContent).toContain('to carry');
    expect(el.textContent).toContain('1 day');

    button('Good').click();
    const req = http.expectOne('/api/english/cards/c1/review');
    expect(req.request.body).toEqual({ rating: 'good' });
    req.flush(
      card('c1', 'take', 'to carry', { repetitions: 1, intervalDays: 1 }),
    );
    await settle();
    expect(el.textContent).toContain('Well done! You did it');
  });

  it('asks for new in-app messages once, when the last card is done', async () => {
    const { fixture, http, button, settle } = await setup([
      card('c1', 'take', 'to carry'),
      card('c2', 'book', 'a written work'),
    ]);
    const inApp = TestBed.inject(AioInAppNotifications);
    for (const [id, asked] of [
      ['c1', 0],
      ['c2', 1],
    ] as const) {
      button('Show answer').click();
      await fixture.whenStable();
      button('Good').click();
      http
        .expectOne(`/api/english/cards/${id}/review`)
        .flush(card(id, 'take', 'to carry', { repetitions: 1 }));
      await settle();
      expect(inApp.checkRequests()).toBe(asked);
    }
  });

  it('brings a failed card back later in the session', async () => {
    const { fixture, http, el, button, settle } = await setup([
      card('c1', 'take', 'to carry'),
      card('c2', 'book', 'a written work'),
    ]);
    button('Show answer').click();
    await fixture.whenStable();
    button('Again').click();
    http
      .expectOne('/api/english/cards/c1/review')
      .flush(card('c1', 'take', 'to carry', { lapses: 1 }));
    await settle();
    expect(el.textContent).toContain('book');
    button('Show answer').click();
    await fixture.whenStable();
    button('Good').click();
    http
      .expectOne('/api/english/cards/c2/review')
      .flush(card('c2', 'book', 'x'));
    await settle();
    expect(el.textContent).toContain('take');
  });

  it('shows an empty state when nothing is due', async () => {
    const { el } = await setup([]);
    expect(TestBed.inject(AioInAppNotifications).checkRequests()).toBe(0);
    expect(el.textContent).toContain('No cards due right now');
  });

  it('continues across decks in all-decks study mode until every due card is reviewed', async () => {
    const DECK_A = '0190f5e2-0000-7000-8000-000000000001';
    const DECK_B = '0190f5e2-0000-7000-8000-000000000002';
    TestBed.configureTestingModule({
      providers: [
        AioInAppNotifications,
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({}) } },
        },
      ],
    });
    TestBed.inject(AioLocale).setLanguage('en');
    const fixture = TestBed.createComponent(StudyPage);
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
    };
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await Promise.resolve();
    http.expectOne('/api/english/decks').flush([
      {
        id: DECK_A,
        name: 'Travel',
        description: '',
        color: 'sky',
        total: 5,
        due: 1,
        suspended: 0,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: DECK_B,
        name: 'Daily life',
        description: '',
        color: 'emerald',
        total: 5,
        due: 2,
        suspended: 0,
        createdAt: '',
        updatedAt: '',
      },
    ]);
    http
      .expectOne('/api/english/cards?due=true')
      .flush([
        card('a1', 'airport', 'place for planes', { deckId: DECK_A }),
        card('b1', 'breakfast', 'morning meal', { deckId: DECK_B }),
        card('b2', 'commute', 'travel to work', { deckId: DECK_B }),
      ]);
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...el.querySelectorAll('button')].find((b) =>
        b.textContent?.includes(text),
      ) as HTMLButtonElement;

    // Deck B has more due cards (2 vs 1), so its cards come first.
    expect(el.textContent).toContain('Daily life');
    expect(el.textContent).toContain('breakfast');

    for (const [id, nextWord, nextDeck] of [
      ['b1', 'commute', 'Daily life'],
      ['b2', 'airport', 'Travel'],
    ] as const) {
      button('Show answer').click();
      await fixture.whenStable();
      button('Good').click();
      http
        .expectOne(`/api/english/cards/${id}/review`)
        .flush(card(id, 'x', 'y', { repetitions: 1 }));
      await settle();
      expect(el.textContent).not.toContain('Well done! You did it');
      expect(el.textContent).toContain(nextDeck);
      expect(el.textContent).toContain(nextWord);
    }

    // Reviewing the last card from Deck A ends the combined session.
    button('Show answer').click();
    await fixture.whenStable();
    button('Good').click();
    http
      .expectOne('/api/english/cards/a1/review')
      .flush(card('a1', 'airport', 'place for planes', { repetitions: 1 }));
    await settle();
    expect(el.textContent).toContain('Well done! You did it');
    expect(el.textContent).toContain(
      'You finished reviewing all due cards. Come back tomorrow to keep your streak going.',
    );
  });
});

afterEach(() => {
  localStorage.removeItem('poshtetgarm_language');
  document.cookie = 'poshtetgarm_language=; Path=/; Max-Age=0';
});
