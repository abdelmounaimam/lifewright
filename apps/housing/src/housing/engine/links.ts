// The address of an advert, made comparable: the same page pasted twice, once with the marks that a
// shared link carries, is one advert.

import { plain } from "./words";

const MARKS = /^(utm_.*|gclid|fbclid|msclkid|mc_[ce]id|igshid|_ga)$/i;

/** What two addresses of the same page have in common. */
export function linkKey(url: string): string {
	const u = new URL(url);
	const kept = [...u.searchParams]
		.filter(([name]) => !MARKS.test(name))
		.sort(([a], [b]) => a.localeCompare(b));
	const query = new URLSearchParams(kept).toString();
	return `${siteOf(url)}${u.pathname.replace(/\/+$/, "")}${query ? `?${query}` : ""}${pageIn(u.hash)}`;
}

/** What comes after #: some sites put the page there ("#/ad/12"). A single word ("#photos") is only a
 * place in the page. */
const pageIn = (hash: string) =>
	/^#([a-z_-]*$|:~:|utm_)/i.test(hash) ? "" : hash;

/** The site, as people say it: "homes.example" */
export const siteOf = (url: string) =>
	new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, "");

const LINK = /(?:https?:\/\/|\bwww\.)[^\s<>"']+/gi;
/** "homes.example/ad/12", alone: some browsers copy an address without its beginning. In a sentence it
 * could be anything. */
const BARE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S+$/i;

/** Every web address in what was pasted, each page once: people share a sentence with the link in it, or
 * several links, one after the other. */
export function linksIn(text: string): string[] {
	const found = new Map<string, string>();
	const all = BARE.test(text.trim()) ? `https://${text.trim()}` : text;
	for (const typed of all
		// two links with nothing, or only a comma, between them
		.replace(/(?<=[\p{L}\p{N},;|)])(?=https?:\/\/)/giu, " ")
		.matchAll(LINK)) {
		// the sentence ends after the link, not in it
		const written = typed[0].replace(/[).,;:!?|\]]+$/, "");
		const url = /^www\./i.test(written) ? `https://${written}` : written;
		if (URL.canParse(url) && !found.has(linkKey(url)))
			found.set(linkKey(url), url);
	}
	return [...found.values()];
}

/** What was pasted, whole, when it says something beside its links: a figure, or more than "nice one". */
export function wordsIn(text: string): string | null {
	if (BARE.test(text.trim())) return null;
	const around = plain(text.replace(LINK, " "));
	return /\d/.test(around) || around.split(" ").length > 2 ? text.trim() : null;
}
