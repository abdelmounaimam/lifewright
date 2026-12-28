// Before there is a plan: two plain ones to start from, made for the days, the equipment and the time the
// person answered, and the way to a plan of their own with their assistant.

import { cachedRead } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { useEffect, useState } from "react";

import { applyPlan, undoPlan } from "#/gym/store";
import {
	asPlan,
	startAnswers,
	startingPlans,
	type StartingPlan,
} from "#/gym/templates";
import { getStart } from "#/server/coach.functions";

import { CARD, Group, LIST } from "./group";

const UNKNOWN = {
	plans: startingPlans(startAnswers({})),
	unknown: [] as string[],
};

/** What they answered at setup; a first visit without a connection gets the plans made for a gym. */
function useStart() {
	const [start, setStart] = useState<typeof UNKNOWN | null>(null);
	useEffect(() => {
		let live = true;
		void cachedRead("start", () => getStart())
			.catch(() => UNKNOWN)
			.then((s) => live && setStart(s));
		return () => {
			live = false;
		};
	}, []);
	return start;
}

/** The plan is written in the logbook and used from now on; the toast takes it back. */
export function startWith(start: StartingPlan) {
	const before = applyPlan(asPlan(start, Date.now()));
	toast(`Now using “${start.name}”`, {
		id: "plan-switch",
		duration: 10000,
		action: {
			label: "Undo",
			onClick: () => undoPlan(start.id, before) || planStays(),
		},
	});
}

/** The Undo of a plan came after another one was chosen, here or by the assistant. */
export const planStays = () =>
	toast("Another plan was chosen since: it stays in use.", {
		id: "plan-undo",
		duration: 5000,
	});

/** The starting plans as rows, without the ones already shown elsewhere on the screen. */
export function StartingPlans({
	label,
	hide = [],
}: {
	label: string;
	hide?: (string | undefined)[];
}) {
	const start = useStart();
	if (!start)
		return <div className="h-40 animate-pulse rounded-3xl bg-muted" />;
	const plans = start.plans.filter((p) => !hide.includes(p.id));
	if (!plans.length) return null;
	const leftOut = [...new Set(plans.flatMap((p) => p.leftOut))];
	return (
		<Group label={label}>
			<ul className={LIST}>
				{plans.map((p) => (
					<li
						key={p.id}
						className="flex min-h-14 items-center gap-3 py-3 pr-3 pl-5"
					>
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="font-medium text-sm">
								{p.name}
								{p.suggested ? (
									<span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 font-medium text-primary-strong text-xs">
										Fits your days
									</span>
								) : null}
							</span>
							<span className="text-muted-foreground text-xs">{p.summary}</span>
						</span>
						<Button
							variant={p.suggested ? "default" : "outline"}
							size="sm"
							className="pointer-coarse:h-11"
							aria-label={`Use ${p.name}`}
							onClick={() => startWith(p)}
						>
							Use
						</Button>
					</li>
				))}
			</ul>
			<p className="px-4 text-muted-foreground text-xs leading-relaxed">
				Common exercises in common amounts. Nobody signs them.
				{leftOut.length
					? ` Left out, as you said no to them: ${leftOut.join(", ")}.`
					: ""}
				{start.unknown.length
					? ` You also said no to ${start.unknown.join(", ")}, which names no exercise here: look through them before you start.`
					: ""}
			</p>
		</Group>
	);
}

/** Today and Plan before the first plan. */
export function NoPlan({ children }: { children?: React.ReactNode }) {
	return (
		<div className="flex flex-col gap-6">
			<div className={cn(CARD, "flex flex-col gap-1 p-5")}>
				<h2 className="font-semibold text-xl tracking-tight">No plan yet</h2>
				<p className="text-muted-foreground text-sm">
					Start from one of these, or make your own with your assistant: your
					days, your equipment, what you want out of it.
				</p>
			</div>
			<StartingPlans label="Start from" />
			{children}
		</div>
	);
}
