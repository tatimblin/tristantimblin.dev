// Helpers both model adapters use (claude.ts and workers-ai.ts).

/** The months the rides tool takes: the last 18, newest first. */
export function recentMonths(today: string, n = 18): string[] {
	let [y, m] = today.split("-").map(Number) as [number, number];
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		out.push(`${y}-${String(m).padStart(2, "0")}`);
		if (--m === 0) [y, m] = [y - 1, 12];
	}
	return out;
}

/** Every number written as digits in a text, commas dropped ("1,727.6" → "1727.6"). */
export const numbersIn = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ""));

/** True when every number in `text` also appears in one of the sources.
 *  "1,727.6" in the text matches "1727.594063" in the data too, by rounding
 *  the data's numbers the way the templates do. */
export function numbersCheck(text: string, sources: string[]): boolean {
	const allowed = new Set<string>();
	for (const s of sources)
		for (const n of numbersIn(s)) {
			allowed.add(n);
			const x = Number(n);
			if (Number.isFinite(x)) {
				allowed.add(x.toFixed(1));
				allowed.add(String(Math.round(x)));
			}
		}
	return numbersIn(text).every((n) => allowed.has(n));
}

/** Longest reply we'll show; anything longer goes back to the templates. */
export const MAX_REPLY = 600;
