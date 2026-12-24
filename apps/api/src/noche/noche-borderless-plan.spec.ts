import { describe, expect, it } from 'vitest';
import { decideBorderless } from './noche-borderless-plan';

describe('decideBorderless', () => {
  const today = '2026-12-12';

  it('does not treat a personal car as a missing origin', () => {
    const decision = decideBorderless({
      prompt: 'آخر هفته با وسیله شخصی برم کیش، ۲ نفر',
      today,
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.transport).toBe('personal');
    expect(decision.slots.origin).toBeUndefined();
    expect(decision.slots.destination).toBe('کیش');
    expect(decision.slots.partySize).toBe(2);
  });

  it('asks when both train and flight are mentioned', () => {
    const decision = decideBorderless({
      prompt: 'آخر هفته از تهران با قطار یا پرواز برم کیش، ۲ نفر',
      today,
    });
    expect(decision.kind).toBe('clarify');
    if (decision.kind !== 'clarify') return;
    expect(decision.clarification.missing).toContain('transport');
  });

  it('keeps a product request on the shopping path and reads the budget', () => {
    const decision = decideBorderless({
      prompt: 'یه گوشی تا ۳۰ میلیون از دیجی‌کالا',
      today,
    });
    expect(decision.kind).toBe('shopping');
    if (decision.kind !== 'shopping') return;
    expect(decision.query).toBe('گوشی');
    expect(decision.maxPriceToman).toBe(30_000_000);
    expect(decision.minPriceToman).toBeUndefined();
  });

  it('parses floor, ceiling and gaming attributes on the owner gaming-laptop prompt (PG-087)', () => {
    const decision = decideBorderless({
      prompt:
        'ی لپتاپ میخوام تا سقف ۲۵۰ میلیون ک بتونم باهاش بازی هم انجام بدم و کف قیمت ۱۵۰ میلیون',
      today,
    });
    expect(decision.kind).toBe('shopping');
    if (decision.kind !== 'shopping') return;
    expect(decision.budgetMissing).toBe(false);
    expect(decision.minPriceToman).toBe(150_000_000);
    expect(decision.maxPriceToman).toBe(250_000_000);
    expect(decision.query).toContain('گیمینگ');
    expect(decision.attributes).toEqual({
      category: 'laptop',
      gaming: true,
      discreteGpu: true,
    });
  });

  it('uses the later train answer instead of the earlier train-or-flight', () => {
    const decision = decideBorderless({
      prompt: 'با قطار',
      today,
      history: [
        {
          role: 'user',
          content: 'آخر هفته از تهران با قطار یا پرواز برم کیش، ۲ نفر',
        },
        {
          role: 'assistant',
          content:
            'قبل از پیشنهاد باید این‌ها روشن باشد: با قطار می‌روی، پرواز، اتوبوس، یا وسیلهٔ شخصی؟',
        },
      ],
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.transport).toBe('train');
    expect(decision.slots.destination).toBe('کیش');
    expect(decision.slots.origin).toBe('تهران');
    expect(decision.slots.partySize).toBe(2);
  });

  it('leaves a mixed shop, Divar and dollar prompt to the assistant', () => {
    const decision = decideBorderless({
      prompt:
        'یه گوشی تا ۳۰ میلیون تو دیجی‌کالا و دیوار تهران ببین و قیمت دلار امروز رو هم بگو.',
      today,
    });
    expect(decision.kind).toBe('other');
  });

  it('does not keep a later dollar question on shopping or the previous trip', () => {
    const afterShopping = decideBorderless({
      prompt: 'قیمت دلار امروز چنده؟',
      today,
      history: [
        { role: 'user', content: 'یه گوشی تا ۳۰ میلیون از دیجی‌کالا' },
        { role: 'assistant', content: 'کالاها را چیدم.' },
      ],
    });
    const afterTrip = decideBorderless({
      prompt: 'قیمت دلار امروز چنده؟',
      today,
      history: [
        { role: 'user', content: 'آخر هفته از تهران با پرواز برم کیش، ۲ نفر' },
        { role: 'assistant', content: 'سه سطح برای کیش.' },
      ],
    });
    expect(afterShopping.kind).toBe('other');
    expect(afterTrip.kind).toBe('other');
  });

  it('asks once on a vague weekend and does not invent a destination yet', () => {
    const decision = decideBorderless({
      prompt: 'آخر هفته سفر می‌خوام',
      today,
    });
    expect(decision.kind).toBe('clarify');
  });

  it('continues with stated defaults when the next turn does not answer', () => {
    const decision = decideBorderless({
      prompt: 'خودت با پیش‌فرض بهینه جواب بده',
      today,
      history: [
        { role: 'user', content: 'آخر هفته سفر می‌خوام' },
        {
          role: 'assistant',
          content:
            'قبل از پیشنهاد باید این‌ها روشن باشد: مقصد کجاست، از کدام شهر می‌روی، با قطار می‌روی، پرواز، اتوبوس، یا وسیلهٔ شخصی، چند نفر هستید؟',
        },
      ],
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.destination).toBe('کیش');
    expect(decision.slots.transport).toBe('flight');
    expect(decision.slots.origin).toBe('تهران');
    expect(decision.slots.partySize).toBe(2);
    expect(decision.assumptions).toEqual([
      'مقصد کیش',
      'پرواز',
      'مبدأ تهران',
      '۲ نفر',
    ]);
  });

  it('defaults only the blanks after a partial answer', () => {
    const decision = decideBorderless({
      prompt: 'کیش',
      today,
      history: [
        { role: 'user', content: 'آخر هفته سفر می‌خوام' },
        {
          role: 'assistant',
          content: 'قبل از پیشنهاد باید این‌ها روشن باشد: مقصد کجاست؟',
        },
      ],
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.destination).toBe('کیش');
    expect(decision.assumptions).not.toContain('مقصد کیش');
    expect(decision.assumptions).toContain('پرواز');
    expect(decision.assumptions).toContain('۲ نفر');
  });

  it('picks a train for a near city when transport was skipped', () => {
    const decision = decideBorderless({
      prompt: 'خودت انتخاب کن',
      today,
      history: [
        { role: 'user', content: 'آخر هفته برم اصفهان' },
        {
          role: 'assistant',
          content: 'قبل از پیشنهاد باید این‌ها روشن باشد: با قطار می‌روی؟',
        },
      ],
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.destination).toBe('اصفهان');
    expect(decision.slots.transport).toBe('train');
    expect(decision.assumptions).toContain('قطار');
    expect(decision.assumptions).not.toContain('پرواز');
  });

  it('treats «you pick the destination, I will drive» as a personal-car trip', () => {
    const decision = decideBorderless({
      prompt: 'مقصد رو خودت پیشنهاد بده میخوام با ماشین برم',
      today,
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.transport).toBe('personal');
    expect(decision.slots.destination).toBe('کیش');
    expect(decision.slots.origin).toBeUndefined();
    expect(decision.slots.partySize).toBe(2);
    expect(decision.slots.checkIn).toBe('2026-12-17');
    expect(decision.slots.checkOut).toBe('2026-12-19');
    expect(decision.assumptions).toContain('مقصد کیش');
    expect(decision.assumptions).toContain('۲ نفر');
    expect(decision.assumptions).toContain('آخر هفته');
    expect(decision.assumptions).not.toContain('پرواز');
    expect(decision.assumptions).not.toContain('مبدأ تهران');
  });

  it('still asks when a car trip does not hand the choice back', () => {
    const decision = decideBorderless({
      prompt: 'میخوام با ماشین برم',
      today,
    });
    expect(decision.kind).toBe('clarify');
    if (decision.kind !== 'clarify') return;
    expect(decision.clarification.missing).toContain('destination');
    expect(decision.clarification.missing).not.toContain('transport');
    expect(decision.clarification.missing).not.toContain('origin');
  });

  it('keeps a deferred product request on shopping', () => {
    const decision = decideBorderless({
      prompt: 'خودت یه گوشی از دیجی‌کالا انتخاب کن',
      today,
    });
    expect(decision.kind).toBe('shopping');
  });

  it('asks which northern city and how to travel instead of guessing', () => {
    const decision = decideBorderless({
      prompt: 'مسخوام برم شمال اخز هفته',
      today,
    });
    expect(decision.kind).toBe('clarify');
    if (decision.kind !== 'clarify') return;
    expect(decision.clarification.missing).toEqual(
      expect.arrayContaining(['destination', 'transport', 'origin', 'party']),
    );
    expect(decision.clarification.missing).not.toContain('dates');
    expect(decision.clarification.question).toContain('کدام شهر شمال');
    expect(decision.clarification.question).toContain('قطار');
  });

  it('keeps a named northern city after the question and does not switch to Kish', () => {
    const decision = decideBorderless({
      prompt: 'رامسر با قطار از تهران، ۲ نفر',
      today,
      history: [
        { role: 'user', content: 'مسخوام برم شمال اخز هفته' },
        {
          role: 'assistant',
          content:
            'قبل از پیشنهاد باید این‌ها روشن باشد: مقصد کدام شهر شمال است؟',
        },
      ],
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.destination).toBe('رامسر');
    expect(decision.slots.transport).toBe('train');
    expect(decision.slots.origin).toBe('تهران');
    expect(decision.slots.partySize).toBe(2);
    expect(decision.assumptions).not.toContain('مقصد کیش');
  });

  it('states Ramsar when a north trip is skipped', () => {
    const decision = decideBorderless({
      prompt: 'خودت انتخاب کن',
      today,
      history: [
        { role: 'user', content: 'مسخوام برم شمال اخز هفته' },
        {
          role: 'assistant',
          content:
            'قبل از پیشنهاد باید این‌ها روشن باشد: مقصد کدام شهر شمال است؟',
        },
      ],
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.destination).toBe('رامسر');
    expect(decision.slots.transport).toBe('train');
    expect(decision.assumptions).toContain('مقصد رامسر');
    expect(decision.assumptions).toContain('قطار');
  });

  it('does not force a dollar or shopping follow-up into the trip defaults', () => {
    const history = [
      { role: 'user' as const, content: 'آخر هفته سفر می‌خوام' },
      {
        role: 'assistant' as const,
        content: 'قبل از پیشنهاد باید این‌ها روشن باشد: مقصد کجاست؟',
      },
    ];
    expect(
      decideBorderless({ prompt: 'قیمت دلار امروز چنده؟', today, history })
        .kind,
    ).toBe('other');
    const shopping = decideBorderless({
      prompt: 'یه گوشی از دیجی‌کالا',
      today,
      history,
    });
    expect(shopping.kind).toBe('shopping');
    if (shopping.kind !== 'shopping') return;
    expect(shopping.budgetMissing).toBe(true);
  });

  it('parses the owner Wednesday 3-day Kish flight sentence without falling back to weekend (PG-088)', () => {
    const thursday = '2026-12-24';
    for (const prompt of [
      'چهارشنبه تهران به کیش رو با پرواز میخوام برم سه روزه',
      'چاهرشنبه تهران ب کیش رو با پرواز میخوام برم سه روزه',
    ]) {
      const first = decideBorderless({ prompt, today: thursday });
      expect(first.kind).toBe('clarify');
      if (first.kind !== 'clarify') return;
      expect(first.clarification.missing).toEqual(['party']);
      expect(first.clarification.missing).not.toContain('dates');

      const second = decideBorderless({
        prompt: 'خودت انتخاب کن',
        today: thursday,
        history: [
          { role: 'user', content: prompt },
          { role: 'assistant', content: first.clarification.question },
        ],
      });
      expect(second.kind).toBe('trip');
      if (second.kind !== 'trip') return;
      expect(second.slots.origin).toBe('تهران');
      expect(second.slots.destination).toBe('کیش');
      expect(second.slots.transport).toBe('flight');
      expect(second.slots.partySize).toBe(2);
      expect(second.slots.checkIn).toBe('2026-12-30');
      expect(second.slots.checkOut).toBe('2027-01-01');
      expect(second.assumptions).toContain('۲ نفر');
      expect(second.assumptions.some((a) => a.includes('چهارشنبه آینده'))).toBe(
        true,
      );
      expect(second.assumptions).not.toContain('آخر هفته');
    }
  });

  it('returns the Wednesday trip directly when party size is also given (PG-088)', () => {
    const onSaturday = decideBorderless({
      prompt: 'چهارشنبه تهران به کیش با پرواز سه روزه، ۲ نفر',
      today: '2026-12-12',
    });
    expect(onSaturday.kind).toBe('trip');
    if (onSaturday.kind === 'trip') {
      expect(onSaturday.slots.checkIn).toBe('2026-12-16');
      expect(onSaturday.slots.checkOut).toBe('2026-12-18');
      expect(onSaturday.assumptions).toEqual([]);
    }

    const onThursday = decideBorderless({
      prompt: 'چهارشنبه تهران به کیش با پرواز سه روزه، ۲ نفر',
      today: '2026-12-24',
    });
    expect(onThursday.kind).toBe('trip');
    if (onThursday.kind === 'trip') {
      expect(onThursday.slots.checkIn).toBe('2026-12-30');
      expect(onThursday.slots.checkOut).toBe('2027-01-01');
      expect(
        onThursday.assumptions.some((a) => a.includes('چهارشنبه آینده')),
      ).toBe(true);
    }
  });

  it('parses all Persian weekdays and stay durations including spaced/digit forms (PG-088)', () => {
    // 2026-12-12 is Saturday.
    const cases: [string, string, string][] = [
      ['شنبه تهران به کیش با پرواز دو روزه، ۲ نفر', '2026-12-12', '2026-12-13'],
      [
        'یک‌شنبه تهران به کیش با پرواز سه شب، ۲ نفر',
        '2026-12-13',
        '2026-12-16',
      ],
      [
        'دوشنبه تهران به کیش با پرواز ۴ روزه، ۲ نفر',
        '2026-12-14',
        '2026-12-17',
      ],
      [
        'سه شنبه تهران به کیش با پرواز یه هفته، ۲ نفر',
        '2026-12-15',
        '2026-12-22',
      ],
      ['۴شنبه تهران به کیش با پرواز ۲ شب، ۲ نفر', '2026-12-16', '2026-12-18'],
      [
        'پنج‌شنبه تهران به کیش با پرواز یک روزه، ۲ نفر',
        '2026-12-17',
        '2026-12-18',
      ],
      ['جمعه تهران به کیش با پرواز ۳ روزه، ۲ نفر', '2026-12-18', '2026-12-20'],
    ];
    for (const [prompt, checkIn, checkOut] of cases) {
      const decision = decideBorderless({ prompt, today: '2026-12-12' });
      expect(decision.kind, prompt).toBe('trip');
      if (decision.kind !== 'trip') continue;
      expect(decision.slots.checkIn, prompt).toBe(checkIn);
      expect(decision.slots.checkOut, prompt).toBe(checkOut);
    }
  });

  it('keeps explicit duration across turns when date arrives later (PG-088)', () => {
    const first = decideBorderless({
      prompt: 'سفر از تهران به کیش با پرواز سه روزه، ۲ نفر',
      today: '2026-12-24',
    });
    expect(first.kind).toBe('clarify');
    if (first.kind !== 'clarify') return;
    expect(first.clarification.missing).toEqual(['dates']);

    const second = decideBorderless({
      prompt: 'چهارشنبه',
      today: '2026-12-24',
      history: [
        {
          role: 'user',
          content: 'سفر از تهران به کیش با پرواز سه روزه، ۲ نفر',
        },
        { role: 'assistant', content: first.clarification.question },
      ],
    });
    expect(second.kind).toBe('trip');
    if (second.kind !== 'trip') return;
    expect(second.slots.checkIn).toBe('2026-12-30');
    expect(second.slots.checkOut).toBe('2027-01-01');
  });

  it('does not treat a relative departure offset as stay duration (PG-088)', () => {
    const decision = decideBorderless({
      prompt: 'پنجشنبه تهران به کیش با پرواز ۲ نفر، ۳ روز دیگه',
      today: '2026-12-12',
    });
    expect(decision.kind).toBe('trip');
    if (decision.kind !== 'trip') return;
    expect(decision.slots.checkIn).toBe('2026-12-17');
    expect(decision.slots.checkOut).toBe('2026-12-18');
  });
});
