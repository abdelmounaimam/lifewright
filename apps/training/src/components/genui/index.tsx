// Renders the generative UI blocks of an answer. Display blocks (charts, cards) sit before the
// answer text; interactive ones (questions, choices, a plan) after it, next to the composer.

import { useEffect, useRef } from "react";

import { REVEAL_PENDING } from "#/components/chat-history";
import { useBook } from "#/gym/store";
import { useRunning } from "#/lib/chat";
import { isInteractive, type UiItem } from "#/lib/genui";
import { type AssistantMsg, useThreads } from "#/lib/store";

import {
	BodyChartView,
	LiftChartView,
	SessionsView,
	StatsView,
	VolumeView,
} from "./display";
import {
	ExerciseChoiceView,
	PlanView,
	QuestionsView,
	scrollWithin,
} from "./interactive";

export function UiBlocks({
	msg,
	threadId,
	isLast,
	place,
}: {
	msg: AssistantMsg;
	threadId: string;
	isLast: boolean;
	place: "display" | "interactive";
}) {
	const busy = Boolean(useRunning(threadId));
	const book = useBook();
	const { threads } = useThreads();
	const items = (msg.ui ?? []).filter(
		(u) => isInteractive(u.block) === (place === "interactive"),
	);
	const box = useRef<HTMLDivElement>(null);
	const reveal = place === "interactive" && isLast;
	useEffect(() => {
		if (!reveal) return;
		try {
			if (sessionStorage.getItem(REVEAL_PENDING) !== "1") return;
			sessionStorage.removeItem(REVEAL_PENDING);
		} catch {
			return;
		}
		// after the thread has scrolled to its end: then up to the top of the waiting card
		const id = setTimeout(() => scrollWithin(box.current, 110), 400);
		return () => clearTimeout(id);
	}, [reveal]);
	if (!items.length) return null;
	// the plan ids proposed after this message: an older version folds away
	const thread = threads.find((t) => t.id === threadId);
	const after = thread
		? thread.messages.slice(
				thread.messages.findIndex((m) => m.id === msg.id) + 1,
			)
		: [];
	const laterPlan = after.some(
		(m) => m.role === "assistant" && m.ui?.some((u) => u.block.kind === "plan"),
	);
	const lastInteractive = items.at(-1)?.id;
	// the plan proposed just before each one in the thread, for "Changed since the last version"
	const plans = (thread?.messages ?? []).flatMap((m) =>
		m.role === "assistant"
			? (m.ui ?? []).filter((u) => u.block.kind === "plan")
			: [],
	);
	// the version of this thread that is the plan in use
	// shown only when that version was chosen after the newest one was proposed: then the next
	// change starts from it (the rule lastPlanOf follows)
	let newestAt = 0;
	for (const m of thread?.messages ?? [])
		if (m.role === "assistant" && m.ui?.some((u) => u.block.kind === "plan"))
			newestAt = m.startedAt;
	const usingIdx = plans.findIndex(
		(u) =>
			u.answer?.kind === "applied" &&
			book.settings.planId === u.answer.planId &&
			u.answer.at > newestAt,
	);
	const usingVersion = usingIdx >= 0 ? usingIdx + 1 : undefined;
	// the version the next change starts from (the rule lastPlanOf follows): only it offers changes
	const baseId = usingIdx >= 0 ? plans[usingIdx].id : plans.at(-1)?.id;
	const previousOf = (id: string) => {
		const i = plans.findIndex((u) => u.id === id);
		const p = i > 0 ? plans[i - 1].block : null;
		return p?.kind === "plan" ? p.plan : undefined;
	};
	return (
		<div ref={box} className="flex scroll-mt-16 flex-col gap-3">
			{items.map((u) => (
				<Block
					key={u.id}
					item={u}
					ctx={{
						threadId,
						msgId: msg.id,
						itemId: u.id,
						answer: u.answer,
						// a card that arrived before a reload or a stop can still be answered
						live:
							// every unanswered question or choice card of the last answer; a plan if it is
							// the last card, or the version the next change starts from (a question to
							// the coach in between leaves it open to changes)
							((isLast &&
								(u.id === lastInteractive ||
									(u.block.kind !== "plan" && !u.answer))) ||
								(u.block.kind === "plan" && u.id === baseId)) &&
							msg.status !== "streaming" &&
							msg.status !== "error",
						busy,
					}}
					previous={previousOf(u.id)}
					usingVersion={usingVersion}
					isBase={u.id === baseId}
					version={
						u.block.kind === "plan"
							? {
									n: plans.findIndex((x) => x.id === u.id) + 1,
									total: plans.length,
								}
							: undefined
					}
					superseded={
						laterPlan ||
						(msg.ui ?? []).some(
							(x) =>
								x.block.kind === "plan" &&
								(msg.ui ?? []).indexOf(x) > (msg.ui ?? []).indexOf(u),
						)
					}
				/>
			))}
		</div>
	);
}

function Block({
	item,
	ctx,
	superseded,
	previous,
	version,
	usingVersion,
	isBase,
}: {
	item: UiItem;
	ctx: Parameters<typeof QuestionsView>[0]["ctx"];
	superseded: boolean;
	previous?: Parameters<typeof PlanView>[0]["previous"];
	version?: Parameters<typeof PlanView>[0]["version"];
	usingVersion?: number;
	isBase?: boolean;
}) {
	const b = item.block;
	switch (b.kind) {
		case "lift_chart":
			return <LiftChartView block={b} />;
		case "body_chart":
			return <BodyChartView block={b} />;
		case "volume":
			return <VolumeView block={b} />;
		case "sessions":
			return <SessionsView block={b} />;
		case "stats":
			return <StatsView block={b} />;
		case "questions":
			return <QuestionsView block={b} ctx={ctx} />;
		case "exercise_choice":
			return <ExerciseChoiceView block={b} ctx={ctx} />;
		case "plan":
			return (
				<PlanView
					block={b}
					ctx={ctx}
					superseded={superseded}
					previous={previous}
					version={version}
					usingVersion={usingVersion}
					isBase={isBase}
				/>
			);
		default:
			return null;
	}
}
