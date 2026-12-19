// GitHub releases: his own PUBLIC repositories' only, from the daily run
// (api.ts, the public repositories' newest releases) and the release
// webhook (index.ts). One row per repository per day: a repository that tags
// several crates at once (sonos-sdk-v0.15.2 and sonos-api-v0.15.2) keeps the
// tag named for itself, then the latest. Shown without a crate prefix:
// "v0.15.2".

import { localDate } from "@whois/domain/time";
import type { DB } from "../db";

/** Whose releases are kept: his own repositories only. */
export const OWNER = "tatimblin";

export interface Release {
	/** owner/name. */
	repo: string;
	tag: string;
	/** The release's title, if it has one. */
	name: string | null;
	url: string;
	/** Epoch seconds. */
	publishedAt: number;
	lang: string | null;
}

/** "v0.15.2" from "sonos-sdk-v0.15.2"; a tag with no crate prefix ("v0.1.6", "1.2.0-rc.1") as it is. */
export function version(tag: string): string {
	const m = tag.match(/^(?!v?\d)(.+?)-(v?\d.*)$/);
	return m ? m[2]! : tag;
}

/** The repository's own tag (no crate prefix, or its own name's): 1; another crate's: 0. */
function own(r: Release) {
	const v = version(r.tag);
	const prefix = v === r.tag ? "" : r.tag.slice(0, r.tag.length - v.length - 1).toLowerCase();
	return !prefix || prefix === r.repo.split("/").pop()!.toLowerCase() ? 1 : 0;
}

/** Above 0 when `a` is the one to keep over `b`, the same repository's on the same day. */
export const better = (a: Release, b: Release) => own(a) - own(b) || a.publishedAt - b.publishedAt || (a.tag > b.tag ? 1 : a.tag < b.tag ? -1 : 0);

/** The Pacific day it was published. */
export const dayOf = (r: Release) => localDate(new Date(r.publishedAt * 1000));

/** Only his own public repository's (`owner`'s: the daily run's viewer):
 *  anything else is never stored. */
export const isHis = (repo: string, isPrivate: unknown, owner = OWNER) => isPrivate === false && !!owner && repo.toLowerCase().startsWith(`${owner.toLowerCase()}/`);

type Row = { repo: string; day: string; tag: string; name: string | null; url: string; published_at: number; lang: string | null };

/** Stores releases, one per repository per day: one a day already keeps
 *  stays unless the new one is better. The same release again changes
 *  nothing. Returns rows written. */
export async function storeReleases(db: DB, releases: Release[]): Promise<number> {
	if (!releases.length) return 0;
	const { results } = await db.prepare("SELECT repo, day, tag, name, url, published_at, lang FROM github_releases").all<Row>();
	const keep = new Map<string, Release>(
		results.map((r) => [`${r.repo}\n${r.day}`, { repo: r.repo, tag: r.tag, name: r.name, url: r.url, publishedAt: r.published_at, lang: r.lang }]),
	);
	const write = new Map<string, Release>();
	for (const r of releases) {
		const k = `${r.repo}\n${dayOf(r)}`;
		const now = keep.get(k);
		if (now && better(r, now) < 0) continue;
		keep.set(k, r);
		write.set(k, r);
	}
	const sql = "INSERT OR REPLACE INTO github_releases (repo, day, tag, name, url, published_at, lang) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)";
	await db.batch([...write.values()].map((r) => db.prepare(sql).bind(r.repo, dayOf(r), r.tag, r.name, r.url, r.publishedAt, r.lang)));
	return write.size;
}

/** A webhook delivery's release, when it's one to keep: a `release` event,
 *  action `published`, not a draft, on his own public repository. Else null. */
export function fromWebhook(event: string | null, raw: string): Release | null {
	if (event !== "release") return null;
	let body: Record<string, any> | null = null;
	try {
		body = JSON.parse(raw);
	} catch {
		return null;
	}
	const rel = body?.release;
	const repo = body?.repository;
	if (body?.action !== "published" || !rel || !repo || rel.draft === true) return null;
	if (typeof repo.full_name !== "string" || !isHis(repo.full_name, repo.private)) return null;
	const at = Date.parse(rel.published_at);
	if (typeof rel.tag_name !== "string" || !rel.tag_name || typeof rel.html_url !== "string" || !rel.html_url.startsWith("https://") || !Number.isFinite(at)) return null;
	return {
		repo: repo.full_name,
		tag: rel.tag_name,
		name: typeof rel.name === "string" && rel.name ? rel.name : null,
		url: rel.html_url,
		publishedAt: Math.floor(at / 1000),
		lang: typeof repo.language === "string" && repo.language ? repo.language : null,
	};
}

/** X-Hub-Signature-256 ("sha256=<hex>") is the HMAC-SHA256 of the raw body
 *  under `secret`. crypto.subtle.verify compares in constant time. */
export async function signed(secret: string, body: ArrayBuffer, header: string | null): Promise<boolean> {
	const m = header?.match(/^sha256=([0-9a-f]{64})$/i);
	if (!secret || !m) return false;
	const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
	const sig = Uint8Array.from(m[1]!.match(/../g)!.map((h) => parseInt(h, 16)));
	return crypto.subtle.verify("HMAC", key, sig, body);
}
