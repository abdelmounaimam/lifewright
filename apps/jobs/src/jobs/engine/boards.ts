// Which public job board a careers link names. Only the boards whose own documentation says that anyone may
// read their list of jobs are here (worker/boards.ts says where each one says it).

export const BOARD_KINDS = [
	"greenhouse",
	"lever",
	"lever-eu",
	"ashby",
	"workable",
	"teamtailor",
] as const;
export type BoardKind = (typeof BOARD_KINDS)[number];
export type Board = { kind: BoardKind; name: string };

export const BOARD_LABEL: Record<BoardKind, string> = {
	greenhouse: "Greenhouse",
	lever: "Lever",
	"lever-eu": "Lever",
	ashby: "Ashby",
	workable: "Workable",
	teamtailor: "Teamtailor",
};
export const BOARD_NAMES = [...new Set(Object.values(BOARD_LABEL))];

/** What a board calls a company: it goes into an address, so nothing else may be in it. */
const NAME = /^\w[\w.-]{0,99}$/;
const HOST = /^(?=.{4,200}$)(?:[a-z0-9-]+\.)+[a-z]{2,}$/;

export const writeBoard = ({ kind, name }: Board) => `${kind}:${name}`;
export function readBoard(text: string | null): Board | null {
	const [, kind, name] = /^([a-z-]+):(.+)$/.exec(text ?? "") ?? [];
	const known = BOARD_KINDS.find((k) => k === kind);
	if (!known || !name) return null;
	return (known === "teamtailor" ? HOST : NAME).test(name)
		? { kind: known, name }
		: null;
}

/** The board of a careers link, or null when it is not one that programs may read. */
export function boardOf(link: string): Board | null {
	let url: URL;
	try {
		url = new URL(link);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	const host = url.hostname.toLowerCase().replace(/^www\./, "");
	const [first = "", second = "", third = ""] = url.pathname
		.split("/")
		.filter(Boolean)
		.map((part) => {
			try {
				return decodeURIComponent(part);
			} catch {
				return "";
			}
		});
	const board = (kind: BoardKind, name: string): Board | null =>
		(kind === "teamtailor" ? HOST : NAME).test(name) ? { kind, name } : null;

	switch (host) {
		case "boards.greenhouse.io":
		case "job-boards.greenhouse.io":
			return first === "embed"
				? board("greenhouse", url.searchParams.get("for") ?? "")
				: board("greenhouse", first);
		case "boards-api.greenhouse.io":
			return first === "v1" && second === "boards"
				? board("greenhouse", third)
				: null;
		case "jobs.lever.co":
			return board("lever", first);
		case "jobs.eu.lever.co":
			return board("lever-eu", first);
		case "jobs.ashbyhq.com":
			return board("ashby", first);
		case "apply.workable.com":
			return board("workable", first);
	}
	const sub = /^([a-z0-9-]+)\.workable\.com$/.exec(host)?.[1];
	if (sub && !["help", "resources", "jobs", "api"].includes(sub))
		return board("workable", sub);
	if (
		(host.endsWith(".teamtailor.com") &&
			!/^(?:api|support|docs|app)\./.test(host)) ||
		// a careers site under the company's own address says what it is by its feed
		/^(?:[a-z]{2}(?:-[a-z]{2})?\/)?jobs\.rss$/i.test(url.pathname.slice(1))
	)
		return board("teamtailor", host);
	return null;
}

/** A name to start with, from the link: "https://jobs.lever.co/blue-harbour" is "Blue Harbour". */
export function nameFromLink(link: string): string | null {
	const board = boardOf(link);
	let name = board && board.kind !== "teamtailor" ? board.name : "";
	if (!name)
		try {
			const parts = new URL(link).hostname
				.replace(/^www\./, "")
				.replace(/\.teamtailor\.com$/, ".x")
				.split(".");
			// "careers.northwind.example": the part before the last one
			name = parts.at(-2) ?? "";
		} catch {
			return null;
		}
	const words = name.split(/[-_.]+/).filter(Boolean);
	return words.length
		? words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ")
		: null;
}

/** An answer of setup, "Northwind https://jobs.lever.co/northwind", a name or a link alone. */
export function companyFrom(
	answer: string,
): { name: string; careersUrl: string | null } | null {
	const link = /https?:\/\/\S+/.exec(answer)?.[0].replace(/[),.;]+$/, "");
	const careersUrl = link && URL.canParse(link) ? link : null;
	const said = answer
		.replace(link ?? "", " ")
		.replaceAll(/\s+/g, " ")
		.replace(/^[\s:,(-]+|[\s:,(-]+$/g, "")
		.slice(0, 80);
	const name = said || (careersUrl && nameFromLink(careersUrl));
	return name ? { name, careersUrl } : null;
}
