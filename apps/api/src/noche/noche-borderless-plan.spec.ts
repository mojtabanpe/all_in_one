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

  it('keeps a product request on the shopping path', () => {
    const decision = decideBorderless({
      prompt: 'یه گوشی تا ۳۰ میلیون از دیجی‌کالا',
      today,
    });
    expect(decision.kind).toBe('shopping');
  });
});
