/**
 * Per-model pricing row. Stored as independent JSON in userDataDir so users
 * and the agent can edit it freely without touching source code.
 *
 * All prices are USD per 1M tokens. A row with `match` "deepseek" applies
 * to any model whose id contains that substring.
 */

export type ModelPriceRow = {
  /** Substring matched case-insensitively against model id (e.g. "deepseek", "v4-pro"). */
  match: string;
  /** USD per 1M input tokens (off-peak for models with peak pricing). */
  input: number;
  /** USD per 1M output tokens (off-peak). */
  output: number;
  /** USD per 1M cache-read tokens (off-peak). */
  cacheRead: number;
  /** USD per 1M cache-write tokens (off-peak). */
  cacheWrite?: number;
  /** Peak-hour multiplier, default 2.0 (2× the off-peak rate). */
  peakMultiplier?: number;
  /** Display label, optional. */
  label?: string;
};

export type ModelPriceBook = ModelPriceRow[];
