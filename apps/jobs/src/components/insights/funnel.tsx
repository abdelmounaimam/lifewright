// What became of every application. From 1280 px a drawing where each stream is as thick as its count;
// below, the same tree as a list, where a drawing this wide would leave no room for its words.

import { Meter } from "@lifewright/ui/meter";
import { cn } from "@lifewright/ui/utils";
import { useMemo } from "react";

import {
	type Branch,
	flat,
	FRAME,
	layout,
	type Tone,
} from "#/jobs/engine/funnel";
import { useFormat } from "#/lib/use-format";

/** The path to an offer takes the accent, what may still move a lighter ink, what ended the quietest. */
const FILL: Record<Tone, string> = {
	good: "fill-positive",
	through: "fill-primary",
	open: "fill-foreground/55",
	ended: "fill-foreground/25",
};
const STREAM: Record<Tone, string> = {
	good: "fill-positive/25",
	through: "fill-primary/18",
	open: "fill-foreground/12",
	ended: "fill-foreground/6",
};

export function Funnel({ tree }: { tree: Branch }) {
	return (
		<>
			<div className="hidden xl:block">
				<Drawing tree={tree} />
			</div>
			<div className="xl:hidden">
				<Tree tree={tree} />
			</div>
		</>
	);
}

function Drawing({ tree }: { tree: Branch }) {
	const { number, percent } = useFormat();
	const { blocks, ribbons } = useMemo(() => layout(tree), [tree]);
	const partOf = useMemo(
		() => new Map(flat(tree).map(({ branch, of }) => [branch, of])),
		[tree],
	);
	const said = useMemo(
		() =>
			flat(tree)
				.map(({ branch }) => `${branch.label}: ${branch.count}`)
				.join(". "),
		[tree],
	);
	/** of what it comes from: the interviews are a part of what was sent */
	const share = (branch: Branch) => {
		const of = partOf.get(branch);
		return of ? percent(branch.count / of.count) : null;
	};
	return (
		<svg
			viewBox={`0 0 ${FRAME.width} ${FRAME.height}`}
			role="img"
			aria-label={`What became of the applications. ${said}.`}
			className="h-auto w-full"
		>
			{ribbons.map((r) => (
				<path key={r.id} d={r.d} className={STREAM[r.branch.tone]} />
			))}
			{blocks.map((b) => (
				<rect
					key={b.branch.id}
					x={b.x}
					y={b.y}
					width={FRAME.block}
					height={Math.max(b.height, 2)}
					rx={Math.min(3, b.height / 2)}
					className={FILL[b.branch.tone]}
				/>
			))}
			{blocks.map((b) => (
				<text
					key={b.branch.id}
					x={b.label.x}
					y={b.label.y}
					dominantBaseline="central"
					fontSize={b.end ? 14 : 15}
					className="fill-foreground"
				>
					<tspan fontWeight={600} className="tabular-nums">
						{number(b.branch.count)}
					</tspan>
					<tspan dx={6} className={b.end ? "fill-muted-foreground" : undefined}>
						{b.branch.label}
					</tspan>
					{b.end ? null : (
						<tspan dx={6} className="fill-muted-foreground">
							{share(b.branch)}
						</tspan>
					)}
				</text>
			))}
		</svg>
	);
}

function Tree({ tree }: { tree: Branch }) {
	const { number, percent } = useFormat();
	const line = (branch: Branch, of: Branch | null) => (
		<li key={branch.id} className="flex flex-col gap-3">
			<div className="flex flex-col gap-1.5">
				<div className="flex items-baseline justify-between gap-3">
					<span
						className={cn(
							"min-w-0 text-body",
							branch.children.length ? "font-medium" : "text-muted-foreground",
						)}
					>
						{branch.label}
					</span>
					<span className="amount shrink-0 text-meta text-muted-foreground">
						{of ? percent(branch.count / of.count) : null}
						<span className="ml-2 font-semibold text-body text-foreground">
							{number(branch.count)}
						</span>
					</span>
				</div>
				<Meter
					label={
						of ? `${branch.label}, of ${of.label.toLowerCase()}` : branch.label
					}
					value={branch.count}
					max={Math.max(1, tree.count)}
					className="h-1.5"
					indicatorClassName={
						branch.tone === "good"
							? "bg-positive"
							: branch.tone === "through"
								? "bg-primary"
								: "bg-foreground/35"
					}
				/>
			</div>
			{branch.children.length ? (
				<ul className="flex flex-col gap-3 border-border border-l pl-3">
					{branch.children.map((c) => line(c, branch))}
				</ul>
			) : null}
		</li>
	);
	return <ul>{line(tree, null)}</ul>;
}
