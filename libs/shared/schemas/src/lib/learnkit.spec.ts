import {
  LEARNKIT_ORIGIN,
  LEARNKIT_UID_PATTERN,
  isLearnkitViewId,
  learnkitSessionResponseSchema,
  learnkitViewerUrl,
} from './learnkit';

describe('learnkit contracts', () => {
  it('validates course and playground view identifiers', () => {
    expect(isLearnkitViewId('ml')).toBe(true);
    expect(isLearnkitViewId('k8s')).toBe(true);
    expect(isLearnkitViewId('backend')).toBe(true);
    expect(isLearnkitViewId('playground')).toBe(true);
    expect(isLearnkitViewId('unknown')).toBe(false);
    expect(isLearnkitViewId(null)).toBe(false);
  });

  it('builds embed URLs with the token in the fragment and no token on the playground URL', () => {
    expect(learnkitViewerUrl('ml', 'tok_abc-123')).toBe(
      `${LEARNKIT_ORIGIN}/view?course=ml#tok_abc-123`,
    );
    expect(learnkitViewerUrl('k8s', 'tok_xyz')).toBe(
      `${LEARNKIT_ORIGIN}/view?course=k8s#tok_xyz`,
    );
    expect(learnkitViewerUrl('backend', 'tok_1')).toBe(
      `${LEARNKIT_ORIGIN}/view?course=backend#tok_1`,
    );
    expect(learnkitViewerUrl('playground', 'tok_1')).toBe(
      `${LEARNKIT_ORIGIN}/playground`,
    );
    expect(() => learnkitViewerUrl('ml', '')).toThrow();
    expect(() => learnkitViewerUrl('ml', 'bad token')).toThrow();
    expect(() => learnkitViewerUrl('ml', 'bad#token')).toThrow();
  });

  it('validates session responses and uid pattern', () => {
    expect(
      learnkitSessionResponseSchema.safeParse({ token: 'abc', expiresIn: 1800 })
        .success,
    ).toBe(true);
    expect(
      learnkitSessionResponseSchema.safeParse({ token: '', expiresIn: 1800 })
        .success,
    ).toBe(false);
    expect(
      LEARNKIT_UID_PATTERN.test('pg_0123456789abcdef0123456789abcdef'),
    ).toBe(true);
    expect(LEARNKIT_UID_PATTERN.test('PG_upper')).toBe(false);
    expect(LEARNKIT_UID_PATTERN.test('a'.repeat(49))).toBe(false);
  });
});
