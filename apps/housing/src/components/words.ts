// The words of the screens for what the contract names, and the state each one shows.

import type { Status } from "@lifewright/ui/status-pill";

import type {
	Channel,
	Fit,
	Means,
	Stage,
	StepKind,
	Verdict,
	VisitRow,
} from "#/housing/contract";
import { notLeft } from "#/housing/engine/asked";

export const STAGES: Record<Stage, { label: string; status: Status }> = {
	prepared: { label: "Ready to send", status: "watch" },
	written: { label: "Written to", status: "neutral" },
	answered: { label: "They answered", status: "watch" },
	replied: { label: "You replied", status: "neutral" },
	file_sent: { label: "File sent", status: "info" },
	visit_offered: { label: "Visit offered", status: "info" },
	visited: { label: "Visited", status: "good" },
	refused: { label: "They said no", status: "neutral" },
	let: { label: "Already let", status: "neutral" },
	dropped: { label: "You stopped", status: "neutral" },
};
/** What the person can write down themselves; a visit is a thing of its own. */
export const STEPS: readonly { value: StepKind; label: string }[] = [
	{ value: "written", label: "I wrote" },
	{ value: "answered", label: "They answered" },
	{ value: "replied", label: "I replied" },
	{ value: "file_sent", label: "I sent my file" },
	{ value: "refused", label: "They said no" },
	{ value: "let", label: "Already let" },
	{ value: "dropped", label: "I stop here" },
];

export const CHANNELS: Record<Channel, string> = {
	site: "Site",
	mail: "Mail",
	phone: "Phone",
	text: "Text",
	"in person": "Met",
};
export const MEANS: Record<Means, string> = {
	walk: "On foot",
	bike: "Bike",
	"public transport": "Transit",
	car: "Car",
};
export const options = <K extends string>(labels: Record<K, string>) =>
	(Object.keys(labels) as K[]).map((value) => ({
		value,
		label: labels[value],
	}));

export const VERDICTS: Record<Verdict, { label: string; status: Status }> = {
	yes: { label: "Yes", status: "good" },
	maybe: { label: "Maybe", status: "info" },
	no: { label: "No", status: "neutral" },
};

/** Where a visit is, in a word: what they asked for counts before what was offered. */
export function visitState(v: VisitRow): { label: string; status: Status } {
	if (notLeft(v.asked))
		return { label: "Your answer has not left", status: "watch" };
	if (v.status === "offered")
		return v.past
			? { label: "You did not answer", status: "neutral" }
			: { label: "Waits for your answer", status: "watch" };
	if (v.status === "accepted")
		return v.past
			? { label: "How was it?", status: "watch" }
			: { label: "Accepted", status: "good" };
	if (v.status === "done")
		return v.verdict
			? VERDICTS[v.verdict]
			: { label: "How was it?", status: "watch" };
	return {
		label: v.status === "declined" ? "Declined" : "Cancelled",
		status: "neutral",
	};
}

/** A home against what they asked; null: they gave no criterion. */
export function fitWords(fit: Fit): { label: string; status: Status } | null {
	const off = fit.checks.filter((c) => c.state === "off").map((c) => c.label);
	if (fit.level === null) return null;
	// nothing is known of it: there is no fit to speak of
	if (fit.checks.every((c) => c.state === "unknown")) return null;
	if (fit.level === "fits") return { label: "Fits", status: "good" };
	if (fit.level === "so_far") return { label: "Fits so far", status: "info" };
	return {
		label:
			off.length === 1
				? `Not: ${off[0]?.toLowerCase()}`
				: `${off.length} against`,
		status: fit.level === "close" ? "watch" : "neutral",
	};
}
