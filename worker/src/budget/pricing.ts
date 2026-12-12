// What a model request costs, in micro-dollars (1 USD = 1,000,000), from
// the token counts the API reports (ai/converse.ts reads them off each
// stream). The daily budget (budget/ledger.ts) is kept in these units so
// every sum is an integer.
//
// PRICES: per million tokens, Anthropic first-party API rates. VERIFY
// against https://platform.claude.com/docs/en/about-claude/pricing before
// trusting the cap to the cent: these were read on 2026-12-12 (the
// claude-api skill's model table). A model missing from the table (a new
// fallback, say) is priced as the dearest one here, so the budget errs
// towards refusing early.
//
// The usage fields are disjoint: `input_tokens` is only the uncached part
// of the prompt; `cache_creation_input_tokens` were written to the cache
// (5-minute TTL: 1.25x input); `cache_read_input_tokens` were read from it.

export interface Price {
	/** USD per million uncached input tokens. */
	input: number;
	/** USD per million output tokens (thinking included). */
	output: number;
	/** USD per million tokens written to the 5-minute cache. */
	cacheWrite: number;
	/** USD per million tokens read from the cache. */
	cacheRead: number;
}

export const PRICES = {
	"claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
	// The default server-side fallback for Sonnet 5.5 (ai/claude.ts).
	"claude-sonnet-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
	// Prompts up to 100K tokens ($0.50 / $2.50 beyond; ours stay far under).
	"claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
} as const satisfies Record<string, Price>;

/** The price for a model id; unknown ones at the dearest rates known. */
export function priceOf(model: string | null | undefined): Price {
	const known = model ? (PRICES as Record<string, Price>)[model] : undefined;
	if (known) return known;
	const all = Object.values(PRICES) as Price[];
	return {
		input: Math.max(...all.map((p) => p.input)),
		output: Math.max(...all.map((p) => p.output)),
		cacheWrite: Math.max(...all.map((p) => p.cacheWrite)),
		cacheRead: Math.max(...all.map((p) => p.cacheRead)),
	};
}

export interface Usage {
	input_tokens?: number | null;
	output_tokens?: number | null;
	cache_creation_input_tokens?: number | null;
	cache_read_input_tokens?: number | null;
}

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** A request's cost in micro-dollars, rounded up. USD per million tokens
 *  is micro-dollars per token, so this is a plain dot product. */
export function costMicros(model: string | null | undefined, u: Usage): number {
	const p = priceOf(model);
	return Math.ceil(
		n(u.input_tokens) * p.input + n(u.output_tokens) * p.output + n(u.cache_creation_input_tokens) * p.cacheWrite + n(u.cache_read_input_tokens) * p.cacheRead,
	);
}

/** What one typed turn reserves before the model runs: a ceiling, not an
 *  average (a typical turn is about $0.01). Every step of the loop (at most
 *  MAX_ROUNDS + 1 = 4, ai/converse.ts) taken at a large prompt, all of it
 *  written to the cache, and the whole max_tokens (2,000, ai/claude.ts)
 *  written: 4 x (12,000 x $2.50 + 2,000 x $10) / 1M = $0.20 on Sonnet 5.5. */
export function turnEstimateMicros(model = "claude-sonnet-5-5", steps = 4, promptTokens = 12_000, maxTokens = 2_000): number {
	return steps * costMicros(model, { cache_creation_input_tokens: promptTokens, output_tokens: maxTokens });
}

export const TURN_ESTIMATE_MICROS = turnEstimateMicros();

/** The default daily cap, in USD, when DAILY_BUDGET_USD isn't set. */
export const DEFAULT_DAILY_BUDGET_USD = 2;

/** DAILY_BUDGET_USD in micro-dollars: a number of dollars, 0 or more ("0"
 *  turns the model off); anything else (unset, junk) is the default. */
export function capMicros(usd: string | undefined): number {
	const v = usd === undefined || usd.trim() === "" ? NaN : Number(usd);
	return Math.round((Number.isFinite(v) && v >= 0 ? v : DEFAULT_DAILY_BUDGET_USD) * 1_000_000);
}

/** The UTC day of a time, "YYYY-MM-DD": the budget's day. */
export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
