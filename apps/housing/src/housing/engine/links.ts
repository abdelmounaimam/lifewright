// The address of an advert, made comparable: the same page pasted twice, once with the marks that a
// shared link carries, is one advert.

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

/** Every web address in what was pasted, each page once: people share a sentence with the link in it, or
 * several links, one after the other. */
export function linksIn(text: string): string[] {
	const found = new Map<string, string>();
	for (const typed of text
		// two links with nothing, or only a comma, between them
		.replace(/(?<=[\p{L}\p{N},;|)])(?=https?:\/\/)/giu, " ")
		.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
		// the sentence ends after the link, not in it
		const url = typed[0].replace(/[).,;:!?|\]]+$/, "");
		if (URL.canParse(url) && !found.has(linkKey(url)))
			found.set(linkKey(url), url);
	}
	return [...found.values()];
}
