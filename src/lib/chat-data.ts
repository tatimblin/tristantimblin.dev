// The chat's datasets as the site has them: each file in src/data by name,
// as text. /chat-data/<name> publishes them for the /ask Worker
// (src/pages/chat-data/[name].csv.ts), and the /chat page's in-browser fallback
// reads them (src/chat/local.ts). Each file is its own lazy chunk, so the
// page fetches only the ones a capability loads.
//
// The glob names each dataset the chat uses, and only those: every file a
// glob matches becomes a public chunk in the build, and src/data also holds
// data the site never shows raw (pageviews.json has counts under 10). A new
// dataset is added here too; chat-data.test.ts fails until it is.

const DATA = import.meta.glob<string>(["../data/bike-stats.csv", "../data/posts.json"], { query: "?raw", import: "default" });

/** A dataset's text, by name (its file in src/data). */
export function bundled(name: string): Promise<string> {
	const read = DATA[`../data/${name}`];
	return read ? read() : Promise.reject(new Error(`no ${name} in src/data`));
}
