// The job boards that a look may read, and what their answers mean. Each one is a list that the company
// publishes for anyone to read, and the address comes from the board's own documentation, read on
// 26/12/2026. Not one asks for a key, and a board whose documentation does not say it is open is not here:
// SmartRecruiters (its robots.txt closes the API to everyone but one reader) and Recruitee (a token is
// needed from February 2027).

import { z } from "zod";

import type { Pay, Per, Remote } from "#/jobs/contract";
import type { Board, BoardKind } from "#/jobs/engine/boards";

/** An offer as a board shows it, in one shape for all. */
export type Posting = {
	/** what the board calls it, the same from one day to the next */
	id: string;
	title: string;
	url: string;
	place: string | null;
	remote: Remote | null;
	pay: Pay | null;
	/** YYYY-MM-DD */
	postedOn: string | null;
	text: string;
};

type Reader = {
	/** the address of a page of the list, the first is 0 */
	page: (name: string, n: number) => string;
	read: (answer: string) => Posting[];
	/** how many offers a full page has; left out: the first page is the whole list */
	pageSize?: number;
};

// ---- words out of a page ----

const NAMED: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	rsquo: "’",
	lsquo: "‘",
	rdquo: "”",
	ldquo: "“",
	hellip: "…",
	ndash: "–",
	mdash: "—",
	bull: "•",
	eacute: "é",
	egrave: "è",
	agrave: "à",
	euro: "€",
	pound: "£",
};
const point = (code: number) =>
	code > 0 && code <= 0x10_ff_ff && !(code >= 0xd8_00 && code <= 0xdf_ff)
		? String.fromCodePoint(code)
		: "";
export const decoded = (s: string): string =>
	s.replaceAll(
		/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]+));/gi,
		(whole, hex, dec, name) =>
			hex
				? point(Number.parseInt(hex, 16))
				: dec
					? point(Number(dec))
					: (NAMED[String(name).toLowerCase()] ?? whole),
	);

/** The words of a page, a line for each block, a dash for each point of a list. */
export const textOf = (html: string): string =>
	decoded(
		html
			.replaceAll(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
			.replaceAll(/\s+/g, " ")
			.replaceAll(/<li\b[^>]*>/gi, "\n- ")
			.replaceAll(/<br\s*\/?>/gi, "\n")
			.replaceAll(
				/<\/?(?:p|div|ul|ol|h[1-6]|section|tr|table)\b[^>]*>/gi,
				"\n\n",
			)
			.replaceAll(/<[^>]*>/g, ""),
	)
		.replaceAll(/[ \t\u00a0]+/g, " ")
		.replaceAll(/ *\n */g, "\n")
		// the words of a point are often a paragraph of their own: the dash stays with them
		.replaceAll(/^-\n+(?!-)/gm, "- ")
		.replaceAll(/(^- .*)\n{2,}(?=- )/gm, "$1\n")
		.replaceAll(/\n{3,}/g, "\n\n")
		.trim();

/** Words given without a page around them, and with more empty lines than anyone reads. */
const tidy = (words: string) =>
	words
		.replaceAll(/[ \t\u00a0]+$/gm, "")
		.replaceAll(/\n{3,}/g, "\n\n")
		.trim();

const dayOf = (at: string | number | null | undefined): string | null => {
	if (at === null || at === undefined || at === "") return null;
	const day = new Date(at);
	return Number.isNaN(day.getTime()) ? null : day.toISOString().slice(0, 10);
};

/** One country, written in the ways of a board, as a person would write it in Settings. */
const inFull = (place: string) =>
	place
		.replaceAll(
			/(?<=^|[,;•|]\s*)(?:USA?|United States of America)(?=\s*(?:$|[,;•|]))/g,
			"United States",
		)
		.replaceAll(/(?<=^|[,;•|]\s*)UK(?=\s*(?:$|[,;•|]))/g, "United Kingdom");
/** Places in one line, each said once: "Eastmere, Norland" and "Norland" is "Eastmere, Norland". */
const listOf = (parts: (string | null | undefined)[]): string | null => {
	const said = new Set<string>();
	const out: string[] = [];
	for (const part of parts) {
		const place = inFull(part?.trim() ?? "");
		const names = [
			...new Set(place.split(/\s*[,;•|]\s*/).filter((n) => n !== "")),
		];
		const news = names.filter((n) => !said.has(n.toLowerCase()));
		if (!news.length) continue;
		// "Eastmere, North", then "Eastmere, Norland": only the country is new. Of another town the
		// country is said again
		if (said.has(names[0].toLowerCase())) out.push(news.join(", "));
		else out.push(names.length === 1 ? names[0] : place);
		for (const n of names) said.add(n.toLowerCase());
	}
	return out.join(", ") || null;
};

const COUNTRIES = new Intl.DisplayNames(["en"], {
	type: "region",
	fallback: "none",
});
/** "GB" is written "United Kingdom", as a person would say where they can work. */
const countryOf = (said: string | null | undefined) =>
	/^[A-Z]{2}$/.test(said ?? "") ? (COUNTRIES.of(said as string) ?? said) : said;

const remoteOf = (said: string | null | undefined): Remote | null => {
	const word = said?.toLowerCase().replaceAll(/[^a-z]/g, "");
	return word === "remote" || word === "fully"
		? "remote"
		: word === "hybrid"
			? "hybrid"
			: word === "onsite"
				? "on_site"
				: null;
};

// ---- pay, as it is written ----

/** What a board says a pay is for. Two weeks and half a month are for no one: they are counted for a year. */
const intervalOf = (
	interval: string | null | undefined,
): { times: number; per?: Per } | null => {
	const said = interval?.toLowerCase() ?? "";
	if (/one-?time/.test(said)) return null;
	if (/hour/.test(said)) return { times: 1, per: "hour" };
	if (/dai?ly|day/.test(said)) return { times: 1, per: "day" };
	if (/year|annual/.test(said)) return { times: 1 };
	if (/two.?week|bi.?week/.test(said)) return { times: 26 };
	if (/half.?month|semi.?month/.test(said)) return { times: 24 };
	if (/month/.test(said)) return { times: 1, per: "month" };
	if (/week/.test(said)) return { times: 1, per: "week" };
	return null;
};
export function written(
	min: number | null | undefined,
	max: number | null | undefined,
	currency: string | null | undefined,
	interval: string | null | undefined,
): Pay | null {
	const known = intervalOf(interval);
	if (!known || !/^[A-Z]{3}$/.test(currency ?? "")) return null;
	const whole = (n: number | null | undefined) =>
		typeof n === "number" && n > 0
			? Math.round(n * known.times * 100) / 100
			: null;
	const [low, high] = [whole(min), whole(max)];
	if (low === null && high === null) return null;
	return {
		min: low !== null && high !== null ? Math.min(low, high) : low,
		max: low !== null && high !== null ? Math.max(low, high) : high,
		currency: currency as string,
		...(known.per && { per: known.per }),
	};
}

/** "$165,000 — $190,000 USD", as a Greenhouse page shows the pay under a title. It says "Annual" or "Salary"
 * for a year, "Hourly" for an hour, and nothing sure for the rest. Several ranges are those of several
 * places: from the lowest to the highest. */
function payOnPage(html: string): Pay | null {
	const found = [
		...html.matchAll(
			/<div class="title">([^<]*)<\/div>\s*<div class="pay-range">([\s\S]*?)<\/div>/g,
		),
	].flatMap(([, title = "", range = ""]) => {
		const words = textOf(range);
		const currency = /\b[A-Z]{3}\b/.exec(words)?.[0];
		const amounts = [...words.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(([n]) =>
			Number(n.replaceAll(",", "")),
		);
		const other = /hour|dai?ly|day|week|month/i.exec(title)?.[0];
		const interval =
			other ?? (/annual|year|salary/i.test(title) ? "year" : null);
		return interval && currency && amounts.length
			? [{ currency, amounts, interval: interval.toLowerCase() }]
			: [];
	});
	const [first] = found;
	if (
		!first ||
		found.some(
			(f) => f.currency !== first.currency || f.interval !== first.interval,
		)
	)
		return null;
	const all = found.flatMap((f) => f.amounts);
	return written(
		Math.min(...all),
		Math.max(...all),
		first.currency,
		first.interval,
	);
}

// ---- the boards ----

const text = z.string().nullish();

/** https://docs.greenhouse.io/job-board.html: only sending an application needs a key. */
const greenhouse = z.object({
	jobs: z.array(
		z.object({
			id: z.union([z.number(), z.string()]),
			title: z.string(),
			absolute_url: z.string(),
			updated_at: text,
			first_published: text,
			location: z.object({ name: text }).nullish(),
			offices: z.array(z.object({ name: text, location: text })).nullish(),
			content: text,
		}),
	),
});

/** https://github.com/lever/postings-api: "published" postings are public, no key. */
const lever = z.array(
	z.object({
		id: z.string(),
		text: z.string(),
		hostedUrl: z.string(),
		createdAt: z.number().nullish(),
		country: text,
		categories: z
			.object({ location: text, allLocations: z.array(z.string()).nullish() })
			.nullish(),
		workplaceType: text,
		descriptionPlain: text,
		lists: z.array(z.object({ text, content: text })).nullish(),
		additionalPlain: text,
		salaryDescriptionPlain: text,
		salaryRange: z
			.object({
				currency: text,
				interval: text,
				min: z.number().nullish(),
				max: z.number().nullish(),
			})
			.nullish(),
	}),
);

const postal = z.object({
	postalAddress: z
		.object({
			addressLocality: text,
			addressRegion: text,
			addressCountry: text,
		})
		.nullish(),
});
/** https://developers.ashbyhq.com/docs/public-job-posting-api: public, no key. */
const ashby = z.object({
	jobs: z.array(
		z.object({
			id: text,
			title: z.string(),
			jobUrl: z.string(),
			location: text,
			address: postal.nullish(),
			secondaryLocations: z
				.array(z.object({ location: text, address: postal.nullish() }))
				.nullish(),
			isListed: z.boolean().nullish(),
			isRemote: z.boolean().nullish(),
			workplaceType: text,
			publishedAt: text,
			descriptionPlain: text,
			descriptionHtml: text,
			compensation: z
				.object({
					summaryComponents: z
						.array(
							z.object({
								compensationType: text,
								interval: text,
								currencyCode: text,
								minValue: z.number().nullish(),
								maxValue: z.number().nullish(),
							}),
						)
						.nullish(),
				})
				.nullish(),
		}),
	),
});

/** https://workable.readme.io/reference/jobs-1, and "public endpoints" in
 * https://help.workable.com/hc/en-us/articles/115012771647: no key. */
const workable = z.object({
	jobs: z.array(
		z.object({
			title: z.string(),
			shortcode: z.string(),
			url: z.string(),
			country: text,
			state: text,
			city: text,
			telecommuting: z.boolean().nullish(),
			workplace_type: text,
			published_on: text,
			created_at: text,
			description: text,
			locations: z
				.array(
					z.object({
						city: text,
						region: text,
						country: text,
						hidden: z.boolean().nullish(),
					}),
				)
				.nullish(),
		}),
	),
});

/** The words of one tag of a feed, whatever its prefix. */
const tagOf = (item: string, tag: string): string | null => {
	const found = new RegExp(
		`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}\\s*>`,
		"i",
	).exec(item)?.[1];
	if (found === undefined) return null;
	const whole = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(found);
	return (whole ? whole[1] : decoded(found)).trim() || null;
};

/** https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide: "all of the data is
 * publicly available". */
function readTeamtailor(answer: string): Posting[] {
	if (!/<rss\b|<channel\b/i.test(answer)) throw new Error("not a feed");
	return [...answer.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)].map(
		([, item = ""]) => {
			const title = tagOf(item, "title");
			const url = tagOf(item, "link");
			if (!title || !url) throw new Error("an offer without a title or a link");
			const places = [
				...item.matchAll(
					/<(?:\w+:)?location\b[^>]*>[\s\S]*?<\/(?:\w+:)?location\s*>/gi,
				),
			].map(
				([one]) =>
					listOf([tagOf(one, "city"), tagOf(one, "country")]) ??
					textOf(tagOf(one, "location") ?? ""),
			);
			return {
				id: (tagOf(item, "guid") ?? url).slice(-150),
				title: textOf(title),
				url,
				place: listOf(places),
				remote: remoteOf(tagOf(item, "remoteStatus")),
				pay: null,
				postedOn: dayOf(tagOf(item, "pubDate")),
				text: textOf(tagOf(item, "description") ?? ""),
			};
		},
	);
}

const readLever = (answer: string): Posting[] =>
	lever.parse(JSON.parse(answer)).map((j) => ({
		id: j.id,
		title: j.text,
		url: j.hostedUrl,
		place: listOf([
			j.categories?.location,
			...(j.categories?.allLocations ?? []),
			countryOf(j.country),
		]),
		remote: remoteOf(j.workplaceType),
		pay: written(
			j.salaryRange?.min,
			j.salaryRange?.max,
			j.salaryRange?.currency,
			j.salaryRange?.interval,
		),
		postedOn: dayOf(j.createdAt),
		text: [
			j.descriptionPlain,
			...(j.lists ?? []).map(
				(l) => `${l.text ?? ""}\n${textOf(l.content ?? "")}`,
			),
			j.salaryDescriptionPlain,
			j.additionalPlain,
		]
			.map((part) => tidy(part ?? ""))
			.filter(Boolean)
			.join("\n\n"),
	}));

const LEVER_PAGE = 100;
const TEAMTAILOR_PAGE = 100;
const enc = encodeURIComponent;

export const READERS: Record<BoardKind, Reader> = {
	greenhouse: {
		page: (name) =>
			`https://boards-api.greenhouse.io/v1/boards/${enc(name)}/jobs?content=true`,
		read: (answer) =>
			greenhouse.parse(JSON.parse(answer)).jobs.map((j) => {
				// the page is given with its signs written as entities
				const page = decoded(j.content ?? "");
				return {
					id: String(j.id),
					title: j.title,
					url: j.absolute_url,
					place: listOf([
						j.location?.name,
						...(j.offices ?? []).map((o) => o.location ?? o.name),
					]),
					remote: null,
					pay: payOnPage(page),
					postedOn: dayOf(j.first_published ?? j.updated_at),
					text: textOf(page),
				};
			}),
	},
	lever: {
		page: (name, n) =>
			`https://api.lever.co/v0/postings/${enc(name)}?mode=json&skip=${n * LEVER_PAGE}&limit=${LEVER_PAGE}`,
		read: readLever,
		pageSize: LEVER_PAGE,
	},
	"lever-eu": {
		page: (name, n) =>
			`https://api.eu.lever.co/v0/postings/${enc(name)}?mode=json&skip=${n * LEVER_PAGE}&limit=${LEVER_PAGE}`,
		read: readLever,
		pageSize: LEVER_PAGE,
	},
	ashby: {
		page: (name) =>
			`https://api.ashbyhq.com/posting-api/job-board/${enc(name)}?includeCompensation=true`,
		read: (answer) =>
			ashby
				.parse(JSON.parse(answer))
				.jobs.filter((j) => j.isListed !== false)
				.map((j) => {
					const salary = j.compensation?.summaryComponents?.find(
						(c) => c.compensationType === "Salary",
					);
					const inWords = (at: {
						location?: string | null;
						address?: z.infer<typeof postal> | null;
					}) => [
						at.location,
						countryOf(at.address?.postalAddress?.addressCountry),
					];
					return {
						id: j.id ?? j.jobUrl.split(/[?#]/)[0].split("/").at(-1) ?? j.jobUrl,
						title: j.title,
						url: j.jobUrl,
						place: listOf([
							...inWords(j),
							...(j.secondaryLocations ?? []).flatMap(inWords),
						]),
						remote: remoteOf(j.workplaceType) ?? (j.isRemote ? "remote" : null),
						pay: written(
							salary?.minValue,
							salary?.maxValue,
							salary?.currencyCode,
							salary?.interval,
						),
						postedOn: dayOf(j.publishedAt),
						text:
							tidy(j.descriptionPlain ?? "") || textOf(j.descriptionHtml ?? ""),
					};
				}),
	},
	workable: {
		page: (name) =>
			`https://www.workable.com/api/accounts/${enc(name)}?details=true`,
		read: (answer) =>
			workable.parse(JSON.parse(answer)).jobs.map((j) => ({
				id: j.shortcode,
				title: j.title,
				url: j.url,
				place: listOf([
					j.city,
					j.state,
					j.country,
					...(j.locations ?? [])
						.filter((l) => !l.hidden)
						.map((l) => listOf([l.city, l.region, l.country])),
				]),
				remote:
					remoteOf(j.workplace_type) ?? (j.telecommuting ? "remote" : null),
				pay: null,
				postedOn: dayOf(j.published_on ?? j.created_at),
				text: textOf(j.description ?? ""),
			})),
	},
	teamtailor: {
		page: (host, n) =>
			`https://${host}/jobs.rss?offset=${n * TEAMTAILOR_PAGE}&per_page=${TEAMTAILOR_PAGE}`,
		read: readTeamtailor,
		pageSize: TEAMTAILOR_PAGE,
	},
};

export const idOf = ({ kind, name }: Board, posting: Posting): string =>
	`${kind}:${name}:${posting.id}`.slice(0, 200);
