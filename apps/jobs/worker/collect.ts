// A look at the job boards of the companies the person follows: one after the other, slowly, and nothing
// else. It reads lists that companies publish for anyone (boards.ts), leaves out what a rule can leave
// out (rules.ts), and never opens an account, sends a form or writes to anyone.

import type { Collect, Source } from "@lifewright/app/worker";
import { z } from "zod";

import {
	type Back,
	type FoundOffer,
	foundOfferSchema,
	searchSchema,
	urlSchema,
} from "#/jobs/contract";
import { type BoardKind, BOARD_LABEL, readBoard } from "#/jobs/engine/boards";
import { nameKey } from "#/jobs/engine/names";
import { payIn } from "#/jobs/engine/pay";

import { idOf, type Posting, READERS } from "./boards";
import { closeness, type Rules, whyNot } from "./rules";

const givenSchema = z.object({
	companies: z.array(
		z.object({
			id: z.string(),
			name: z.string(),
			board: z.string(),
			/** the ids of its offers that the app shows */
			has: z.array(z.string()),
		}),
	),
	/** the companies that must not know. Here and not with the answers: the judge has no use for them */
	quiet: z.array(z.string()),
});
const answersSchema = searchSchema
	.pick({ work: true, places: true, remote: true, payFloor: true })
	.extend({
		work: searchSchema.shape.work.nullish(),
		places: searchSchema.shape.places.nullish(),
		payFloor: searchSchema.shape.payFloor.nullish(),
		remote: searchSchema.shape.remote.nullish(),
	});

/** A run says at most so many sources (core/worker.ts). */
const BOARDS_MAX = 50;
/** Lever asks for a second between two requests; everyone gets more. */
const PAUSE_MS = 1500;
const PAGES_MAX = 5;
const ANSWERS_WITHIN_MS = 30_000;
const TOO_LONG = 40_000_000;
const TEXT_MAX = 20_000;
const TITLES_MAX = 300;

/** The start and the end of an offer: what it asks is in the first, the pay and the place often in the second. */
function shortened(text: string): string {
	if (text.length <= TEXT_MAX) return text;
	const mark = `\n\n[${text.length - TEXT_MAX} characters are cut here]\n\n`;
	const room = TEXT_MAX - mark.length - 20;
	const end = Math.floor(room / 3);
	return text.slice(0, room - end) + mark + text.slice(-end);
}

const pause = (ms: number, signal: AbortSignal) =>
	new Promise<void>((done, fail) => {
		signal.throwIfAborted();
		const stop = () => {
			clearTimeout(timer);
			fail(signal.reason);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", stop);
			done();
		}, ms);
		signal.addEventListener("abort", stop, { once: true });
	});

/** What went wrong with a board, in words of ours: never a word of its page. */
class Silent extends Error {
	/** it asked to be left alone: its other companies are not read either */
	readonly stop: boolean;
	constructor(says: string, stop = false) {
		super(says);
		this.stop = stop;
	}
}

async function answerOf(url: string, signal: AbortSignal): Promise<string> {
	let res: Response;
	try {
		res = await fetch(url, {
			signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWERS_WITHIN_MS)]),
			headers: {
				accept: "application/json, application/rss+xml, application/xml",
				"user-agent": "job-board-reader/1.0",
			},
		});
	} catch {
		signal.throwIfAborted();
		throw new Silent("It could not be reached.");
	}
	if (res.ok) {
		const body = await res.text().catch(() => {
			signal.throwIfAborted();
			throw new Silent("Its answer was cut.");
		});
		if (body.length > TOO_LONG) throw new Silent("Its answer is too long.");
		return body;
	}
	await res.body?.cancel();
	if (res.status === 404)
		throw new Silent("There is no such board any more. Paste its link again.");
	if (res.status === 429 || res.status === 403)
		throw new Silent(`It refused to be read (${res.status}).`, true);
	throw new Silent(`It answered ${res.status}.`);
}

export const collect: Collect = async ({
	answers,
	given,
	subject,
	log,
	signal,
}) => {
	const { companies, quiet: hidden } = givenSchema.parse(given);
	if (!companies.length)
		throw new Error(
			"You follow no company whose job board can be read. Add one in Settings, with the link of one of its offers.",
		);
	const said = answersSchema.parse({
		work: answers.work,
		places: answers.places,
		remote: answers.remote,
		payFloor: answers.payFloor,
	});
	const rules: Rules = {
		work: said.work ?? [],
		places: said.places ?? [],
		remote: said.remote ?? "possible",
		payFloor: said.payFloor ?? null,
		currency: subject.currency,
	};
	const quiet = new Set(hidden.map(nameKey));

	const sources: Source[] = [];
	const leftOut: Record<string, number> = {};
	const out = (why: string, n = 1) => {
		leftOut[why] = (leftOut[why] ?? 0) + n;
	};
	const items: { offer: FoundOffer; close: number }[] = [];
	const back: Back = { gone: [], out: [], titles: [] };
	// so that one long board does not hide the others
	const titlesEach = Math.floor(
		TITLES_MAX / Math.min(companies.length, BOARDS_MAX),
	);
	const refusedBy = new Set<BoardKind>();
	let asked = false;

	const read = async (
		kind: BoardKind,
		name: string,
	): Promise<{ postings: Posting[]; whole: boolean }> => {
		const reader = READERS[kind];
		const all: Posting[] = [];
		for (let n = 0; n < (reader.pageSize ? PAGES_MAX : 1); n++) {
			if (asked) await pause(PAUSE_MS, signal);
			asked = true;
			const answer = await answerOf(reader.page(name, n), signal);
			let page: Posting[];
			try {
				page = reader.read(answer);
			} catch {
				throw new Silent(
					"It answered in a shape this app does not know: the board may have changed.",
				);
			}
			all.push(...page);
			if (page.length < (reader.pageSize ?? Number.POSITIVE_INFINITY))
				return { postings: all, whole: true };
		}
		return { postings: all, whole: false };
	};

	if (companies.length > BOARDS_MAX)
		log(
			`${companies.length - BOARDS_MAX} companies wait for the next look: one reads ${BOARDS_MAX} boards.`,
		);
	for (const company of companies.slice(0, BOARDS_MAX)) {
		const board = readBoard(company.board);
		const source = { name: company.name.slice(0, 80), found: 0 };
		if (!board) {
			sources.push({
				...source,
				ok: false,
				problem: "Its link is not a board.",
			});
			continue;
		}
		if (refusedBy.has(board.kind)) {
			sources.push({
				...source,
				ok: false,
				problem: `Not asked: ${BOARD_LABEL[board.kind]} refused to be read a moment ago.`,
			});
			continue;
		}
		let postings: Posting[];
		let whole: boolean;
		try {
			({ postings, whole } = await read(board.kind, board.name));
		} catch (e) {
			if (!(e instanceof Silent)) throw e;
			if (e.stop) refusedBy.add(board.kind);
			sources.push({ ...source, ok: false, problem: e.message });
			continue;
		}
		log(`${company.name}: ${postings.length}`);
		sources.push({
			...source,
			ok: true,
			found: postings.length,
			problem: null,
		});
		if (quiet.has(nameKey(company.name))) {
			out("they must not learn that you look", postings.length);
			continue;
		}
		const has = new Set(company.has);
		const met = new Set<string>();
		let titles = 0;
		for (const p of postings) {
			const id = idOf(board, p);
			// a list that changed between two pages shows an offer twice
			if (met.has(id)) continue;
			met.add(id);
			const there = has.delete(id);
			const why = whyNot(p, rules);
			if (why) {
				out(why);
				if (there) back.out.push(id);
				const link = urlSchema.safeParse(p.url);
				const title = p.title.trim().slice(0, 200);
				if (link.success && title && titles++ < titlesEach)
					back.titles.push({
						companyId: company.id,
						title,
						url: link.data,
						why,
					});
				continue;
			}
			const item = foundOfferSchema.safeParse({
				id,
				companyId: company.id,
				company: company.name,
				title: p.title.slice(0, 200),
				url: p.url,
				place: p.place?.slice(0, 200) || null,
				remote: p.remote,
				// read in the text it is shown, and leaves nothing out: only the board itself is that sure
				pay: p.pay ?? payIn(p.text, null),
				postedOn: p.postedOn,
				text: shortened(p.text),
			});
			if (item.success)
				items.push({ offer: item.data, close: closeness(p, rules) });
			else out("not in a shape the app takes");
		}
		// a board of which one saw only the first pages says nothing of what it did not show
		if (whole) back.gone.push(...has);
	}
	// the judge reads a limited number at each look
	items.sort((a, b) => b.close - a.close);
	return { items: items.map((i) => i.offer), sources, leftOut, back };
};
