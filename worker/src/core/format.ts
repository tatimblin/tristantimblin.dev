// Number and date formatting shared by the writer and the widgets.

const MONTHS = [
	"January", "February", "March", "April", "May", "June",
	"July", "August", "September", "October", "November", "December",
];

/** 1727.594 → "1,727.6" (one decimal, thousands separated). */
export const miles = (n: number) =>
	n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** 1133 → "1,133". */
export const count = (n: number) => Math.round(n).toLocaleString("en-US");

/** "2026-11" → "November 2026". */
export const monthLabel = (key: string) => {
	const [y, m] = key.split("-").map(Number);
	return `${MONTHS[(m ?? 1) - 1]} ${y}`;
};

/** "2025-11-22" → "November 22, 2025". */
export const longDate = (date: string) => {
	const [y, m, d] = date.split("-").map(Number);
	return `${MONTHS[(m ?? 1) - 1]} ${d}, ${y}`;
};

/** "2026-12-09" → "Dec 9". */
export const shortDate = (date: string) => {
	const [, m, d] = date.split("-").map(Number);
	return `${MONTHS[(m ?? 1) - 1]!.slice(0, 3)} ${d}`;
};


/** The months a month question can name: the last `n`, newest first. */
export function recentMonths(today: string, n = 18): string[] {
	let [y, m] = today.split("-").map(Number) as [number, number];
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		out.push(`${y}-${String(m).padStart(2, "0")}`);
		if (--m === 0) [y, m] = [y - 1, 12];
	}
	return out;
}
