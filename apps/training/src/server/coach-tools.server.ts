// What the coach said, for the conversation in the app: five tools over the packs the app holds
// (coach.server.ts). They answer with the token to copy for a citation, and with the texts shown under
// each step. No tool reads a file, runs a command or opens a page: the statements are all there is.

import { voiceOf } from "@lifewright/core/knowledge/search";
import { z } from "zod";

import { asQuote } from "#/lib/match";
import type { SourceMeta } from "#/lib/protocol";
import { isTime } from "#/lib/youtube";

import type { Coach, Said } from "./coach.server";
import type { AppOutcome } from "./tool";

export type CoachOutcome = AppOutcome & {
	sources: SourceMeta[];
	/** exact words read: the moment of the video they were said at */
	place?: string;
};
export type CoachTool = {
	name: string;
	description: string;
	inputSchema: z.ZodRawShape;
	run: (args: never) => CoachOutcome;
};

const tool = <S extends z.ZodRawShape>(
	name: string,
	description: string,
	inputSchema: S,
	run: (args: z.infer<z.ZodObject<S>>) => CoachOutcome,
): CoachTool => ({ name, description, inputSchema, run });

const plural = (n: number, one: string, many: string) =>
	`${n} ${n === 1 ? one : many}`;
const short = (s: string, n = 64) =>
	s.length > n ? `${s.slice(0, n - 1)}…` : s;
/** Written by strangers: a line of theirs never looks like one of ours. */
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const when = (date: string) => (date === "unknown" ? "no date" : date);

/** A statement for the model: whether it holds, when, who, and the token that cites it. */
export function sayLine(s: Said) {
	const later = s.latest
		? ` The same voice later (${when(s.latest.date)}): ${flat(s.latest.says)} (id ${s.latest.id})`
		: "";
	return [
		`- [${s.replacedBy ? "REPLACED, never as advice" : "HOLDS TODAY"} | ${when(s.date)} | ${s.kind}] ${voiceOf(s)}: ${flat(s.says)}${s.for ? ` (holds for: ${flat(s.for)})` : ""}${later}`,
		`  source: “${flat(short(s.title))}”, ${flat(s.place)} ${s.token} (id ${s.id})`,
	].join("\n");
}

/** One chip per text, and per title: a video and its article under the same title read as one twice. */
function sourcesOf(coach: Coach, said: Said[], limit = 6): SourceMeta[] {
	const seen = new Set<string>();
	return said
		.flatMap((s) => coach.text(s.text) ?? [])
		.filter((t) => {
			const title = t.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
			if (seen.has(t.id) || seen.has(title)) return false;
			seen.add(t.id);
			seen.add(title);
			return true;
		})
		.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
		.slice(0, limit);
}

const NOTHING =
	"Nothing found. Try other words, or a topic of knowledge_overview, before you say that they do not speak of it.";

/** What was said of one exercise, for this conversation and for Claude through the connector. */
export function exerciseText(coach: Coach, name: string, limit = 12) {
	const all = coach.about(name);
	return {
		shown: all.slice(0, limit),
		total: all.length,
		text: all.length
			? `${plural(all.length, "statement", "statements")} on ${name}, the newest first, guests last:\n${all.slice(0, limit).map(sayLine).join("\n")}`
			: `${coach.name} said nothing about “${name}” in what the app holds. Try a shorter or more common name of it.`,
	};
}

export function coachTools(coach: Coach): CoachTool[] {
	const topics = coach.topics();
	const names = [...new Set(topics.map((t) => t.topic))];
	const topicList = topics
		.map((t) => `${t.topic} (${t.statements}): ${t.what}`)
		.join("\n");
	const missing = coach.notCovered.length
		? `\n\nNot covered by what the app holds: ${coach.notCovered.join("; ")}.`
		: "";
	return [
		tool(
			"knowledge_overview",
			`What ${coach.name} thinks today, in a few pages, and the list of topics. With a topic: its statements, the newest first. Read it first for any new subject.`,
			{ topic: z.enum(names as [string, ...string[]]).optional() },
			({ topic }) => {
				if (!topic)
					return {
						text: `${coach
							.synthesis()
							.map((s) => `${s.subject.name}\n\n${s.synthesis}`)
							.join("\n\n")}\n\nTopics:\n${topicList}${missing}`,
						summary: "Read the overview of what they think today",
						sources: [],
					};
				const all = coach.topic(topic);
				const today = all.filter((s) => !s.replacedBy);
				const shown = [
					...today.filter((s) => !s.guest),
					...today.filter((s) => s.guest),
				].slice(0, 30);
				const old = all.filter((s) => s.replacedBy).slice(0, 10);
				const years = all
					.map((s) => Number(s.date.slice(0, 4)))
					.filter(Boolean);
				const [lo, hi] = [Math.min(...years), Math.max(...years)];
				return {
					text: `${today.length} statements hold today:\n${shown.map(sayLine).join("\n")}${old.length ? `\n\nWhat changed since:\n${old.map(sayLine).join("\n")}` : ""}`,
					summary: `${plural(new Set(all.map((s) => s.text)).size, "source", "sources")}${years.length ? `, ${lo === hi ? lo : `${lo} to ${hi}`}` : ""}`,
					sources: sourcesOf(coach, shown, 8),
				};
			},
		),
		tool(
			"knowledge_search",
			`Searches everything ${coach.name} said in what the app holds: who, when, what replaced it since, and the token that cites it. Two to five words, then other words: a whole question finds less.`,
			{
				words: z.string().min(1).max(200),
				limit: z.number().int().min(1).max(25).optional(),
			},
			({ words, limit }) => {
				const { found, total, unknown } = coach.search(words, limit ?? 10);
				return {
					text: found.length
						? `${total} share a word, the ${found.length} best:\n${found.map(sayLine).join("\n")}${unknown.length ? `\n\nNo statement has: ${unknown.join(", ")}.` : ""}`
						: `${NOTHING}${missing}`,
					// how many share one word is noise for the reader: say what was read
					summary: found.length
						? plural(
								found.length,
								"most relevant statement",
								"most relevant statements",
							)
						: "No matching statement",
					sources: sourcesOf(coach, found),
				};
			},
		),
		tool(
			"knowledge_exercise",
			`Everything ${coach.name} said about one exercise that still holds, the newest first. A fuzzy name is fine (e.g. "seated leg curl").`,
			{
				name: z.string().min(2).max(80),
				limit: z.number().int().min(1).max(30).optional(),
			},
			({ name, limit }) => {
				const r = exerciseText(coach, name, limit);
				return {
					text: r.text,
					summary: r.total
						? `${plural(r.total, "statement", "statements")} across ${plural(new Set(coach.about(name).map((s) => s.text)).size, "source", "sources")}`
						: `Nothing on “${short(name, 40)}”`,
					sources: sourcesOf(coach, r.shown),
				};
			},
		),
		tool(
			"knowledge_quote",
			"The exact words behind a statement (its id, as the other tools give it). Read them before you give a figure or a wording as theirs.",
			{ statement: z.string().min(1).max(200) },
			({ statement }) => {
				const s = coach.statement(statement);
				if (!s)
					return {
						text: `No statement has the id ${statement}. The other tools give the ids.`,
						summary: "Unknown statement",
						sources: [],
					};
				return {
					text: `${sayLine(s)}\n  the exact words: “${flat(s.quote)}”`,
					summary: `“${asQuote(flat(s.quote))}”`,
					sources: sourcesOf(coach, [s]),
					...(isTime(s.place) ? { place: s.place } : {}),
				};
			},
		),
		tool(
			"knowledge_text",
			"One video, article or book: its summary and everything it says, in its order. Takes its id or words of its title.",
			{ text: z.string().min(2).max(200) },
			({ text }) => {
				const all = coach.texts();
				const wanted = text.toLowerCase();
				const hits = all.filter((t) => t.title.toLowerCase().includes(wanted));
				const one =
					coach.text(text) ?? (hits.length === 1 ? hits[0] : undefined);
				if (!one)
					return {
						text: hits.length
							? `Several match:\n${hits
									.slice(0, 20)
									.map((t) => `- ${t.id} (${t.date ?? "no date"}) ${t.title}`)
									.join("\n")}`
							: "No text matches. knowledge_search gives the ids.",
						summary: "Looked for a source",
						sources: [],
					};
				const said = coach.ofText(one.id);
				return {
					text: `“${flat(one.title)}” (${one.date ?? "no date"}, ${one.type}, by ${one.author})\n${coach.summaryOf(one.id) ?? ""}\n${said.slice(0, 60).map(sayLine).join("\n")}`,
					summary: `Opened “${short(one.title, 48)}”`,
					sources: [one],
				};
			},
		),
	];
}
