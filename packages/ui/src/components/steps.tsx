// Named steps that people or things go through, from the first to the last: how many reached each one,
// and which part of the step before that is. A list first: every step says its name, its count and its
// rate in words, the bar only makes the drop visible.
//
//   <Steps
//     label="From the first message to a visit"
//     steps={[
//       { id: "written", label: "Written to", count: 24 },
//       { id: "answered", label: "Answered", count: 9 },
//       { id: "visited", label: "Visited", count: 4, detail: "2 more are planned" },
//     ]}
//   />
//
// A count is how many reached the step, whatever came next: a visit that ended in a refusal is still a
// visit. Give `of` to a step whose rate is not of the step just before it.

import { cn } from "../lib/utils";

export type Step = {
	id: string;
	label: string;
	/** how many reached it, whatever came after */
	count: number;
	/** the id of the step its rate is a part of; left out, the one before */
	of?: string;
	/** a short line under the label */
	detail?: React.ReactNode;
};

/** The part of its reference that a step kept, 0 to 1; null when there is nothing to compare with. */
export function stepRate(
	steps: readonly Step[],
	index: number,
): { of: Step; rate: number } | null {
	const step = steps[index];
	const of =
		step?.of === undefined
			? steps[index - 1]
			: steps.find((s) => s.id === step.of);
	if (!step || !of || of === step || of.count <= 0) return null;
	return { of, rate: step.count / of.count };
}

function Steps({
	steps,
	label,
	locale,
	className,
}: {
	steps: readonly Step[];
	/** the accessible name of the list */
	label: string;
	/** how numbers are written, the person's own */
	locale?: string;
	className?: string;
}) {
	const count = new Intl.NumberFormat(locale);
	const percent = new Intl.NumberFormat(locale, {
		style: "percent",
		maximumFractionDigits: 0,
	});
	const largest = Math.max(1, ...steps.map((s) => s.count));
	return (
		<ol
			aria-label={label}
			data-slot="steps"
			className={cn("flex flex-col gap-4", className)}
		>
			{steps.map((s, i) => {
				const kept = stepRate(steps, i);
				return (
					<li key={s.id} className="flex min-w-0 flex-col gap-1.5">
						<div className="flex items-baseline justify-between gap-3">
							<span className="min-w-0 text-body">{s.label}</span>
							<span className="shrink-0 text-meta text-muted-foreground tabular-nums">
								{kept ? (
									<>
										{percent.format(kept.rate)} of{" "}
										{kept.of.label.toLowerCase()}{" "}
									</>
								) : null}
								<span className="ml-1.5 font-semibold text-body text-foreground">
									{count.format(s.count)}
								</span>
							</span>
						</div>
						<div
							aria-hidden="true"
							className="h-2 overflow-hidden rounded-full bg-foreground/8"
						>
							<div
								className="h-full rounded-full bg-data"
								style={{
									width: `${(Math.max(0, s.count) / largest) * 100}%`,
									// one of a hundred is still seen
									minWidth: s.count > 0 ? "0.5rem" : 0,
								}}
							/>
						</div>
						{s.detail ? (
							<p className="text-pretty text-meta text-muted-foreground">
								{s.detail}
							</p>
						) : null}
					</li>
				);
			})}
		</ol>
	);
}

export { Steps };
