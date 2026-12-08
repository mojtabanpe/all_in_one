import { parseExampleLines } from './flashcard';

describe('parseExampleLines', () => {
  it('parses markdown bullets, numbered lists, and plain lines', () => {
    expect(
      parseExampleLines(
        '- She showed great perseverance.\n* 100% effort every day.\n• Keep going!\n1. First example.\n2) Second example.\nPlain sentence.',
      ),
    ).toEqual([
      'She showed great perseverance.',
      '100% effort every day.',
      'Keep going!',
      'First example.',
      'Second example.',
      'Plain sentence.',
    ]);
  });

  it('returns an empty array for empty or whitespace-only values', () => {
    expect(parseExampleLines('')).toEqual([]);
    expect(parseExampleLines('   \n  \n')).toEqual([]);
    expect(parseExampleLines(null)).toEqual([]);
    expect(parseExampleLines(undefined)).toEqual([]);
  });
});
