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
});
