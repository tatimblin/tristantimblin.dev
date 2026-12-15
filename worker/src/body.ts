// A POST body, read with a cap: /ask's and /a2a's (handler.ts, a2a.ts).

/** The longest POST body taken: a question and a transcript (24 KB at
 *  most, core/transcript.ts MAX_BYTES) with room for escaping. */
export const MAX_BODY = 64 * 1024;

/** A POST body, read up to MAX_BODY bytes: its text, or "too big". */
export async function readBody(req: Request): Promise<string | "too big"> {
	const declared = Number(req.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > MAX_BODY) return "too big";
	if (!req.body) return "";
	const reader = req.body.getReader();
	const parts: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > MAX_BODY) {
			void reader.cancel();
			return "too big";
		}
		parts.push(value);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const p of parts) {
		all.set(p, at);
		at += p.byteLength;
	}
	return new TextDecoder().decode(all);
}
