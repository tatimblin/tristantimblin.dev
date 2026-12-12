// The one shape every answer takes, whoever draws it.
//
// The /ask Worker turns a question into a stream of these events, one JSON
// object per line (NDJSON). The website's terminal (src/terminal/client.ts)
// draws them into xterm.js, with widgets pinned into blank rows; a later SSH
// server can draw the same stream with ratatui, and an MCP server can expose
// the same tools. So nothing here knows about pixels, rows or colours.

export type ToolName = "rides" | "now_playing";

/** One tool to run, as the model (or a suggestion) picked it. */
export interface ToolCall {
	name: ToolName;
	args: Record<string, string>;
}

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

/** A phrase in a heading that does something when clicked: it asks the
 *  core `ask`, so its answer (a widget, or more text) prints below. */
export interface HeadingLink {
	text: string;
	ask: string;
}

/** Large text that breaks out of the terminal, full width, in the heading
 *  face, like a widget does. Plain strings are text; links are drawn with a
 *  dotted underline. A surface without large type (SSH) prints it as text. */
export interface HeadingEvent {
	type: "heading";
	parts: (string | HeadingLink)[];
}

export type AskEvent =
	/** A tool the answer used, shown as a dim line so visitors see what ran. */
	| { type: "tool"; name: ToolName; args: Record<string, string> }
	/** A short paragraph in Tristan's voice. */
	| { type: "text"; text: string }
	| WidgetEvent
	| HeadingEvent
	/** One of Tristan's drawings, by name, slapped on the widget just before
	 *  it like a sticker. Only when the drawing fits what the answer is about. */
	| { type: "doodle"; name: string }
	/** Questions to offer next. */
	| { type: "suggest"; questions: string[] }
	/** Something went wrong; the text is safe to show. */
	| { type: "error"; text: string }
	/** The end of one answer. */
	| { type: "done" };

/** A heading as plain text, for surfaces without large type. */
export const headingText = (h: HeadingEvent) => h.parts.map((p) => (typeof p === "string" ? p : p.text)).join("");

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
