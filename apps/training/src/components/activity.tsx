import { ButtonBase } from "@lifewright/ui/button";
import { cn } from "@lifewright/ui/utils";
import {
	ActivityIcon,
	BarChart3Icon,
	BookOpenIcon,
	BrainIcon,
	CalendarDaysIcon,
	CircleAlertIcon,
	ClipboardListIcon,
	DumbbellIcon,
	LineChartIcon,
	ListChecksIcon,
	type LucideIcon,
	MessageSquareTextIcon,
	NotebookTabsIcon,
	QuoteIcon,
	ScaleIcon,
	SearchIcon,
	SquarePlayIcon,
} from "lucide-react";
import {
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

import {
	ChainOfThought,
	ChainOfThoughtContent,
	ChainOfThoughtHeader,
	ChainOfThoughtSearchResult,
	ChainOfThoughtSearchResults,
	ChainOfThoughtStep,
} from "#/components/ai-elements/chain-of-thought";
import { Shimmer } from "#/components/ai-elements/shimmer";
import { cleanThinking, humanizeIds, shortTitle } from "#/lib/humanize";
import { type SourceMeta, type ToolName, toSeconds } from "#/lib/protocol";
import { useSources } from "#/lib/sources";
import type { AssistantMsg, Step, ToolStep } from "#/lib/store";
import { topicWords } from "#/lib/thinking";

import { duration } from "./format";

// Each step reads in the present while it runs and in the past once done ([running, done]).
const TOOL: Record<
	ToolName,
	{ icon: LucideIcon; label: (i: Record<string, unknown>) => [string, string] }
> = {
	// a topic read names it, so two reads never show as two identical rows
	knowledge_overview: {
		icon: BookOpenIcon,
		label: (i) =>
			typeof i.topic === "string"
				? [
						`Reading what they say about ${topicWords(i.topic)}`,
						`Read what they say about ${topicWords(i.topic)}`,
					]
				: [
						"Reading their current recommendations",
						"Read their current recommendations",
					],
	},
	// the raw keyword query reads like machine output: it goes in a muted line under the step
	knowledge_search: {
		icon: SearchIcon,
		label: () => ["Searching what they said", "Searched what they said"],
	},
	knowledge_exercise: {
		icon: DumbbellIcon,
		label: (i) => {
			const name = titleCase(String(i.name));
			return [
				`Checking what they say about ${name}`,
				`Checked what they say about ${name}`,
			];
		},
	},
	knowledge_quote: {
		icon: QuoteIcon,
		label: () => ["Reading their exact words", "Read their exact words"],
	},
	knowledge_text: {
		icon: SquarePlayIcon,
		label: () => ["Opening a source", "Opened a source"],
	},
	get_plan: {
		icon: ClipboardListIcon,
		label: () => ["Reading your plan", "Read your plan"],
	},
	query_log: {
		icon: NotebookTabsIcon,
		label: (i) =>
			typeof i.exercise === "string"
				? [
						`Reading your ${titleCase(i.exercise)} sets`,
						`Read your ${titleCase(i.exercise)} sets`,
					]
				: ["Reading your logbook", "Read your logbook"],
	},
	show_lift_progress: {
		icon: LineChartIcon,
		label: () => ["Charting your lifts", "Charted your lifts"],
	},
	show_body_weight: {
		icon: ScaleIcon,
		label: () => ["Charting your body weight", "Charted your body weight"],
	},
	show_weekly_volume: {
		icon: BarChart3Icon,
		label: () => [
			"Counting your sets per muscle",
			"Counted your sets per muscle",
		],
	},
	show_sessions: {
		icon: CalendarDaysIcon,
		label: () => ["Opening your workouts", "Opened your workouts"],
	},
	show_summary: {
		icon: ActivityIcon,
		label: () => ["Summing up your training", "Summed up your training"],
	},
	ask_questions: {
		icon: ListChecksIcon,
		label: () => ["Preparing questions", "Asked you a few questions"],
	},
	offer_exercises: {
		icon: DumbbellIcon,
		label: () => ["Preparing exercise options", "Offered exercise options"],
	},
	propose_plan: {
		icon: ClipboardListIcon,
		label: () => ["Writing the plan", "Wrote the plan"],
	},
	revise_plan: {
		icon: ClipboardListIcon,
		label: () => ["Making your changes", "Made your changes"],
	},
};

const titleCase = (s: string) =>
	s.replace(/\b\p{Ll}/gu, (c) => c.toUpperCase());

// The line under a step carries its result, never a restatement of its title: the quoted words for a
// quote, "4 sources, 2017 to 2025" for a topic. Raw match counts stay on the server.
function stepResult(step: ToolStep): ReactNode {
	const sum = step.summary ?? "";
	switch (step.name) {
		case "knowledge_quote":
			return /^“/.test(sum) ? (
				<q
					dir="auto"
					className="line-clamp-3 text-foreground/75 italic [quotes:none]"
				>
					{sum}
				</q>
			) : (
				<span className="text-muted-foreground/90">No single line quoted</span>
			);
		case "knowledge_search": {
			const words = step.input.words;
			if (/^No /.test(sum) || typeof words !== "string")
				return sum || undefined;
			return (
				<span className="break-words font-mono text-[12px] text-muted-foreground/90">
					{words}
				</span>
			);
		}
		case "knowledge_overview":
			return typeof step.input.topic === "string"
				? sum || undefined
				: undefined;
		case "knowledge_text":
			return undefined;
		default:
			return sum || undefined;
	}
}

// Notes the agent writes to itself ("Verify numbers.", "Mostly old. Check beginner topic history for
// recent.") are not worth a step; a real progress note is longer.
const isStub = (s: Step) => s.kind === "note" && s.text.trim().length < 80;
// A source lookup that found nothing to show (no title, no source) says nothing to the reader.
const isEmptyLookup = (s: Step) =>
	s.kind === "tool" &&
	s.name === "knowledge_text" &&
	s.status === "done" &&
	!s.sources?.length &&
	!s.summary?.startsWith("Opened");

const isFailedSearch = (s: Step) =>
	s.kind === "tool" &&
	s.name === "knowledge_search" &&
	s.status === "done" &&
	/^No /.test(s.summary ?? "");

/** The reasoning shown: the reader-facing rewrite once it arrives, else the cleaned live text. */
const thoughtText = (s: Extract<Step, { kind: "thinking" }>) =>
	s.summary != null ? s.summary : cleanThinking(s.text);

function useNow(active: boolean) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		const id = setInterval(() => setNow(Date.now()), 250);
		return () => clearInterval(id);
	}, [active]);
	return now;
}

function summarize(steps: Step[]) {
	const tools = steps.filter((s): s is ToolStep => s.kind === "tool");
	const count = (names: ToolName[]) =>
		tools.filter((t) => names.includes(t.name)).length;
	const parts: string[] = [];
	const searches = count(["knowledge_search", "knowledge_exercise"]);
	const checks = count(["knowledge_quote"]);
	// "1 read" means nothing to a reader: searches and quotes checked are what proves the work
	if (searches) parts.push(`${searches} search${searches > 1 ? "es" : ""}`);
	if (checks) parts.push(`${checks} quote${checks > 1 ? "s" : ""} checked`);
	return parts.join(", ");
}

export function Activity({ msg }: { msg: AssistantMsg }) {
	const live = msg.status === "streaming";
	const answering = live && msg.text.length > 0;
	const working = live && !answering;
	const now = useNow(live);
	const [open, setOpen] = useState<boolean | null>(null);
	if (!msg.steps.length && !live) return null;
	const elapsed = (msg.endedAt ?? now) - msg.startedAt;
	const summary = summarize(msg.steps);
	const visible = msg.steps.filter(
		(s) =>
			!(s.kind === "thinking" && s.status === "done" && !thoughtText(s)) &&
			!isStub(s) &&
			!isEmptyLookup(s) &&
			// a search that found nothing was a dead end: once the answer is written, it is not part of the work
			!(!live && isFailedSearch(s)) &&
			// a call the agent got wrong and made again: only the one that worked is part of the work
			!(
				s.kind === "tool" &&
				s.status === "error" &&
				msg.steps
					.slice(msg.steps.indexOf(s) + 1)
					.some(
						(x) =>
							x.kind === "tool" && x.name === s.name && x.status === "done",
					)
			),
	);
	const ended =
		msg.status === "stopped"
			? "Stopped after"
			: msg.status === "interrupted"
				? "Interrupted after"
				: "Worked for";

	return (
		<ChainOfThought
			open={open ?? working}
			onOpenChange={setOpen}
			className="gap-3"
		>
			<ChainOfThoughtHeader
				className="w-fit max-w-full tabular-nums pointer-coarse:min-h-11"
				aria-label={
					working
						? "Working on the answer: show the steps"
						: answering
							? "Writing the answer: show the steps"
							: undefined
				}
			>
				{/* the clock ticks every 250 ms: hidden from screen readers, the app announces start and end once */}
				{working ? (
					<span aria-hidden="true">
						<Shimmer
							as="span"
							duration={2}
						>{`Working for ${duration(elapsed)}`}</Shimmer>
					</span>
				) : answering ? (
					<span aria-hidden="true">{`Writing the answer · ${duration(elapsed)}`}</span>
				) : (
					<>
						{`${ended} ${duration(elapsed)}`}
						{/* phones: the counts would wrap the header to two lines; they stay for screen readers */}
						{summary ? (
							<span className="max-sm:sr-only">{` · ${summary}`}</span>
						) : null}
					</>
				)}
			</ChainOfThoughtHeader>
			<ChainOfThoughtContent>
				{visible.map((s) => (
					<StepItem key={s.id} step={s} now={now} live={live} />
				))}
				{working &&
				visible.every((s) => s.kind === "note" || s.status !== "running") ? (
					<ChainOfThoughtStep
						icon={BrainIcon}
						status="active"
						label={
							<Shimmer as="span">
								{visible.length
									? "Deciding what to check next"
									: "Reading your question"}
							</Shimmer>
						}
					/>
				) : null}
			</ChainOfThoughtContent>
		</ChainOfThought>
	);
}

function StepItem({
	step,
	now,
	live,
}: {
	step: Step;
	now: number;
	live: boolean;
}) {
	const { lookup } = useSources();
	if (step.kind === "note") {
		return (
			<ChainOfThoughtStep
				icon={MessageSquareTextIcon}
				label={humanizeIds(step.text, lookup)}
				status="complete"
			/>
		);
	}
	if (step.kind === "thinking") {
		const running = step.status === "running";
		// The reasoning shows once, in its final words: the reader-facing rewrite (it arrives about a second
		// after the block ends), never the raw summary first and a different text later. The cleaned raw
		// text is only a fallback once the run is over and no rewrite came.
		const text = running
			? ""
			: step.summary != null
				? step.summary
				: live
					? ""
					: cleanThinking(step.text);
		return (
			<ChainOfThoughtStep
				icon={BrainIcon}
				status={running ? "active" : "complete"}
				label={
					running ? (
						<Shimmer as="span">Thinking</Shimmer>
					) : (
						`Thought for ${duration(step.ms ?? now - step.startedAt)}`
					)
				}
				description={text ? <Thought text={text} lookup={lookup} /> : undefined}
			/>
		);
	}
	return <ToolItem step={step} now={now} />;
}

function ToolItem({ step, now }: { step: ToolStep; now: number }) {
	const { open } = useSources();
	const def = TOOL[step.name] ?? { icon: SearchIcon, label: () => step.name };
	const running = step.status === "running";
	const ms = step.ms ?? now - step.startedAt;
	const [now_, past] = def.label(step.input);
	// the full title: the server's summary cuts it by hand, the CSS clamp cuts it at the real width
	const openedDoc =
		step.name === "knowledge_text" && step.summary?.startsWith("Opened")
			? step.sources?.[0]
			: undefined;
	const opened = openedDoc
		? `Opened “${fullTitle(openedDoc.title)}”`
		: step.name === "knowledge_text" && step.summary?.startsWith("Opened")
			? step.summary
			: null;
	const at = step.place ?? null;
	const label = running
		? now_
		: (opened ??
			(step.name === "knowledge_quote" && at ? `${past} at ${at}` : past));
	// "Opened “Title”" already names the source: no chip repeating the title under it
	const sources = opened ? [] : (step.sources ?? []);
	// a chip under a quote opens the video at the moment read, not at 0:00
	const seek = at && toSeconds(at) >= 10 ? at : null;
	return (
		<ChainOfThoughtStep
			icon={step.status === "error" ? CircleAlertIcon : def.icon}
			status={running ? "active" : "complete"}
			label={
				<span className="flex items-baseline gap-2">
					<span
						className="line-clamp-2 min-w-0 flex-1 text-pretty"
						title={typeof label === "string" ? label : undefined}
					>
						{running ? <Shimmer as="span">{label}</Shimmer> : label}
					</span>
					{/* "1s" on every row is noise: only a step that took a while shows its time */}
					{ms >= 3000 ? (
						<span
							className="shrink-0 text-muted-foreground text-xs tabular-nums"
							aria-hidden={running || undefined}
						>
							{duration(ms)}
						</span>
					) : null}
				</span>
			}
			description={
				step.status === "error"
					? "This step failed"
					: running
						? undefined
						: stepResult(step)
			}
		>
			{!running && sources.length ? (
				<Ledger
					sources={sources}
					onOpen={(s) =>
						open({ source: s, t: s.kind === "video" ? seek : null })
					}
				/>
			) : null}
		</ChainOfThoughtStep>
	);
}

// The sources a step found: the first few (3 on touch screens, 4 elsewhere), then "+N more" that shows
// the rest, so the chips always match the count written in the step.
function Ledger({
	sources,
	onOpen,
}: {
	sources: SourceMeta[];
	onOpen: (s: SourceMeta) => void;
}) {
	const [all, setAll] = useState(false);
	const [few, setFew] = useState(4);
	useEffect(
		() => setFew(window.matchMedia("(pointer: coarse)").matches ? 3 : 4),
		[],
	);
	// one chip per title: a video and its companion article read as the same source twice
	const unique = sources.filter(
		(s, i) =>
			sources.findIndex(
				(o) => o.title.toLowerCase() === s.title.toLowerCase(),
			) === i,
	);
	const shown = all || unique.length <= few + 1 ? unique : unique.slice(0, few);
	const hidden = unique.length - shown.length;
	const chip =
		"h-6 min-w-0 max-w-full cursor-pointer pointer-coarse:h-auto pointer-coarse:min-h-10 pointer-coarse:rounded-lg pointer-coarse:py-1 pointer-coarse:text-left";
	return (
		<ChainOfThoughtSearchResults className="min-w-0 max-w-full">
			{shown.map((s) => (
				<ChainOfThoughtSearchResult
					key={s.id}
					render={
						<ButtonBase
							type="button"
							onClick={() => onOpen(s)}
							title={s.title}
						/>
					}
					className={cn(
						chip,
						"hover:bg-primary-soft hover:text-primary-strong sm:max-w-[26rem]",
					)}
				>
					<span className="min-w-0 truncate">{fullTitle(s.title)}</span>
					<span className="shrink-0 text-muted-foreground tabular-nums">
						{s.date?.slice(0, 4)}
					</span>
				</ChainOfThoughtSearchResult>
			))}
			{hidden > 0 ? (
				<ChainOfThoughtSearchResult
					render={
						<ButtonBase
							type="button"
							onClick={() => setAll(true)}
							aria-expanded={false}
						/>
					}
					aria-label={`Show ${hidden} more source${hidden > 1 ? "s" : ""}`}
					className={cn(
						chip,
						"bg-transparent font-medium text-foreground/70 ring-1 ring-border ring-inset hover:bg-muted hover:text-foreground",
					)}
				>
					+{hidden} more
				</ChainOfThoughtSearchResult>
			) : null}
		</ChainOfThoughtSearchResults>
	);
}

/** A source title without its "(...)" or "| ..." tail and without trailing separators; never cut by hand. */
function fullTitle(title: string) {
	return shortTitle(title, 400).replace(/[\s/·:–-]+$/, "");
}

// A reasoning summary: three lines, with "Show more" when it is longer (newlines become spaces in the
// preview, so a paragraph break never leaves a lone ellipsis line).
function Thought({
	text,
	lookup,
}: {
	text: string;
	lookup: Parameters<typeof humanizeIds>[1];
}) {
	const ref = useRef<HTMLSpanElement>(null);
	const [more, setMore] = useState(false);
	const [overflows, setOverflows] = useState(false);
	const clean = cleanThinking(text);
	useLayoutEffect(() => {
		const el = ref.current;
		if (el && !more) setOverflows(el.scrollHeight > el.clientHeight + 1);
	}, [clean, more]);
	if (!clean) return null;
	return (
		<span className="flex flex-col items-start gap-0.5">
			<span ref={ref} className={more ? "whitespace-pre-line" : "line-clamp-3"}>
				{humanizeIds(more ? clean : clean.replace(/\s*\n+\s*/g, " "), lookup)}
			</span>
			{overflows || more ? (
				<ButtonBase
					type="button"
					onClick={() => setMore((m) => !m)}
					aria-expanded={more}
					className="rounded font-medium text-foreground/70 text-xs hover:text-foreground pointer-coarse:py-2"
				>
					{more ? "Show less" : "Show more"}
				</ButtonBase>
			) : null}
		</span>
	);
}
