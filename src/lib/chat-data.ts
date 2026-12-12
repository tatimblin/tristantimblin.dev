// The chat's datasets as the site has them: each file in src/data by name,
// as text. /chat-data/<name> publishes them for the /ask Worker
// (src/pages/chat-data/[name].ts), and the /chat page's in-browser fallback
// reads them (src/terminal/local.ts). Each file is its own lazy chunk, so the
// page fetches only the ones a capability loads.

const DATA = import.meta.glob<string>("../data/*", { query: "?raw", import: "default" });

/** A dataset's text, by name (its file in src/data). */
export function bundled(name: string): Promise<string> {
	const read = DATA[`../data/${name}`];
	return read ? read() : Promise.reject(new Error(`no ${name} in src/data`));
}
