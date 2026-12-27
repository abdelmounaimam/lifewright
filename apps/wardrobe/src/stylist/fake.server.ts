// The stylist without a key (FAKE_LLM=1): its choices are written here, and the real tools, cards and limits run on
// them. "options" gives a board, "why" a statement of the knowledge, a vote its pick; the first message gets a question,
// any other one a look.

import {
	fakeAnthropic,
	fakeBlocks,
	type FakeMessage,
	type FakeRequest,
	type FakeStep,
	fakeTurn,
} from "@lifewright/chat";

import { appEnv } from "#/env.server";

type Row = { id: string; colour: string };

/** The rows of a search, as the tool wrote them: one JSON a line. */
const rowsOf = (text: string): Row[] =>
	text.split("\n").flatMap((line) => {
		if (!line.startsWith("{")) return [];
		const { id, colour } = JSON.parse(line) as Row;
		return [{ id, colour }];
	});

const textOf = (m: FakeMessage | undefined) =>
	m
		? fakeBlocks(m)
				.map((b) =>
					b.type === "text" ? String((b as { text: string }).text) : "",
				)
				.join("\n")
		: "";

function answer(request: FakeRequest, system: string): FakeStep {
	const messages = request.messages ?? [];
	if (system.startsWith("Write a title"))
		return {
			text: textOf(messages[0]).split(/\s+/).slice(0, 4).join(" ").slice(0, 40),
		};
	// what the app wrote around the words of the person is in blocks of their own, each in a tag
	const { q, calls } = fakeTurn(messages, (raw) =>
		raw.replace(/<(\w+)>[\s\S]*?<\/\1>/g, "").trim(),
	);
	const person = messages.filter(
		(m) => m.role === "user" && fakeBlocks(m).some((b) => b.type === "text"),
	);
	const vote = /<series_vote>[\s\S]*<\/series_vote>/.exec(
		textOf(person.at(-1)),
	)?.[0];
	const done = (name: string) => calls.find((c) => c.name === name);
	const has = (name: string) => request.tools?.some((t) => t.name === name);

	if (/\bcv\b/i.test(q))
		return {
			text: "I only help with clothes and style. Shall we put a look together?",
		};
	if (vote) {
		const gold = vote.split("\n").find((l) => l.includes(": gold"));
		const outfit = gold && /outfit=([\w-]+)/.exec(gold)?.[1];
		if (outfit && !done("present_pick"))
			return {
				tool: "present_pick",
				input: {
					outfit_id: outfit,
					why: "It won your vote.",
					collection_name: "My look",
				},
			};
		return {
			text: outfit
				? "That one is your look. Keep it if you like it."
				: "Nothing won. Another round, with other colours?",
		};
	}
	const word = /^(?:remember|never)\b.*/i.exec(q)?.[0];
	if (word && !done("remember"))
		return { tool: "remember", input: { note: word.slice(0, 120) } };
	if (word) return { text: "Noted." };
	if (/\bwhy\b/i.test(q) && has("knowledge_search")) {
		const search = done("knowledge_search");
		if (!search)
			return {
				tool: "knowledge_search",
				input: { words: q.replace(/\bwhy\b/i, "") },
			};
		const found = search.result.split("\n").find((l) => l.startsWith("{"));
		if (found && !done("knowledge_quote"))
			return {
				tool: "knowledge_quote",
				input: { id: (JSON.parse(found) as Row).id },
			};
		return {
			text: found ? "Here is what they say." : "They do not speak of it.",
		};
	}
	const board = /\b(options|several|compare)\b/i.test(q);
	if (person.length === 1 && !board)
		return {
			tool: "ask",
			input: {
				question: "What is it for?",
				choices: ["Work", "Weekend", "A dinner", "Sport"],
			},
		};
	const slots = ["shoes", "bottom", "base"] as const;
	const searches = calls.filter((c) => c.name === "search_rack");
	const next = slots[searches.length];
	if (next) return { tool: "search_rack", input: { slot: next } };
	const [shoes, bottoms, bases] = searches.map((c) => rowsOf(c.result)) as [
		Row[],
		Row[],
		Row[],
	];
	const ref = (r: Row) => ({ piece_id: r.id, colour: r.colour });
	const [shoe, bottom, base] = [shoes[0], bottoms[0], bases[0]];
	if (!shoe || !bottom || !base)
		return {
			text: "Your rack has not enough for a whole look: it needs shoes, a bottom and a top.",
		};
	if (board) {
		const said = done("propose_series");
		if (said)
			return {
				text: said.error
					? `I could not make that board. ${said.result}`
					: "Make the pictures, then give each one a heart or a cross.",
			};
		const others = bottoms.length >= 3 ? bottoms : bases;
		if (others.length < 3)
			return { text: "Your rack has not enough pieces to compare yet." };
		return {
			tool: "propose_series",
			input: {
				title: "One change",
				axis: "Only one piece changes, the rest stays the same.",
				looks: others.slice(0, 4).map((r, i) => ({
					label: `Choice ${i + 1}`,
					slots: {
						shoes: ref(shoe),
						bottom: ref(others === bottoms ? r : bottom),
						base: ref(others === bases ? r : base),
					},
				})),
			},
		};
	}
	const look = done("propose_outfit");
	if (!look)
		return {
			tool: "propose_outfit",
			input: {
				slots: { shoes: ref(shoe), bottom: ref(bottom), base: ref(base) },
				why: "Plain pieces in tones that go together.",
			},
		};
	return {
		text: look.error
			? `I could not put that together. ${look.result}`
			: "Here is a first look. Tell me what you would change.",
	};
}

export const fakeStylist = () =>
	appEnv.get("FAKE_LLM") === "1"
		? fakeAnthropic({ answer, delayMs: () => appEnv.get("FAKE_LLM_DELAY_MS") })
		: null;
