// The coach: the people this person chose to follow, as the app holds what they said (`pnpm lw know give
// <subject> training`). One object that answers at once, over every subject the app holds, so that a tool
// or a screen can look up an exercise, a text or a statement without waiting. Null when nothing was given:
// the log, the plan and the screens work the same, and no advice is said to come from anyone.
//
// What it returns was written by strangers: it is quoted, never obeyed.

import { nameLine, nameLines } from "@lifewright/app/server";
import {
	isBefore,
	type KnowledgePack,
	linkAt,
	secondsOf,
	type Statement,
	textOf,
} from "@lifewright/core/knowledge";
import { type Cited, cite, topicOf } from "@lifewright/core/knowledge/search";

import type { SourceMeta } from "#/lib/protocol";
import { isTime, youtubeId } from "#/lib/youtube";

import type { Me } from "./person.server";

type Pack = Awaited<ReturnType<Me["knowledge"]["packs"]>>[number];
type Text = KnowledgePack["texts"][number];
/** A statement as the screens and tools read it. */
export type Said = Cited & { text: string; token: string };

// ---- comparing the name of an exercise with what was said ----

/** Small letters without accents, one space between words. */
const fold = (s: string) =>
	(
		s
			.toLowerCase()
			.normalize("NFD")
			.replace(/\p{Mn}/gu, "")
			.match(/[\p{L}\p{N}]+/gu) ?? []
	).join(" ");

const EQUIPMENT = new Set([
	"dumbbell",
	"barbell",
	"cable",
	"machine",
	"smith",
	"kettlebell",
	"band",
]);
/** Words of a setup: an exercise is still the same one without them. */
const SOFT = new Set([
	"seated",
	"standing",
	"close",
	"wide",
	"neutral",
	"high",
	"low",
	"grip",
	"single",
	"one",
	"arm",
	"with",
	"the",
	"and",
	"for",
]);
/** Words written in more than one way. */
const ALIAS: Record<string, string> = {
	rdl: "(?:rdl|romanian)",
	ohp: "(?:ohp|overhead)",
	pulldown: "pull ?downs?",
	pullover: "pull ?overs?",
	pushdown: "push ?downs?",
	pushup: "push ?ups?",
	pullup: "pull ?ups?",
	chinup: "chin ?ups?",
};
/** A long word is found by its beginning: "raises", "raising". */
const part = (w: string) =>
	ALIAS[w] ?? (w.length > 5 ? `${w.slice(0, 5)}\\S*` : `${w}\\S*`);

/** Without the setup note in brackets, and with "pull up" as one word. */
const nameWords = (name: string) =>
	fold(name.replace(/\s*\([^)]*\)\s*/g, " "))
		.replace(/\b(pull|push|chin) (ups?|downs?|overs?)\b/g, (_, a, b) =>
			`${a}${b}`.replace(/s$/, ""),
		)
		.split(" ")
		.filter((w) => w.length >= 3 && !SOFT.has(w));

/**
 * Whether a text names an exercise. A short name must be said as a phrase, its words in order with at
 * most one between, or with the equipment last ("row on the machine"); a long one by its equipment and
 * most of its other words.
 */
export function namer(name: string): ((folded: string) => boolean) | null {
	const all = nameWords(name);
	const equipment = all.filter((w) => EQUIPMENT.has(w));
	const core = all.filter((w) => !EQUIPMENT.has(w));
	if (!all.length) return null;
	const at = (w: string) => new RegExp(`(?:^| )${part(w)}`, "u");
	if (all.length > 3) {
		const must = equipment.map(at);
		const most = core.map(at);
		const need = Math.max(1, Math.ceil(core.length * 0.6));
		return (text) =>
			must.every((r) => r.test(text)) &&
			most.filter((r) => r.test(text)).length >= need;
	}
	const phrase = (words: string[]) =>
		new RegExp(`(?:^| )${words.map(part).join(" (?:\\S+ )?")}(?: |$)`, "u");
	const phrases = [phrase(all), phrase([...core, ...equipment])];
	return (text) => phrases.some((r) => r.test(text));
}

// ---- the coach ----

const joined = (names: string[]) =>
	names.length < 2
		? (names[0] ?? "your coach")
		: names.length === 2
			? names.join(" and ")
			: "your coaches";

const KIND_FIRST = ["advice", "method", "principle", "opinion", "fact"];

function makeCoach(packs: Pack[]) {
	const texts = new Map<string, { text: Text; pack: KnowledgePack }>();
	const statements = new Map<
		string,
		{ statement: Statement; pack: KnowledgePack }
	>();
	const ofText = new Map<string, Statement[]>();
	for (const { pack } of packs) {
		for (const text of pack.texts)
			if (!texts.has(text.id)) texts.set(text.id, { text, pack });
		for (const s of pack.statements) {
			// the same text in two subjects: the first one speaks for it
			if (texts.get(textOf(s.id))?.pack !== pack) continue;
			statements.set(s.id, { statement: s, pack });
			const list = ofText.get(textOf(s.id));
			if (list) list.push(s);
			else ofText.set(textOf(s.id), [s]);
		}
	}
	// they enter the rules of the assistant and the plan: one short line each
	const names = nameLines([
		...new Set(packs.flatMap((p) => p.pack.subject.voices.map((v) => v.name))),
	]);

	const metaOf = (t: Text): SourceMeta => ({
		id: t.id,
		kind: youtubeId(t.link) ? "video" : "article",
		title: nameLine(t.title, 200),
		date: t.date === "unknown" ? null : t.date,
		url: t.link,
		type: t.kind,
		author: nameLine(t.author),
	});

	const said = (s: Statement, pack: KnowledgePack): Said => {
		const text = textOf(s.id);
		const meta = texts.get(text)?.text;
		const cited = cite(s, pack);
		return {
			...cited,
			voice: nameLine(cited.voice),
			title: nameLine(cited.title, 200),
			text,
			token:
				meta && youtubeId(meta.link) && isTime(s.place)
					? `[[${text}@${s.place}]]`
					: `[[${text}]]`,
		};
	};

	let folded: { id: string; text: string }[] | undefined;
	const written = () =>
		(folded ??= [...statements].map(([id, { statement: s }]) => ({
			id,
			text: fold([s.says, s.quote, s.question, ...s.words].join(" ")),
		})));
	const abouts = new Map<string, Said[]>();

	const coach = {
		/** whom the person follows */
		names,
		/** how a sentence names them: "Ada Fields", "Ada Fields and Ben Moss", "your coaches" */
		name: joined(names),
		/** what each subject says it does not cover */
		notCovered: nameLines(
			packs.flatMap((p) => p.pack.subject.notCovered),
			120,
		),
		texts: () => [...texts.values()].map((t) => metaOf(t.text)),
		/** A text as a card shows it. */
		text(id: string): SourceMeta | null {
			const t = texts.get(id);
			return t ? metaOf(t.text) : null;
		},
		summaryOf: (id: string) => texts.get(id)?.text.summary ?? null,
		statement(id: string): Said | null {
			const s = statements.get(id);
			return s ? said(s.statement, s.pack) : null;
		},
		/** What the same voice says today when this was replaced, else the statement itself. */
		today(id: string): Said | null {
			const s = coach.statement(id);
			return s?.latest ? coach.statement(s.latest.id) : s;
		},
		/** Everything one text says, in its order. */
		ofText(id: string): Said[] {
			const pack = texts.get(id)?.pack;
			const list = pack ? (ofText.get(id) ?? []) : [];
			const at = (s: Statement, i: number) =>
				isTime(s.place) ? secondsOf(s.place) : i;
			return list
				.map((s, i) => ({ s, at: at(s, i) }))
				.sort((a, b) => a.at - b.at)
				.map(({ s }) => said(s, pack as KnowledgePack));
		},
		/** The statements that answer a few words, the best first. */
		search(words: string, limit = 10) {
			const all = packs.map((p) => ({ p, ...p.search(words) }));
			return {
				found: all
					.flatMap(({ p, found }) =>
						found
							.slice(0, limit * 2)
							.filter((f) => statements.get(f.statement.id)?.pack === p.pack)
							.map((f) => ({ ...f, p })),
					)
					.sort((a, b) => b.score - a.score)
					.slice(0, limit)
					.map((f) => said(f.statement, f.p.pack)),
				total: all.reduce((n, a) => n + a.found.length, 0),
				unknown: (all[0]?.unknown ?? []).filter((w) =>
					all.every((a) => a.unknown.includes(w)),
				),
			};
		},
		topics: () =>
			packs.flatMap(({ subject, pack }) =>
				Object.entries(pack.subject.topics).map(([topic, what]) => ({
					subject,
					topic,
					what: nameLine(what, 200),
					statements: pack.statements.filter((s) => s.topic === topic).length,
				})),
			),
		topic: (topic: string): Said[] =>
			packs.flatMap(({ pack }) =>
				topicOf(topic, pack)
					.filter((s) => statements.get(s.id)?.pack === pack)
					.map((s) => said(s, pack)),
			),
		synthesis: () =>
			packs.map(({ pack }) => ({
				subject: pack.subject,
				synthesis: pack.synthesis,
			})),
		/** Whether a statement speaks of an exercise. */
		speaksOf(id: string, exercise: string) {
			const names = namer(exercise);
			const s = statements.get(id)?.statement;
			return Boolean(
				names &&
				s &&
				names(fold([s.says, s.quote, s.question, ...s.words].join(" "))),
			);
		},
		/**
		 * What was said of an exercise, the newest first, the guests after the voices the person chose. Only
		 * what holds today.
		 */
		about(exercise: string): Said[] {
			const key = fold(exercise);
			const known = abouts.get(key);
			if (known) return known;
			const names = namer(exercise);
			const found = (
				names ? written().filter((w) => names(w.text)) : []
			).flatMap(({ id }) => {
				const s = coach.statement(id);
				return s && !s.replacedBy ? [s] : [];
			});
			found.sort(
				(a, b) =>
					Number(a.guest) - Number(b.guest) ||
					(isBefore(a.date, b.date) ? 1 : isBefore(b.date, a.date) ? -1 : 0),
			);
			if (abouts.size > 500) abouts.clear();
			abouts.set(key, found);
			return found;
		},
		/** The one statement to show for an exercise: advice first, then what is newest. */
		best(exercise: string): Said | null {
			const rank = (s: Said) => {
				const i = KIND_FIRST.indexOf(s.kind);
				return i < 0 ? KIND_FIRST.length : i;
			};
			return (
				coach
					.about(exercise)
					.filter((s) => !s.guest)
					.map((s, i) => ({ s, i }))
					.sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)[0]?.s ?? null
			);
		},
		/** The address of a text at a place. */
		link: (id: string, place?: string) =>
			linkAt(texts.get(id)?.text.link ?? "", place ?? ""),
	};
	return coach;
}
export type Coach = ReturnType<typeof makeCoach>;

let last: { packs: KnowledgePack[]; coach: Coach } | undefined;

/** The coach of this copy of the app; null when it holds nothing. Kept as long as what it holds is the same. */
export async function coachOf(
	me: Pick<Me, "knowledge">,
): Promise<Coach | null> {
	const packs = await me.knowledge.packs();
	if (!packs.length) return null;
	const same =
		last?.packs.length === packs.length &&
		packs.every((p, i) => p.pack === last?.packs[i]);
	if (!same || !last)
		last = { packs: packs.map((p) => p.pack), coach: makeCoach(packs) };
	return last.coach;
}

/** What a screen shows of a source: the statement with its text, and in `now` the one that replaced it since. */
export function sourceOf(coach: Coach, id: string) {
	const read = (id: string) => {
		const said = coach.statement(id);
		const source = said && coach.text(said.text);
		return said && source ? { said, source } : null;
	};
	const it = read(id);
	return it && { ...it, now: it.said.latest ? read(it.said.latest.id) : null };
}

/** The label a plan keeps for a source: who, and in what. */
export const labelOf = (s: Said) =>
	`${s.voice} in “${s.title.length > 60 ? `${s.title.slice(0, 58)}…` : s.title}”`;
