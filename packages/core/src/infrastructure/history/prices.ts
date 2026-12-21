// API-equivalent prices: list prices of the Anthropic API in US dollars per million tokens. They
// say what the same tokens would cost at API list prices; subscription accounts are not billed
// this way. Source: https://platform.claude.com/docs/en/about-claude/pricing, as of
// PRICES_AS_OF. A model with no row has no price: tokens only, no dollars.
//
// Haiku 5.5 is priced by each call's prompt size (input + cache read + cache writes). The
// history index (index-writer.ts, TIERS) stores calls over 100,000 tokens under the model id
// plus ' (>100k)', which has its own row.
//
// Runs in the index worker, so it stays erasable TypeScript.

export const PRICES_AS_OF = '2026-12-07';

/** Dollars per million tokens of each kind. */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

/** A usage row as the index stores it. */
export interface UsageTokens {
  input?: number | null;
  output?: number | null;
  cache_read?: number | null;
  cache_write_5m?: number | null;
  cache_write_1h?: number | null;
}

// prefix -> [input, output, cache read, cache write 5 min, cache write 1 h]
const TABLE: Record<string, [number, number, number, number, number]> = {
  'claude-fable-5-2': [8, 40, 0.2, 10, 16],
  'claude-mythos-5-2': [8, 40, 0.2, 10, 16],
  'claude-fable-5-1': [10, 50, 0.25, 12.5, 20],
  'claude-mythos-5-1': [10, 50, 0.25, 12.5, 20],
  'claude-fable-5': [10, 50, 1, 12.5, 20],
  'claude-mythos-5': [10, 50, 1, 12.5, 20],
  'claude-opus-5-6': [4, 20, 0.2, 5, 8],
  'claude-opus-5-5': [4, 20, 0.2, 5, 8],
  'claude-opus-5': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4-8': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4-7': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4-6': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4-5': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4': [15, 75, 1.5, 18.75, 30], // Opus 4 and 4.1
  'claude-sonnet-5-6': [2, 10, 0.1, 2.5, 4],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5, 4],
  'claude-sonnet-5': [2, 10, 0.2, 2.5, 4],
  'claude-sonnet-4': [3, 15, 0.3, 3.75, 6], // Sonnet 4, 4.5, 4.6
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125, 0.2], // prompts up to 100,000 tokens
  'claude-haiku-5-5 (>100k)': [0.5, 2.5, 0.05, 0.625, 1],
  'claude-haiku-4-5': [1, 5, 0.1, 1.25, 2],
};

/** Longest prefix first, so claude-opus-5-5 beats claude-opus-5. */
const ROWS: [string, Price][] = Object.entries(TABLE)
  .map(([prefix, [input, output, cacheRead, cacheWrite5m, cacheWrite1h]]): [string, Price] => [
    prefix,
    { input, output, cacheRead, cacheWrite5m, cacheWrite1h },
  ])
  .sort((a, b) => b[0].length - a[0].length);

const known = new Map<string, Price | null>();

/** The price of a model id: the row with the longest matching prefix; null for none. */
export const priceOf = (model: string | null | undefined): Price | null => {
  if (!model) return null;
  let p = known.get(model);
  if (p === undefined) {
    p = ROWS.find(([prefix]) => model.startsWith(prefix))?.[1] ?? null;
    known.set(model, p);
  }
  return p;
};

/** Dollars for a usage row, or null for a model with no price. */
export const costOf = (model: string | null | undefined, u: UsageTokens): number | null => {
  const p = priceOf(model);
  if (!p) return null;
  return (
    ((u.input ?? 0) * p.input +
      (u.output ?? 0) * p.output +
      (u.cache_read ?? 0) * p.cacheRead +
      (u.cache_write_5m ?? 0) * p.cacheWrite5m +
      (u.cache_write_1h ?? 0) * p.cacheWrite1h) /
    1e6
  );
};
