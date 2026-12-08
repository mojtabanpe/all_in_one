/**
 * Splits a card's Markdown examples field (`- one\n- two`, `1. one`, `• one`)
 * into clean plain lines, matching `exampleLines` in the English web applet.
 */
export function parseExampleLines(
  examples: string | null | undefined,
): string[] {
  if (!examples) return [];
  return examples
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);
}
