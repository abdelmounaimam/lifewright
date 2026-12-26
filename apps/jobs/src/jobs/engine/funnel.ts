// What became of every application, as a tree: each level shares out the one before it by one question, so
// its parts always add up to their parent. It is computed here, laid out here and checked here: a drawing
// that a library lays out by itself moves its labels over each other as soon as one branch is thin.
//
// An interview that ended in a refusal counts as an interview: the tree asks how far an application went
// before it asks how it ended. Silence longer than what the person chose is an answer.

import type { Standing } from "../contract";

export type Tone = "good" | "open" | "ended" | "through";
export type Branch = {
	id: string;
	label: string;
	count: number;
	/** good: an offer. open: it may still move. ended: nothing more will come. through: it splits further */
	tone: Tone;
	children: Branch[];
};

type Rule<T> = {
	id: string;
	label: string;
	tone: Tone;
	when: (x: T) => boolean;
	then?: Rule<T>[];
};

const rules = (silenceDays: number): Rule<Standing>[] => [
	{
		id: "sent",
		label: "Sent",
		tone: "through",
		when: (s) => s.sent,
		then: [
			{
				id: "interview",
				label: "Got an interview",
				tone: "through",
				when: (s) => s.interviewed || s.offered,
				then: [
					{
						id: "offer",
						label: "Written offer",
						tone: "good",
						when: (s) => s.offered,
					},
					{
						id: "interview-open",
						label: "Still talking",
						tone: "open",
						when: (s) => s.state === "talking",
					},
					{
						id: "interview-refused",
						label: "Refused after interview",
						tone: "ended",
						when: (s) => s.state === "refused",
					},
					{
						id: "interview-silent",
						label: "Silent after interview",
						tone: "ended",
						when: (s) => s.state === "silent",
					},
					{
						id: "interview-over",
						label: "Withdrawn or closed after",
						tone: "ended",
						when: () => true,
					},
				],
			},
			{
				id: "talking",
				label: "They answered, no interview yet",
				tone: "open",
				when: (s) => s.state === "talking",
			},
			{
				id: "quiet",
				label: "No answer",
				tone: "open",
				when: (s) => s.state === "waiting" || s.state === "silent",
				then: [
					{
						id: "waiting",
						label: "Answer still possible",
						tone: "open",
						when: (s) => s.state === "waiting",
					},
					{
						id: "silent",
						label: `Silent for more than ${silenceDays} days`,
						tone: "ended",
						when: () => true,
					},
				],
			},
			{
				id: "refused",
				label: "Refused without an interview",
				tone: "ended",
				when: (s) => s.state === "refused",
			},
			{
				id: "over",
				label: "Withdrawn, or job closed",
				tone: "ended",
				when: () => true,
			},
		],
	},
	{
		id: "to-send",
		label: "Not sent yet",
		tone: "open",
		when: (s) => s.open,
	},
	{
		id: "never",
		label: "Dropped before sending",
		tone: "ended",
		when: () => true,
	},
];

/** Every thing goes to the first rule that takes it, and only there. A branch without anything is left
 * out: a line of zeros says nothing. */
function share<T>(things: readonly T[], by: readonly Rule<T>[]): Branch[] {
	const groups = new Map<Rule<T>, T[]>(by.map((r) => [r, []]));
	for (const x of things) {
		const rule = by.find((r) => r.when(x));
		if (rule) groups.get(rule)?.push(x);
	}
	return [...groups]
		.filter(([, xs]) => xs.length)
		.map(([{ id, label, tone, then }, xs]) => ({
			id,
			label,
			tone,
			count: xs.length,
			children: then ? share(xs, then) : [],
		}));
}

export const funnelOf = (
	standings: readonly Standing[],
	silenceDays: number,
): Branch => ({
	id: "all",
	label: "Applications",
	tone: "through",
	count: standings.length,
	children: share(standings, rules(silenceDays)),
});

/** The branches from the root down, each with how deep it is and what it is a part of. */
export function flat(
	root: Branch,
): { branch: Branch; depth: number; of: Branch | null }[] {
	const walk = (
		branch: Branch,
		depth: number,
		of: Branch | null,
	): ReturnType<typeof flat> => [
		{ branch, depth, of },
		...branch.children.flatMap((c) => walk(c, depth + 1, branch)),
	];
	return walk(root, 0, null);
}

// ---- the drawing ----

export const FRAME = {
	width: 1000,
	height: 420,
	top: 14,
	bottom: 14,
	left: 2,
	/** room for the labels of the ends, on their right */
	right: 250,
	block: 10,
	/** between two ends */
	gap: 22,
} as const;

export type Block = {
	branch: Branch;
	x: number;
	y: number;
	height: number;
	/** an end has its label on its right, a passage over its ribbons */
	end: boolean;
	label: { x: number; y: number };
};
export type Ribbon = {
	id: string;
	branch: Branch;
	/** the path of the shape */
	d: string;
	from: { y: number; height: number };
	to: { y: number; height: number };
};

/**
 * Ends stand in the last column, one under the other in the order of the tree, a fixed gap between them. A
 * passage starts level with its first end. The height of everything is its count times one scale.
 */
export function layout(root: Branch): {
	blocks: Block[];
	ribbons: Ribbon[];
	scale: number;
} {
	const all = flat(root);
	const ends = all.filter(({ branch }) => !branch.children.length);
	const depth = Math.max(1, ...all.map((b) => b.depth));
	const room =
		FRAME.height - FRAME.top - FRAME.bottom - FRAME.gap * (ends.length - 1);
	const scale = root.count ? room / root.count : 0;
	const step =
		(FRAME.width - FRAME.left - FRAME.right - FRAME.block) / Math.max(1, depth);
	const blocks = new Map<Branch, Block>();
	let y: number = FRAME.top;
	const place = (branch: Branch, at: number): number => {
		const end = !branch.children.length;
		const height = branch.count * scale;
		const top = end
			? y
			: Math.min(...branch.children.map((c) => place(c, at + 1)));
		if (end) y += height + FRAME.gap;
		const x = FRAME.left + step * (end ? depth : at);
		blocks.set(branch, {
			branch,
			x,
			y: top,
			height,
			end,
			label: end
				? { x: x + FRAME.block + 10, y: top + height / 2 }
				: { x: x + FRAME.block + 8, y: top + height / 2 },
		});
		return top;
	};
	place(root, 0);

	const ribbons: Ribbon[] = [];
	for (const { branch } of all) {
		const from = blocks.get(branch);
		if (!from) continue;
		let at = from.y;
		for (const child of branch.children) {
			const to = blocks.get(child);
			if (!to) continue;
			const x1 = from.x + FRAME.block;
			const x2 = to.x;
			const mid = (x1 + x2) / 2;
			const h = to.height;
			ribbons.push({
				id: `${branch.id}>${child.id}`,
				branch: child,
				d: `M${x1} ${at}C${mid} ${at} ${mid} ${to.y} ${x2} ${to.y}L${x2} ${to.y + h}C${mid} ${to.y + h} ${mid} ${at + h} ${x1} ${at + h}Z`,
				from: { y: at, height: h },
				to: { y: to.y, height: h },
			});
			at += h;
		}
	}
	return {
		blocks: all.flatMap(({ branch }) => blocks.get(branch) ?? []),
		ribbons,
		scale,
	};
}

/** What is wrong with a drawing, in words: nothing, for every tree that is not absurd. */
export function drawingProblems(root: Branch): string[] {
	const { blocks, ribbons } = layout(root);
	const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
	const out: string[] = [];
	for (const { branch } of flat(root))
		if (
			branch.children.length &&
			branch.children.reduce((sum, c) => sum + c.count, 0) !== branch.count
		)
			out.push(`the parts of "${branch.label}" do not add up`);
	const ends = blocks.filter((b) => b.end).sort((a, b) => a.y - b.y);
	for (const [i, b] of ends.entries()) {
		const next = ends[i + 1];
		if (next && next.label.y - b.label.y < 18)
			out.push(`the labels of "${b.branch.label}" and the next one touch`);
		if (next && b.y + b.height > next.y + 0.01)
			out.push(`"${b.branch.label}" covers the next one`);
	}
	for (const b of blocks)
		if (
			b.y < FRAME.top - 0.01 ||
			b.y + b.height > FRAME.height - FRAME.bottom + 0.01
		)
			out.push(`"${b.branch.label}" leaves the frame`);
	for (const r of ribbons)
		if (!near(r.from.height, r.to.height))
			out.push(`"${r.branch.label}" changes its size on its way`);
	return out;
}
