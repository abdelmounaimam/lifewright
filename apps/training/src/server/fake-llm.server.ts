// Answers written in the code, in place of the Anthropic API (FAKE_LLM=1): work on the screens, and the
// tests of the conversation, need no key and cost nothing. The real loop (agent.server.ts), the real
// tools and the real cards run against it: only the model's choices are written here. It reads the
// conversation it is sent, picks the tool calls a coach would make for the question, and writes a short
// answer from what the tools returned.

import { appEnv } from "#/env.server";
import type { PlanExercise } from "#/gym/program";
import { startingPlans } from "#/gym/templates";

type Block =
	| { type: "text"; text: string }
	| {
			type: "tool_use";
			id: string;
			name: string;
			input: Record<string, unknown>;
	  }
	| {
			type: "tool_result";
			tool_use_id: string;
			content: unknown;
			is_error?: boolean;
	  }
	| { type: string; [k: string]: unknown };
type Msg = { role: "user" | "assistant"; content: string | Block[] };
type Req = {
	model?: string;
	messages?: Msg[];
	system?: unknown;
	stream?: boolean;
	tools?: { name: string }[];
};

export const fakeEnabled = () => appEnv.get("FAKE_LLM") === "1";

const blocks = (m: Msg): Block[] =>
	typeof m.content === "string"
		? [{ type: "text", text: m.content }]
		: m.content;
const textOf = (c: unknown): string =>
	typeof c === "string"
		? c
		: Array.isArray(c)
			? c
					.map((x) =>
						x && typeof x === "object" && "text" in x
							? String((x as { text: unknown }).text)
							: "",
					)
					.join("\n")
			: "";

/** The person's words, without the log, the history and the reminders around them. */
function question(raw: string) {
	let q = raw.replace(/<training_log>[\s\S]*?<\/training_log>/g, "");
	const nm = q.lastIndexOf("New message:\n");
	if (nm >= 0) q = q.slice(nm + "New message:\n".length);
	return q.trim();
}

type Turn = {
	q: string;
	calls: {
		name: string;
		input: Record<string, unknown>;
		result: string;
		error: boolean;
	}[];
};
function readTurn(messages: Msg[]): Turn {
	let start = -1;
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (
			m.role === "user" &&
			blocks(m).some(
				(b) => b.type === "text" && String((b as { text: string }).text).trim(),
			)
		) {
			start = i;
			break;
		}
	}
	const q =
		start >= 0
			? question(
					blocks(messages[start])
						.filter((b) => b.type === "text")
						.map((b) => String((b as { text: string }).text))
						.join("\n"),
				)
			: "";
	const calls: Turn["calls"] = [];
	const results = new Map<string, { text: string; error: boolean }>();
	for (const m of messages.slice(start + 1))
		for (const b of blocks(m))
			if (b.type === "tool_result") {
				const r = b as {
					tool_use_id: string;
					content: unknown;
					is_error?: boolean;
				};
				results.set(r.tool_use_id, {
					text: textOf(r.content),
					error: Boolean(r.is_error),
				});
			}
	for (const m of messages.slice(start + 1))
		if (m.role === "assistant")
			for (const b of blocks(m))
				if (b.type === "tool_use") {
					const u = b as {
						id: string;
						name: string;
						input: Record<string, unknown>;
					};
					const r = results.get(u.id);
					calls.push({
						name: u.name,
						input: u.input,
						result: r?.text ?? "",
						error: r?.error ?? false,
					});
				}
	return { q, calls };
}

type Step = { tool: string; input: Record<string, unknown> } | { text: string };

const first = (s: string, re: RegExp) => re.exec(s)?.[1];

/** The week the written plans start from: the ordinary one of four days, then a full body day. */
const [SPLIT, FULL] = startingPlans({
	daysPerWeek: 4,
	equipment: "gym",
	excluded: [],
	minutes: null,
});
const DAYS = [...SPLIT.days, FULL.days[0]];
const NAMES = [...new Set(DAYS.flatMap((d) => d.exercises).map((e) => e.name))];

// ---- the plan conversation ----

const QUESTIONS = {
	title: "A few questions first",
	questions: [
		{
			label: "What is the main goal of this plan?",
			options: [
				{ label: "Build muscle" },
				{ label: "Lose fat, keep muscle" },
				{ label: "Maintain" },
			],
		},
		{
			label: "Which muscles do you want to prioritise?",
			multi: true,
			max: 3,
			options: [
				"Shoulders",
				"Back",
				"Chest",
				"Biceps",
				"Triceps",
				"Quads",
				"Hamstrings",
				"Glutes",
			].map((label) => ({ label })),
		},
		{
			label: "Which days can you train?",
			multi: true,
			options: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
				(label) => ({ label }),
			),
		},
		{
			label: "How long can a session last?",
			options: [
				{ label: "45–60 min" },
				{ label: "60–75 min" },
				{ label: "75+ min" },
			],
		},
	],
};

const GROUPS = [
	{
		label: "Side delts",
		pick: 2,
		options: [
			{
				name: "Dumbbell Lateral Raise",
				note: "Two light dumbbells, done anywhere in the room.",
			},
			{
				name: "Cable Lateral Raise",
				note: "The same pull all along the way, easy to load in small steps.",
			},
			{
				name: "Machine Lateral Raise",
				note: "Nothing to balance: only the shoulder works.",
			},
		],
	},
	{
		label: "Back width (vertical pull)",
		pick: 1,
		options: [
			{
				name: "Lat Pulldown",
				note: "Any load, so any range of reps.",
			},
			{
				name: "Assisted Pull-Up",
				note: "The way to a first pull-up, with less help each month.",
			},
		],
	},
	{
		label: "Back thickness (row)",
		pick: 1,
		options: [
			{
				name: "Seated Cable Row",
				note: "Smooth from end to end, kind to the lower back.",
			},
			{
				name: "One-Arm Dumbbell Row",
				note: "One side at a time, a hand on the bench.",
			},
		],
	},
	{
		label: "Main chest press",
		pick: 1,
		options: [
			{
				name: "Barbell Bench Press",
				note: "The most weight, in steps you can count.",
			},
			{
				name: "Machine Chest Press",
				note: "Stable, and safe without anyone to spot you.",
			},
		],
	},
];

const WEEKDAY: Record<string, number> = {
	sun: 0,
	mon: 1,
	tue: 2,
	wed: 3,
	thu: 4,
	fri: 5,
	sat: 6,
};

/** The answers line for a question label ("- Which days can you train? Sat, Sun"). */
const answer = (text: string, label: string) => {
	const line = text.split("\n").find((l) => l.includes(label));
	return line ? line.slice(line.indexOf(label) + label.length).trim() : "";
};

/** Text of the person's earlier answers in this conversation (the history the SDK resends). */
function earlier(messages: Msg[], prefix: string) {
	// in a resumed session the answers are their own message; in a fresh one they sit in the
	// "Earlier in this conversation" preamble: look at the raw text, newest first
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (m.role !== "user") continue;
		const raw = blocks(m)
			.filter((b) => b.type === "text")
			.map((b) => String((b as { text: string }).text))
			.join("\n");
		const at = raw.lastIndexOf(prefix);
		if (at < 0) continue;
		const rest = raw.slice(at);
		const lines = rest.split("\n");
		const out = [lines[0]];
		for (const l of lines.slice(1)) {
			if (!l.startsWith("- ")) break;
			out.push(l);
		}
		return out.join("\n");
	}
	return "";
}

const exSpec = (e: PlanExercise) => ({
	name: e.name,
	muscles: e.muscles,
	sets: e.sets,
	rep_min: e.repMin,
	rep_max: e.repMax,
	...(e.unit === "secs" ? { unit: "secs" } : {}),
	effort: e.effort,
	rest_min: e.rest[0],
	rest_max: e.rest[1],
	progression: e.progression,
	step: e.step || 2.5,
	cue: e.cue,
	alternative: e.alt.name,
});

/** An exercise by its name: from the written week, or the same slot with another way of doing it. */
const specOf = (name: string) => {
	const all = DAYS.flatMap((d) => d.exercises);
	const same = all.find((e) => e.name.toLowerCase() === name.toLowerCase());
	if (same) return exSpec(same);
	const slot = GROUPS.find((g) => g.options.some((o) => o.name === name));
	const beside = all.find((e) => slot?.options.some((o) => o.name === e.name));
	return {
		...exSpec(beside ?? all[0]),
		name,
		alternative: beside?.name ?? all[0].name,
	};
};

/** The first plan: the written week, each slot filled with the person's pick, unpicked options left out. */
function firstPlan(answers: string, picks: string) {
	const chosenDays = answer(answers, "Which days can you train?")
		.split(",")
		.map((d) => WEEKDAY[d.trim().slice(0, 3).toLowerCase()])
		.filter((d): d is number => d != null);
	const goal = /lose fat/i.test(answers)
		? "cut"
		: /maintain/i.test(answers)
			? "maintain"
			: "build";
	const prioText = answer(
		answers,
		"Which muscles do you want to prioritise?",
	).toLowerCase();
	const priority = [
		"shoulders",
		"back",
		"chest",
		"biceps",
		"triceps",
		"quads",
		"hamstrings",
		"glutes",
	].filter((m) => prioText.includes(m));
	const picked = new Set<string>();
	const offered = new Set<string>();
	for (const g of GROUPS) {
		for (const o of g.options) offered.add(o.name);
		for (const n of answer(picks, `${g.label}:`).split(","))
			if (n.trim()) picked.add(n.trim());
	}
	const n = Math.max(3, Math.min(5, chosenDays.length || 4));
	// each slot's picks, in order: an unpicked default exercise is replaced in place by a pick of its slot
	const queue = new Map(
		GROUPS.map((g) => [
			g.label,
			g.options.map((o) => o.name).filter((x) => picked.has(x)),
		]),
	);
	const groupOf = (name: string) =>
		GROUPS.find((g) => g.options.some((o) => o.name === name))?.label;
	const placed = new Set<string>();
	const days = DAYS.slice(0, n).map((d, i) => ({
		name: d.name,
		weekday: chosenDays[i] ?? d.weekday,
		focus: d.focus,
		exercises: (() => {
			// a slot trained twice a week keeps both sessions: the pick fills each, once per day
			const inDay = new Set<string>();
			return d.exercises.flatMap((e) => {
				if (!offered.has(e.name) || picked.has(e.name)) {
					placed.add(e.name);
					inDay.add(e.name);
					return [exSpec(e)];
				}
				const q = queue.get(groupOf(e.name) ?? "") ?? [];
				const pick =
					q.find(
						(x) =>
							!placed.has(x) &&
							!inDay.has(x) &&
							!d.exercises.some((y) => y.name === x),
					) ??
					q.find(
						(x) => !inDay.has(x) && !d.exercises.some((y) => y.name === x),
					);
				if (!pick) return [];
				placed.add(pick);
				inDay.add(pick);
				return [{ ...specOf(pick), sets: e.sets }];
			});
		})(),
	}));
	// picks with no slot yet go to the upper days
	let k = 0;
	for (const name of picked) {
		if (placed.has(name)) continue;
		const upper = days.filter((d) => /upper|arms/i.test(d.name));
		const target = upper[k++ % Math.max(1, upper.length)] ?? days[0];
		target.exercises.push(specOf(name));
		placed.add(name);
	}
	return {
		name: `${priority.length ? priority.map((m) => m[0].toUpperCase() + m.slice(1)).join(" + ") : "Balanced"} priority, ${n} days`,
		summary: `An upper and lower week over ${n} days, with the chosen muscles trained most often.`,
		days,
		rules: (SPLIT.rules ?? []).slice(0, 3).map((r) => ({
			title: r.title,
			body: r.body,
		})),
		goal,
		priority: priority.slice(0, 4),
	};
}

/** Operations for "Change the plan: …" / "For X on Day: …", read from the plan text get_plan returned. */
function changeOps(q: string, planText: string) {
	const onScreen = planText.includes("LAST VERSION PROPOSED")
		? planText.slice(planText.indexOf("LAST VERSION PROPOSED"))
		: planText;
	const days = [...onScreen.matchAll(/^(\w+day) · (.+?) \(/gm)].map(
		(m) => m[2],
	);
	const exercises = [...onScreen.matchAll(/^ {2}- (.+?): (\d) sets/gm)].map(
		(m) => m[1],
	);
	const forX = /^For (.+?) on (.+?):\s*(.*)$/is.exec(q);
	const body = forX ? forX[3] : q.replace(/^Change (my|the) plan:\s*/i, "");
	const findEx = (s: string) =>
		exercises.find((e) => s.toLowerCase().includes(e.toLowerCase()));
	const exercise = forX?.[1] ?? findEx(body);
	const dayIn = (s: string) =>
		days.find((d) => s.toLowerCase().includes(d.toLowerCase()));
	const day =
		forX?.[2] ??
		dayIn(body) ??
		(exercise ? dayFor(onScreen, exercise) : undefined);
	const ops: Record<string, unknown>[] = [];
	const sets = first(body, /(\d)\s*sets?/i);
	const swap =
		/(?:swap|replace)\s+(?:it|.+?)?\s*(?:for|with)\s+(?:an?\s+|the\s+)?([A-Z][\w°\- ()]+?)(?:[.,]|$)/i.exec(
			body,
		);
	const rest = first(body, /rest\s*(?:to\s*)?(\d+)\s*(?:s|sec)/i);
	const move = /move\s+(.+?)\s+to\s+(\w+day)/i.exec(body);
	if (move) {
		const w = WEEKDAY[move[2].slice(0, 3).toLowerCase()];
		if (w != null)
			ops.push({ op: "move_day", day: move[1].trim(), weekday: w });
	}
	if (exercise && day && swap) {
		const name = swap[1].trim();
		ops.push({ op: "replace", day, exercise, with: specOf(name) });
	} else if (exercise && day && sets)
		ops.push({ op: "update", day, exercise, set: { sets: Number(sets) } });
	else if (exercise && day && rest)
		ops.push({
			op: "update",
			day,
			exercise,
			set: { rest_min: Number(rest), rest_max: Number(rest) },
		});
	else if (exercise && day && /remove|drop/i.test(body))
		ops.push({ op: "remove", day, exercise });
	return ops;
}
function dayFor(planText: string, exercise: string) {
	let day: string | undefined;
	for (const line of planText.split("\n")) {
		const d = /^\w+day · (.+?) \(/.exec(line);
		if (d) day = d[1];
		if (day && line.startsWith(`  - ${exercise}:`)) return day;
	}
	return undefined;
}

// ---- the brain: the next step of the turn ----

function next(turn: Turn, messages: Msg[], holds: boolean): Step {
	const q = turn.q;
	const did = (name: string) =>
		turn.calls.filter((c) => c.name === name && !c.error);
	const last = turn.calls.at(-1);
	if (last?.error && turn.calls.filter((c) => c.error).length > 1)
		return {
			text: "Something in the plan did not pass the app's checks twice. Tell me what you want to change and I will try again.",
		};

	// building a plan
	if (/new (training )?plan|build .*plan/i.test(q)) {
		if (!did("get_plan").length) return { tool: "get_plan", input: {} };
		if (!did("ask_questions").length)
			return { tool: "ask_questions", input: QUESTIONS };
		return {
			text: "Answer these and I'll show you exercises for each slot.",
		};
	}
	if (q.startsWith("My answers:")) {
		if (!did("offer_exercises").length)
			return {
				tool: "offer_exercises",
				input: { title: "Pick your key exercises", groups: GROUPS },
			};
		return {
			text: "Pick the exercises you prefer for each slot, and I'll build the full week from them.",
		};
	}
	if (q.startsWith("My picks:")) {
		if (!did("propose_plan").length) {
			if (last?.name === "propose_plan" && last.error)
				return {
					text: `The plan did not pass the app's checks: ${last.result.slice(0, 300)}`,
				};
			return {
				tool: "propose_plan",
				input: firstPlan(earlier(messages, "My answers:"), q),
			};
		}
		const p = did("propose_plan")[0].result;
		const loss = first(p, /PRIORITY MUSCLE LOSES SETS: ([^.]+)\./);
		return {
			text: `${loss ? `Heads up: ${loss}. ` : ""}Here is the full week built from your picks. Review it, then use it or ask for changes.`,
		};
	}
	if (
		/^(change (my|the) plan:|for .+ on .+:)/i.test(q) ||
		/\b(swap|replace|move .+ to \w+day)\b/i.test(q)
	) {
		if (!did("get_plan").length) return { tool: "get_plan", input: {} };
		if (!turn.calls.some((c) => c.name === "revise_plan")) {
			const ops = changeOps(q, did("get_plan")[0].result);
			if (!ops.length)
				return {
					text: "Tell me the exercise and the day, for example: “On Upper A, make Dumbbell Lateral Raise 4 sets.”",
				};
			return { tool: "revise_plan", input: { operations: ops } };
		}
		const r = turn.calls.filter((c) => c.name === "revise_plan").at(-1);
		if (r?.error)
			return {
				text: `That change did not go through: ${r.result.replace(/^The plan was NOT shown\. Fix these and call the tool again:\s*/, "").slice(0, 280)}`,
			};
		const applied =
			first(r?.result ?? "", /Applied: ([^\n]+)/) ?? "your change";
		return {
			text: `Done: ${applied.replace(/\.$/, "")}. Everything else stays as it was.`,
		};
	}

	// the log
	if (/last session|previous session|what did i do|last workout/i.test(q)) {
		if (!did("show_sessions").length)
			return { tool: "show_sessions", input: { last: 1 } };
		const r = did("show_sessions")[0].result;
		const line = r.split("\n")[1] ?? "";
		const date = /^(\d{4}-\d{2}-\d{2}) (.+?)(,|$)/.exec(line);
		const head = date
			? `${new Date(`${date[1]}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${date[2]}`
			: line;
		const skipped = first(r, /Skipped from the plan that day: ([^\n]+)/);
		const above = [
			...r.matchAll(/ {2}(.+?): plan [^;]+; ABOVE the range: ([^;\n]+)/g),
		].map((m) => `${m[1]} (${m[2]})`);
		return {
			text: [
				`Your last session: ${head.trim()}.`,
				above.length
					? `- Above the planned range: ${above.join(", ")}. Time to add weight there.`
					: "- Every set was within the planned range.",
				skipped
					? `- Skipped from the plan: ${skipped}.`
					: "- Nothing skipped from the plan.",
			].join("\n"),
		};
	}
	if (/on track|enough sets|volume|how many sets|sets this week/i.test(q)) {
		if (!did("show_weekly_volume").length)
			return { tool: "show_weekly_volume", input: { weeks: 2 } };
		const r = did("show_weekly_volume")[0].result;
		const thisWeek =
			r.split("\n").find((l) => l.includes("(this week, not over)")) ?? "";
		const shoulders = first(thisWeek, /Shoulders (\d+\/\d+)/);
		const never = first(
			r,
			/Planned lifts with no logged set since [\d-]+: ([^\n]+?)\. Mention/,
		);
		const ahead = first(
			r,
			/Plan days still ahead this week \(quote these, never reconstruct a day\): ([^\n]+)\./,
		);
		return {
			text: [
				`Shoulders this week: ${shoulders ?? "no data"} hard sets (done/planned).`,
				never
					? `- Never logged lately: ${never}. That explains most of the gap.`
					: "",
				ahead && ahead !== "none" ? `- Still ahead this week: ${ahead}.` : "",
			]
				.filter(Boolean)
				.join("\n"),
		};
	}
	if (/weight|scale|cut|bulk/i.test(q) && !/lift|bench|squat/i.test(q)) {
		if (!did("show_body_weight").length)
			return { tool: "show_body_weight", input: {} };
		const r = did("show_body_weight")[0].result;
		return {
			text:
				first(r, /(Weekly rate: [^\n]+)/) ??
				"Not enough weigh-ins yet for a weekly rate.",
		};
	}
	if (/summary|review my|overview of my|how am i doing/i.test(q)) {
		if (!did("show_summary").length) return { tool: "show_summary", input: {} };
		return { text: "Here are the headline numbers for the last four weeks." };
	}
	if (/progress|chart|stuck|stall|1rm|how is my|how's my/i.test(q)) {
		const named = NAMES.filter(
			(n) =>
				q.toLowerCase().includes(n.toLowerCase().replace("-", " ")) ||
				q.toLowerCase().includes(n.toLowerCase()),
		).slice(0, 3);
		const list = named.length
			? named
			: /bench/i.test(q)
				? ["Bench Press"]
				: ["Bench Press", "Squat", "Lat Pulldown"];
		if (!did("show_lift_progress").length)
			return {
				tool: "show_lift_progress",
				input: { exercises: list },
			};
		if (holds && !did("knowledge_search").length)
			return {
				tool: "knowledge_search",
				input: { words: "add weight reps", limit: 3 },
			};
		const r = did("show_lift_progress")[0].result;
		const stalled = [...r.matchAll(/^(.+?): \d+ sessions[^\n]*STALLED/gm)].map(
			(m) => m[1],
		);
		const heard = hitsIn(did("knowledge_search")[0]?.result ?? "")[0];
		return {
			text: `${stalled.length ? `${stalled.join(", ")} ${stalled.length === 1 ? "has" : "have"} stalled: the last sessions did not beat the best before them.` : "The chart shows where each lift stands."}${heard ? `\n\n- ${heard.voice}: ${heard.says} ${heard.token}` : ""}`,
		};
	}

	// a question about what the coach said
	if (!holds)
		return {
			text: "The app holds nothing from a coach yet, so I can only speak of your plan and your log.",
		};
	if (!did("knowledge_search").length) {
		const words = q
			.toLowerCase()
			.match(/\p{L}{4,}/gu)
			?.filter(
				(w) =>
					![
						"about",
						"which",
						"would",
						"should",
						"there",
						"their",
						"where",
						"what",
						"does",
						"many",
						"with",
					].includes(w),
			)
			.slice(0, 4) ?? ["training"];
		return {
			tool: "knowledge_search",
			input: { words: words.join(" "), limit: 4 },
		};
	}
	const hits = hitsIn(did("knowledge_search")[0].result).slice(0, 2);
	if (!hits.length) return { text: "Nothing the app holds speaks of it." };
	if (!did("knowledge_quote").length)
		return { tool: "knowledge_quote", input: { statement: hits[0].id } };
	return {
		text: hits
			.map((h) => `- ${h.voice} (${h.date.slice(0, 4)}): ${h.says} ${h.token}`)
			.join("\n"),
	};
}

/** The statements of a tool's answer that hold today. */
const hitsIn = (result: string) =>
	[
		...result.matchAll(
			/^- \[HOLDS TODAY \| ([^|]+) \| [^\]]+\] ([^:]+): (.+)\n {2}source: .+? (\[\[[^\]]+\]\]) \(id ([^)]+)\)/gm,
		),
	].map((m) => ({
		date: m[1],
		voice: m[2],
		says: m[3],
		token: m[4],
		id: m[5],
	}));

// ---- the wire format ----

let n = 0;
const id = (p: string) =>
	`${p}_fake${Date.now().toString(36)}${(n++).toString(36)}`;

function sse(model: string, step: Step) {
	const out: string[] = [];
	const ev = (type: string, data: unknown) =>
		out.push(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
	ev("message_start", {
		type: "message_start",
		message: {
			id: id("msg"),
			type: "message",
			role: "assistant",
			model,
			content: [],
			stop_reason: null,
			stop_sequence: null,
			usage: {
				input_tokens: 1200,
				output_tokens: 1,
				cache_creation_input_tokens: 0,
				cache_read_input_tokens: 0,
			},
		},
	});
	if ("tool" in step) {
		ev("content_block_start", {
			type: "content_block_start",
			index: 0,
			content_block: {
				type: "tool_use",
				id: id("toolu"),
				name: step.tool,
				input: {},
			},
		});
		ev("content_block_delta", {
			type: "content_block_delta",
			index: 0,
			delta: {
				type: "input_json_delta",
				partial_json: JSON.stringify(step.input),
			},
		});
		ev("content_block_stop", { type: "content_block_stop", index: 0 });
		ev("message_delta", {
			type: "message_delta",
			delta: { stop_reason: "tool_use", stop_sequence: null },
			usage: { output_tokens: 80 },
		});
	} else {
		ev("content_block_start", {
			type: "content_block_start",
			index: 0,
			content_block: { type: "text", text: "" },
		});
		// a few chunks, like a real stream
		for (const part of step.text.match(/[\s\S]{1,40}/g) ?? [""])
			ev("content_block_delta", {
				type: "content_block_delta",
				index: 0,
				delta: { type: "text_delta", text: part },
			});
		ev("content_block_stop", { type: "content_block_stop", index: 0 });
		ev("message_delta", {
			type: "message_delta",
			delta: { stop_reason: "end_turn", stop_sequence: null },
			usage: { output_tokens: 120 },
		});
	}
	ev("message_stop", { type: "message_stop" });
	return out.join("");
}

/** What the client of the API calls instead of the network: a written reply, in the format of the API. */
export async function fakeFetch(
	_url: unknown,
	init?: { body?: unknown },
): Promise<Response> {
	const body = JSON.parse(
		typeof init?.body === "string" ? init.body : "{}",
	) as Req;
	const model = body.model ?? "claude-sonnet-5-6";
	const system =
		textOf(body.system) + (typeof body.system === "string" ? body.system : "");
	// the small side calls: a conversation title, a reasoning rewrite
	let step: Step;
	if (/Write a title of 2 to 5 words/.test(system)) {
		const q = question(textOf(body.messages?.[0]?.content));
		step = {
			text: /new (training )?plan|build .*plan/i.test(q)
				? "New training plan"
				: q
						.split(/\s+/)
						.slice(0, 7)
						.join(" ")
						.replace(/[^\w\s’']/g, "")
						.replace(/\bi\b/g, "I")
						.replace(/^./, (c) => c.toUpperCase()) || "Training question",
		};
	} else if (/rewrite the private reasoning/.test(system))
		step = { text: "NONE" };
	else if (!body.tools?.length) step = { text: "OK" };
	else {
		const messages = body.messages ?? [];
		step = next(
			readTurn(messages),
			messages,
			body.tools.some((t) => t.name === "knowledge_search"),
		);
	}
	if (!body.stream) {
		const content =
			"tool" in step
				? [
						{
							type: "tool_use",
							id: id("toolu"),
							name: step.tool,
							input: step.input,
						},
					]
				: [{ type: "text", text: step.text }];
		return Response.json({
			id: id("msg"),
			type: "message",
			role: "assistant",
			model,
			content,
			stop_reason: "tool" in step ? "tool_use" : "end_turn",
			stop_sequence: null,
			usage: {
				input_tokens: 200,
				output_tokens: 20,
				cache_creation_input_tokens: 0,
				cache_read_input_tokens: 0,
			},
		});
	}
	// FAKE_LLM_DELAY_MS: a pause between events, so a test can cut the stream mid answer
	const delay = appEnv.get("FAKE_LLM_DELAY_MS");
	const text = sse(model, step);
	const stream =
		delay > 0
			? new ReadableStream<Uint8Array>({
					async start(c) {
						const enc = new TextEncoder();
						for (const ev of text.split(/(?<=\n\n)/)) {
							c.enqueue(enc.encode(ev));
							await new Promise((r) => setTimeout(r, delay));
						}
						c.close();
					},
				})
			: text;
	return new Response(stream, {
		headers: {
			"content-type": "text/event-stream",
			"cache-control": "no-cache",
			"request-id": id("req"),
		},
	});
}
