/** Reads an amount like "1250" or "1250.50" as cents. Null if it could mean something else, such as "1,250". */
export function parseEuros(text: string): number | null {
  const [, euros, cents = ''] = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(text.trim().replace(/^€\s*/, '')) ?? [];
  return euros === undefined ? null : Number(euros) * 100 + Number(cents.padEnd(2, '0'));
}

/** How a field shows cents. */
export const inEuros = (cents: number) => (cents / 100).toFixed(2);

/** The most that one correction can give or take. */
export const maxCorrection = 1_000_000_00;
export const maxReward = 100_000_00;
