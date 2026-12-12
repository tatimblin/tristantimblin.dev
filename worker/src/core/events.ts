// The one shape every answer takes, whoever draws it.
//
// The /ask Worker turns a question into a stream of these events, one JSON
// object per line (NDJSON). The website's terminal (src/pages/terminal.astro)
// draws them into xterm.js, with widgets pinned into blank rows; a later SSH
// server can draw the same stream with ratatui, and an MCP server can expose
// the same tools. So nothing here knows about pixels, rows or colours.

export type ToolName = "rides" | "now_playing";

/** One row of a bare widget's short list. */
export interface WidgetItem {
	label: string;
	value: string;
}

/** A bare widget: a number, a caption and a short list. Every capability
 *  draws the same box for now; `widget` names which one it is, so a
 *  designed version can replace one box at a time later. */
export interface WidgetEvent {
	type: "widget";
	widget: "biking" | "music";
	title: string;
	value: string;
	caption?: string;
	items?: WidgetItem[];
	href?: string;
}

export type AskEvent =
	/** A tool the answer used, shown as a dim line so visitors see what ran. */
	| { type: "tool"; name: ToolName; args: Record<string, string> }
	/** A short paragraph in Tristan's voice. */
	| { type: "text"; text: string }
	| WidgetEvent
	/** One of Tristan's drawings, by name. Not drawn yet: room for later. */
	| { type: "doodle"; name: string }
	/** A link to open, such as a story. */
	| { type: "link"; text: string; href: string }
	/** Questions to offer next. */
	| { type: "suggest"; questions: string[] }
	/** Something went wrong; the text is safe to show. */
	| { type: "error"; text: string }
	/** The end of one answer. */
	| { type: "done" };

/** One event as one NDJSON line. */
export const encodeEvent = (e: AskEvent) => JSON.stringify(e) + "\n";

/** Reads an NDJSON stream back into events, in order, as lines arrive. */
export async function* decodeEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<AskEvent> {
	const reader = body.getReader();
	const dec = new TextDecoder();
	let buf = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (value) buf += dec.decode(value, { stream: true });
		let nl: number;
		while ((nl = buf.indexOf("\n")) >= 0) {
			const line = buf.slice(0, nl).trim();
			buf = buf.slice(nl + 1);
			if (line) yield JSON.parse(line) as AskEvent;
		}
		if (done) break;
	}
	if (buf.trim()) yield JSON.parse(buf) as AskEvent;
}
