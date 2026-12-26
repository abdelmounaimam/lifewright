// The blocks that wait for the person: questions with options, exercise choices with what the
// coach says of each, and the plan to approve. Answering sends a message to the coach; approving a plan saves
// it in the logbook (with Undo).

import { Button, ButtonBase } from "@lifewright/ui/button";
import { Checkbox } from "@lifewright/ui/checkbox";
import { ButtonLink } from "@lifewright/ui/link";
import { RadioGroup, RadioGroupItem } from "@lifewright/ui/radio-group";
import { toast } from "@lifewright/ui/sonner";
import { TextareaBase } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import {
	ArrowDownRightIcon,
	ArrowUpRightIcon,
	CheckIcon,
	ChevronDownIcon,
	CircleAlertIcon,
	ClipboardCheckIcon,
	PencilLineIcon,
	PlayIcon,
	QuoteIcon,
	Undo2Icon,
} from "lucide-react";
import {
	createContext,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

import { usePromptInputController } from "#/components/ai-elements/prompt-input";
import { REVEAL_PLAN_KEY } from "#/components/gym/plan";
import { Moment } from "#/components/gym/source";
import { planStays } from "#/components/gym/start-plan";
import {
	activePlan,
	GOAL_LABEL,
	MUSCLE_LABEL,
	type Muscle,
	planLabel,
} from "#/gym/program";
import { applyPlan, getBook, selectPlan, undoPlan, useBook } from "#/gym/store";
import { send } from "#/lib/chat";
import { possessive, useCoach } from "#/lib/coach";
import type {
	ExerciseChoiceBlock,
	PlanBlock,
	QuestionsBlock,
	UiAnswer,
} from "#/lib/genui";
import { liveDiff, restText, versionDiff, WD } from "#/lib/plan-diff";
import { answerUi, updateMessage } from "#/lib/store";

import { Card } from "./display";

export type Ctx = {
	threadId: string;
	msgId: string;
	itemId: string;
	answer?: UiAnswer;
	/** the newest interactive block of the thread, and nothing is running: it can be answered */
	live: boolean;
	busy: boolean;
};

const COMPOSER = 'textarea[aria-label="Your question"]';

/** Put text in the composer and focus it, cursor at the end, ready to type the rest. */
function usePrefill() {
	const { textInput } = usePromptInputController();
	return (text: string) => {
		textInput.setInput(text);
		requestAnimationFrame(() => {
			const el = document.querySelector<HTMLTextAreaElement>(COMPOSER);
			if (!el) return;
			// the thread stays where it is: the person keeps their place in the card
			el.focus({ preventScroll: true });
			el.setSelectionRange(text.length, text.length);
		});
	};
}

const Answered = ({ children }: { children: React.ReactNode }) => (
	<p className="inline-flex items-center gap-1.5 self-start rounded-full bg-success/10 px-2.5 py-1 font-medium text-foreground text-xs ring-1 ring-success/40">
		<CheckIcon className="size-3.5 text-success" aria-hidden="true" />
		{children}
	</p>
);

/**
 * After a card is answered it folds to a short summary: bring the end of the thread (the message just
 * sent and the coach working on it) into view, so the screen never shows the empty space it left.
 */
function revealEnd(from: HTMLElement | null) {
	// two frames: the card has folded and the message just sent is in the thread
	requestAnimationFrame(() =>
		requestAnimationFrame(() => {
			const sent = [
				...document.querySelectorAll<HTMLElement>("[data-user-msg]"),
			].at(-1);
			scrollWithin(sent ?? from, 72);
		}),
	);
}

/**
 * Scroll the conversation (and only it) so `el` sits `gap` px under its top. The position is
 * clamped to what the conversation can scroll: never scrollIntoView, which moves outer boxes too.
 */
export function scrollWithin(el: HTMLElement | null | undefined, gap = 16) {
	if (!el) return;
	let vp: HTMLElement | null = el.parentElement;
	while (vp) {
		const o = getComputedStyle(vp).overflowY;
		if (o === "auto" || o === "scroll") break;
		vp = vp.parentElement;
	}
	if (!vp) return;
	const target =
		el.getBoundingClientRect().top -
		vp.getBoundingClientRect().top +
		vp.scrollTop -
		gap;
	vp.scrollTop = Math.max(
		0,
		Math.min(target, vp.scrollHeight - vp.clientHeight),
	);
}

// A single-choice list is one ui-sdk RadioGroup: a pick, by tap, keys or an agent, runs that option's onChange
const ChoiceHandlers = createContext<Map<string, () => void> | null>(null);

/** The fieldset around a list of Choice options: a radio group when one option can be picked. */
function ChoiceGroup({
	single,
	value,
	disabled,
	className,
	children,
}: {
	single: boolean;
	value: string | null;
	disabled?: boolean;
	className?: string;
	children: React.ReactNode;
}) {
	const handlers = useRef(new Map<string, () => void>()).current;
	if (!single)
		return (
			<fieldset className={className} disabled={disabled}>
				{children}
			</fieldset>
		);
	return (
		<ChoiceHandlers.Provider value={handlers}>
			<RadioGroup
				render={<fieldset disabled={disabled} />}
				value={value}
				disabled={disabled}
				onValueChange={(v) => {
					if (v) handlers.get(v)?.();
				}}
				className={className}
			>
				{children}
			</RadioGroup>
		</ChoiceHandlers.Provider>
	);
}

/** A tappable option: a radio (inside a ChoiceGroup) or a checkbox under a chip, for keyboards, screen readers and agents. */
function Choice({
	type,
	value,
	checked,
	disabled,
	onChange,
	children,
	className,
}: {
	type: "radio" | "checkbox";
	value: string;
	checked: boolean;
	disabled?: boolean;
	onChange: () => void;
	children: React.ReactNode;
	className?: string;
}) {
	const handlers = useContext(ChoiceHandlers);
	useLayoutEffect(() => {
		if (type === "radio") handlers?.set(value, onChange);
	});
	return (
		<label
			className={cn(
				"relative flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl px-3 py-2.5 text-sm ring-1 ring-border transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
				checked
					? "bg-primary-soft ring-primary/60"
					: "hover:bg-muted active:bg-muted",
				disabled && "cursor-default opacity-70 hover:bg-transparent",
				className,
			)}
		>
			{type === "radio" ? (
				<RadioGroupItem
					value={value}
					disabled={disabled}
					className="peer sr-only"
				/>
			) : (
				<Checkbox
					checked={checked}
					disabled={disabled}
					onCheckedChange={() => onChange()}
					className="peer sr-only"
				/>
			)}
			<span
				aria-hidden="true"
				className={cn(
					"mt-0.5 grid size-4 shrink-0 place-items-center border",
					type === "radio" ? "rounded-full" : "rounded",
					checked
						? "border-primary bg-primary text-primary-foreground"
						: "border-muted-foreground/50",
				)}
			>
				{checked ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
			</span>
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">{children}</span>
		</label>
	);
}

// ---- questions ----

export function QuestionsView({
	block,
	ctx,
}: {
	block: QuestionsBlock;
	ctx: Ctx;
}) {
	const done = ctx.answer?.kind === "answers" ? ctx.answer.values : null;
	const [picked, setPicked] = useState<Record<string, string[]>>({});
	const [other, setOther] = useState<Record<string, string>>({});
	const [limit, setLimit] = useState("");
	const [notes, setNotes] = useState<Record<string, boolean>>({});
	const values = (id: string) => {
		// in the card's order, not in tap order
		const q = block.questions.find((x) => x.id === id);
		const v = (q?.options ?? [])
			.map((o) => o.label)
			.filter((l) => picked[id]?.includes(l));
		const o = other[id]?.trim();
		if (o) v.push(o);
		return v;
	};
	const answered = block.questions.filter((q) => values(q.id).length).length;
	const ready = answered === block.questions.length;
	const locked = Boolean(done) || !ctx.live || ctx.busy;

	const ref = useRef<HTMLFormElement>(null);
	const submit = () => {
		if (!ready || locked) return;
		revealEnd(ref.current);
		const all = Object.fromEntries(
			block.questions.map((q) => [q.id, values(q.id)]),
		);
		answerUi(ctx.threadId, ctx.msgId, ctx.itemId, {
			kind: "answers",
			values: all,
			at: Date.now(),
		});
		void send(
			ctx.threadId,
			`My answers:\n${block.questions.map((q) => `- ${q.label} ${all[q.id].join(", ")}`).join("\n")}`,
		);
	};

	if (done)
		return (
			<Card label="Questions" title={block.title}>
				<dl className="flex flex-col gap-2 text-sm">
					{block.questions.map((q) => (
						<div key={q.id} className="flex flex-col gap-0.5">
							<dt className="text-muted-foreground">{q.label}</dt>
							<dd className="font-medium">
								{done[q.id]?.join(", ") || "No answer"}
							</dd>
						</div>
					))}
				</dl>
				<Answered>Answers sent</Answered>
			</Card>
		);

	return (
		<Card
			label="Questions"
			title={block.title}
			sub={
				ctx.live
					? "Tap your answers, then send them."
					: "This card was not answered."
			}
		>
			<form
				ref={ref}
				className="flex flex-col gap-5"
				onSubmit={(e) => {
					e.preventDefault();
					submit();
				}}
			>
				{block.questions.map((q, qi) => {
					const sel = picked[q.id] ?? [];
					return (
						<ChoiceGroup
							key={q.id}
							single={!q.multi}
							value={q.multi ? null : (sel[0] ?? null)}
							className="flex flex-col gap-2"
							disabled={locked}
						>
							<legend className="mb-2 font-medium text-sm leading-snug">
								<span className="text-muted-foreground tabular-nums">
									{qi + 1}.{" "}
								</span>
								{q.label}
								{q.multi ? (
									<span className="font-normal text-muted-foreground">
										{q.max ? ` (up to ${q.max})` : " (one or more)"}
									</span>
								) : null}
							</legend>
							<div
								className={cn(
									"gap-2",
									// short answers (days, numbers) sit side by side as chips
									q.options.every((o) => o.label.length <= 14 && !o.detail)
										? "flex flex-wrap"
										: "grid grid-cols-1 sm:grid-cols-2",
								)}
							>
								{q.options.map((o) => (
									<Choice
										key={o.label}
										type={q.multi ? "checkbox" : "radio"}
										value={o.label}
										disabled={locked}
										checked={sel.includes(o.label)}
										onChange={() => {
											const cur = picked[q.id] ?? [];
											const on = cur.includes(o.label);
											// a limit is said, never applied in silence
											const blocked =
												q.multi && !on && q.max != null && cur.length >= q.max;
											setLimit(
												blocked
													? `${q.label}: up to ${q.max}. Untick one to choose another.`
													: "",
											);
											if (blocked) return;
											setPicked((p) => ({
												...p,
												[q.id]: q.multi
													? on
														? cur.filter((x) => x !== o.label)
														: [...cur, o.label]
													: [o.label],
											}));
										}}
									>
										<span className="leading-snug">{o.label}</span>
										{o.detail ? (
											<span className="text-muted-foreground text-xs leading-snug">
												{o.detail}
											</span>
										) : null}
									</Choice>
								))}
							</div>
							{q.other && !notes[q.id] && !other[q.id] ? (
								<ButtonBase
									type="button"
									disabled={locked}
									onClick={() => setNotes((n) => ({ ...n, [q.id]: true }))}
									aria-label={`Your own answer or a note: ${q.label}`}
									className="-mt-1 min-h-9 self-start rounded-md px-1 text-link text-xs pointer-coarse:min-h-11"
								>
									+ Your own answer or a note
								</ButtonBase>
							) : null}
							{q.other && (notes[q.id] || other[q.id]) ? (
								<TextareaBase
									// opened from the link by the person: the field takes the focus
									// biome-ignore lint/a11y/noAutofocus: it opens on the person's own tap
									autoFocus={Boolean(notes[q.id]) && !other[q.id]}
									rows={1}
									aria-label={`${q.label}: your own answer`}
									placeholder="Your own answer, or a note"
									value={other[q.id] ?? ""}
									disabled={locked}
									maxLength={200}
									onChange={(e) => {
										const v = e.target.value;
										// iOS Safari has no field-sizing: grow the note by hand
										e.target.style.height = "auto";
										e.target.style.height = `${e.target.scrollHeight}px`;
										// typed text is kept with any option tapped: it adds to the answer, never replaces it
										setOther((x) => ({ ...x, [q.id]: v }));
									}}
									// Enter never sends the whole card by surprise: the button does
									onKeyDown={(e) => {
										if (e.key === "Enter") e.preventDefault();
									}}
									// grows with the note instead of scrolling it out of view
									className="field-sizing-content min-h-11 resize-none rounded-xl bg-background px-3 py-2.5 text-base ring-1 ring-border placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
								/>
							) : null}
						</ChoiceGroup>
					);
				})}
				{ctx.live ? (
					<div className="flex items-center justify-between gap-3">
						<span
							className="text-muted-foreground text-xs tabular-nums"
							aria-live="polite"
						>
							{limit || `${answered} of ${block.questions.length} answered`}
						</span>
						<Button
							type="submit"
							disabled={!ready || locked}
							className="h-11 px-5"
						>
							Send answers
						</Button>
					</div>
				) : null}
			</form>
		</Card>
	);
}

// ---- exercise choices ----

export function ExerciseChoiceView({
	block,
	ctx,
}: {
	block: ExerciseChoiceBlock;
	ctx: Ctx;
}) {
	const { held, name: coach } = useCoach();
	const done = ctx.answer?.kind === "picks" ? ctx.answer.values : null;
	const [picked, setPicked] = useState<Record<string, string[]>>({});
	const [shown, setShown] = useState<string | null>(null);
	const uid = useId();
	const locked = Boolean(done) || !ctx.live || ctx.busy;
	// one up to the number offered per slot: the person may want fewer
	const ready = block.groups.every((g) => {
		const n = picked[g.id]?.length ?? 0;
		return n >= 1 && n <= g.pick;
	});
	const left = block.groups.filter((g) => !(picked[g.id]?.length ?? 0)).length;

	const box = useRef<HTMLDivElement>(null);
	const [full, setFull] = useState("");
	const submit = () => {
		if (!ready || locked) return;
		revealEnd(box.current);
		const ordered = Object.fromEntries(
			block.groups.map((g) => [
				g.id,
				g.options.map((o) => o.name).filter((n) => picked[g.id]?.includes(n)),
			]),
		);
		answerUi(ctx.threadId, ctx.msgId, ctx.itemId, {
			kind: "picks",
			values: ordered,
			at: Date.now(),
		});
		void send(
			ctx.threadId,
			`My picks:\n${block.groups.map((g) => `- ${g.label}: ${ordered[g.id].join(", ")}`).join("\n")}`,
		);
	};

	if (done)
		return (
			<Card label="Exercise choices" title={block.title}>
				<dl className="flex flex-col gap-2 text-sm">
					{block.groups.map((g) => (
						<div key={g.id} className="flex flex-col gap-0.5">
							<dt className="text-muted-foreground">{g.label}</dt>
							<dd className="font-medium">
								{done[g.id]?.join(", ") || "No pick"}
							</dd>
						</div>
					))}
				</dl>
				<Answered>Picks sent</Answered>
			</Card>
		);

	return (
		<Card
			label="Exercise choices"
			title={block.title}
			sub={
				done
					? undefined
					: ctx.live
						? held
							? `With what ${coach} said of each. Tap it for the moment it was said.`
							: "Tap your picks, then send them."
						: "These options were not picked."
			}
		>
			<div ref={box} className="flex flex-col gap-5">
				{block.groups.map((g, gi) => {
					const sel = done?.[g.id] ?? picked[g.id] ?? [];
					const multi = g.pick > 1;
					return (
						<ChoiceGroup
							key={g.id}
							single={!multi}
							value={multi ? null : (sel[0] ?? null)}
							className="flex flex-col gap-2"
							disabled={locked}
						>
							<legend className="mb-2 flex w-full items-baseline justify-between gap-2 font-medium text-sm">
								{g.label}
								<span
									className={cn(
										"font-normal text-xs tabular-nums",
										full.startsWith(`${g.label}:`)
											? "font-medium text-warning"
											: "text-muted-foreground",
									)}
								>
									{done
										? `Picked ${sel.length}`
										: full.startsWith(`${g.label}:`)
											? `${g.pick} max: untick one first`
											: g.pick > 1
												? `Up to ${g.pick} · ${sel.length} picked`
												: "Pick 1"}
								</span>
							</legend>
							{g.options.map((o, oi) => {
								const key = `${g.id}:${o.name}`;
								// an id without spaces (aria-controls takes a list of ids)
								const panel = `${uid}-v-${gi}-${oi}`;
								const { ref } = o;
								const on = sel.includes(o.name);
								const year = ref?.date?.slice(0, 4);
								return (
									// one frame per option: the choice, then its source, so the clip belongs to it
									<div
										key={o.name}
										className={cn(
											"flex flex-col rounded-xl ring-1 ring-border transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
											on && "bg-primary-soft ring-primary/60",
											done && !on && "opacity-50",
										)}
									>
										<Choice
											type={multi ? "checkbox" : "radio"}
											value={o.name}
											checked={on}
											disabled={locked}
											className="bg-transparent ring-0 has-[:focus-visible]:ring-0"
											onChange={() =>
												setPicked((p) => {
													const cur = p[g.id] ?? [];
													if (!multi) return { ...p, [g.id]: [o.name] };
													if (cur.includes(o.name)) {
														setFull("");
														return {
															...p,
															[g.id]: cur.filter((x) => x !== o.name),
														};
													}
													if (cur.length >= g.pick) {
														// the limit is said, not enforced in silence or by greying options out
														setFull(
															`${g.label}: you picked ${g.pick}. Untick one to choose another.`,
														);
														return p;
													}
													setFull("");
													return { ...p, [g.id]: [...cur, o.name] };
												})
											}
										>
											<span className="flex flex-wrap items-center gap-x-2 gap-y-1">
												<span className="font-medium leading-snug">
													{o.name}
												</span>
												{o.inPlan ? (
													<span className="inline-flex items-center gap-1 rounded-full bg-foreground/8 px-1.5 py-0.5 font-medium text-[11px] text-foreground/80">
														<CheckIcon className="size-3" aria-hidden="true" />
														In your plan
													</span>
												) : null}
												{held && !ref ? (
													<span className="rounded-full border border-border border-dashed px-1.5 py-0.5 font-medium text-[11px] text-muted-foreground">
														Nothing said of it
													</span>
												) : null}
												{/* advice is the norm on these cards: only a warning gets a word */}
												{ref?.kind === "warning" ? (
													<span className="rounded-full bg-warning/12 px-1.5 py-0.5 font-medium text-[11px] text-warning">
														{ref.voice}: a warning
													</span>
												) : null}
											</span>
											<span className="text-muted-foreground text-xs leading-snug">
												{o.note}
											</span>
										</Choice>
										{ref ? (
											<div className="px-3 pb-2">
												<ButtonBase
													type="button"
													aria-expanded={shown === key}
													aria-controls={shown === key ? panel : undefined}
													aria-label={`${o.name}: ${possessive(ref.voice)} ${ref.video ? `video at ${ref.video.t}` : "words"}${year ? `, ${year}` : ""}`}
													onClick={() =>
														setShown((v) => (v === key ? null : key))
													}
													className="-ml-1 inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-link text-xs pointer-coarse:min-h-11"
												>
													{ref.video ? (
														<>
															<PlayIcon
																className="size-3.5"
																aria-hidden="true"
															/>
															Watch {ref.voice} · {ref.video.t}
															{year ? ` (${year} video)` : ""}
														</>
													) : (
														<>
															<QuoteIcon
																className="size-3.5"
																aria-hidden="true"
															/>
															Read {ref.voice}
															{year ? ` (${year})` : ""}
														</>
													)}
													<ChevronDownIcon
														className={cn(
															"size-3.5 transition-transform",
															shown === key && "rotate-180",
														)}
														aria-hidden="true"
													/>
												</ButtonBase>
												{shown === key ? (
													<Moment
														id={panel}
														className="mt-1"
														title={ref.title}
														refv={ref}
													/>
												) : null}
											</div>
										) : null}
									</div>
								);
							})}
						</ChoiceGroup>
					);
				})}
				{done ? (
					<Answered>Picks sent</Answered>
				) : ctx.live ? (
					<div className="flex items-center justify-between gap-3">
						<span className="text-muted-foreground text-xs" aria-live="polite">
							{full ||
								(left ? `${left} slot${left === 1 ? "" : "s"} left` : "Ready")}
						</span>
						<Button
							onClick={submit}
							disabled={!ready || locked}
							className="h-11 px-5"
						>
							Send picks
						</Button>
					</div>
				) : null}
			</div>
		</Card>
	);
}

// ---- plan ----

const PROG: Record<string, string> = {
	linear: "More weight each week",
	double: "Double progression: reps, then weight",
	bodyweight: "Bodyweight: assistance, reps, then added weight",
	time: "Beat your time",
};

/** What this version changes: the changes asked for first, then anything else, folded past 5 lines. */
function SinceBox({
	requested,
	lines,
	wording,
}: {
	requested?: string[];
	lines: string[];
	wording: string[];
}) {
	const main = requested?.length ? requested : lines;
	// the requested lines name the weekday ("Sat Upper A: …"), the diff lines do not: compare without it
	const bare = (r: string) => r.replace(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) /, "");
	const head = (l: string) => l.split(":")[0];
	const extra = requested?.length
		? lines.filter(
				(l) =>
					!requested.some(
						(r) =>
							bare(r) === l ||
							(head(l).includes(",") && bare(r).startsWith(head(l))) ||
							bare(r).startsWith(
								`${head(l)}: ${l.slice(head(l).length + 2).split(" ")[0]}`,
							) ||
							// the new side of a swap ("Upper B: A → B" covers "Upper B: B added")
							(bare(r).startsWith(`${head(l)}:`) &&
								/ (added|removed)$/.test(l) &&
								bare(r).includes(
									l.slice(head(l).length + 2).replace(/ (added|removed)$/, ""),
								)),
					),
			)
		: [];
	const [all, setAll] = useState(false);
	const shown = all ? main : main.slice(0, 5);
	return (
		<div className="rounded-xl bg-muted/60 px-3 py-2.5 text-xs leading-snug">
			<p className="mb-1 font-semibold">
				{requested?.length
					? "Your changes in this version"
					: "Changed since the last version"}
			</p>
			{main.length ? (
				<ul className="flex flex-col gap-0.5">
					{shown.map((l) => (
						<li key={l}>{l}</li>
					))}
				</ul>
			) : (
				<p className="text-muted-foreground">
					Nothing: same plan as the last version.
				</p>
			)}
			{main.length > 5 ? (
				<ButtonBase
					type="button"
					onClick={() => setAll((x) => !x)}
					className="mt-1 min-h-9 text-link pointer-coarse:min-h-11"
				>
					{all ? "Show less" : `Show all ${main.length}`}
				</ButtonBase>
			) : null}
			{extra.length || wording.length ? (
				<p className="mt-1.5 text-muted-foreground">
					Also: {[...extra, ...wording].join("; ")}.
				</p>
			) : null}
		</div>
	);
}

function Delta({ from, to }: { from: number; to: number }) {
	const Icon = to > from ? ArrowUpRightIcon : ArrowDownRightIcon;
	return (
		<span
			className={cn(
				"inline-flex items-center gap-0.5 font-semibold tabular-nums",
				to > from ? "text-success" : "text-warning",
			)}
		>
			<Icon className="size-3.5" aria-hidden="true" />
			{from} → {to}
		</span>
	);
}

export function PlanView({
	block,
	ctx,
	superseded,
	previous,
	version,
	usingVersion,
	isBase = true,
}: {
	block: PlanBlock;
	ctx: Ctx;
	/** a newer version of the plan was proposed later in the thread */
	superseded: boolean;
	/** the version proposed before this one in the thread */
	previous?: PlanBlock["plan"];
	/** this card's place among the plan versions of the thread */
	version?: { n: number; total: number };
	/** the version of this thread that is the plan in use, if any */
	usingVersion?: number;
	/** the version the next change starts from: the only one that offers "Ask for changes" */
	isBase?: boolean;
}) {
	const { held } = useCoach();
	const book = useBook();
	const prefill = usePrefill();
	const [open, setOpen] = useState<string | null>(null);
	const [openDays, setOpenDays] = useState<Set<string>>(() => new Set());
	const [showOld, setShowOld] = useState(false);
	const [rule, setRule] = useState<string | null>(null);
	const status = useRef<HTMLDivElement>(null);
	const rulesRef = useRef<HTMLDivElement>(null);
	const rulesHeading = useRef<HTMLHeadingElement>(null);
	const top = useRef<HTMLSpanElement>(null);
	// opened from the Plan screen ("Open the conversation"): land on this plan's card
	useEffect(() => {
		try {
			if (sessionStorage.getItem(REVEAL_PLAN_KEY) !== block.plan.id) return;
			sessionStorage.removeItem(REVEAL_PLAN_KEY);
		} catch {
			return;
		}
		// below the chat's sticky header, title included
		const id = setTimeout(() => scrollWithin(top.current, 120), 400);
		return () => clearTimeout(id);
	}, [block.plan.id]);
	const heading = useRef<HTMLParagraphElement>(null);
	const folded = useRef<HTMLButtonElement>(null);
	const useBtn = useRef<HTMLButtonElement>(null);
	const useBtnBottom = useRef<HTMLButtonElement>(null);
	const uid = useId();
	const { plan } = block;
	const applied = ctx.answer?.kind === "applied" ? ctx.answer : null;
	const inUse = book.settings.planId === plan.id;
	const sets = (Object.keys(block.planned) as Muscle[]).sort(
		(a, b) => (block.planned[b] ?? 0) - (block.planned[a] ?? 0),
	);
	const since = previous ? versionDiff(previous, plan) : null;
	// compared with the plan in use NOW (it can change after the card was made), never a snapshot
	const diff = inUse || !activePlan() ? null : liveDiff(plan.days);
	const inUseName = planLabel(activePlan(), ctx.threadId);
	// the plan in use is this conversation's previous version: the changes box says it all
	const previousInUse = Boolean(
		previous && book.settings.planId && previous.id === book.settings.planId,
	);
	const checks = (plan.rules ?? []).filter((r) => r.check).length;

	const putInUse = () => {
		const shownName =
			version && version.total > 1
				? `${plan.name}, version ${version.n}`
				: plan.name;
		const prev = applyPlan({
			...plan,
			version: version && version.total > 1 ? version.n : undefined,
			createdAt: Date.now(),
			updatedAt: Date.now(),
			threadId: ctx.threadId,
		});
		answerUi(ctx.threadId, ctx.msgId, ctx.itemId, {
			kind: "applied",
			planId: plan.id,
			prev,
			at: Date.now(),
		});
		// the button is replaced by the status: focus follows, so keyboards and screen readers are not
		// lost, and the status is moved up clear of the toast at the bottom
		requestAnimationFrame(() => {
			scrollWithin(status.current, 140);
			status.current?.focus({ preventScroll: true });
		});
		toast.success(`Now using “${shownName}”`, {
			id: "plan-switch",
			description: "Today, the logger and your targets follow it.",
			duration: 10000,
			action: {
				label: "Undo",
				onClick: () => {
					if (!undoPlan(plan.id, prev)) return planStays();
					const back = prev ? book.plans?.[prev] : null;
					toast(back ? `Back on ${planLabel(back)}` : "No plan in use", {
						id: "plan-undo",
						duration: 5000,
					});
					updateMessage(ctx.threadId, ctx.msgId, (m) => ({
						...m,
						ui: m.ui?.map((u) =>
							u.id === ctx.itemId ? { ...u, answer: undefined } : u,
						),
					}));
					requestAnimationFrame(() =>
						(useBtn.current ?? useBtnBottom.current)?.focus(),
					);
				},
			},
		});
	};
	const log = book.settings.planLog ?? [];
	const lastPick = log.map((x) => x.id).lastIndexOf(plan.id);
	const before = lastPick > 0 ? log[lastPick - 1] : undefined;
	const prevId = before ? before.id : applied?.prev;
	const prevPlan = prevId ? book.plans?.[prevId] : null;
	// null: there was no plan before this one
	const prevName = prevPlan ? planLabel(prevPlan, ctx.threadId) : null;
	const switchBack = () => {
		selectPlan(prevId ?? undefined);
		updateMessage(ctx.threadId, ctx.msgId, (m) => ({
			...m,
			ui: m.ui?.map((u) =>
				u.id === ctx.itemId ? { ...u, answer: undefined } : u,
			),
		}));
		toast(prevName ? `Back on ${prevName}` : "No plan in use", {
			id: "plan-undo",
			duration: 10000,
			action: {
				label: "Undo",
				onClick: () =>
					getBook().settings.planId === (prevId ?? undefined)
						? putInUse()
						: planStays(),
			},
		});
		requestAnimationFrame(() =>
			(useBtn.current ?? useBtnBottom.current)?.focus(),
		);
	};

	const vLabel =
		version && version.total > 1
			? `Version ${version.n} of ${version.total}`
			: null;
	const old = superseded && !inUse;
	if (old && !showOld)
		return (
			<ButtonBase
				ref={folded}
				type="button"
				onClick={() => {
					setShowOld(true);
					// focus lands on the card it opens, never on the page
					requestAnimationFrame(() => heading.current?.focus());
				}}
				aria-expanded={false}
				className="not-prose flex min-h-11 items-center gap-2 self-start rounded-xl px-3 text-left text-muted-foreground text-sm ring-1 ring-border hover:bg-muted"
			>
				<ClipboardCheckIcon className="size-4 shrink-0" aria-hidden="true" />
				<span>
					{vLabel ? `${vLabel}, replaced` : "Earlier version"} · {plan.name}
				</span>
				<ChevronDownIcon className="size-4 shrink-0" aria-hidden="true" />
			</ButtonBase>
		);

	// the decision sits at the top of the card (where the screen lands) and again at the end of it;
	// an earlier version only gets a quiet button
	const actions = (where: "top" | "bottom") => (
		<div
			className={cn(
				"grid gap-2",
				ctx.live && !old && isBase ? "grid-cols-2" : "grid-cols-1",
				where === "top" && "-mx-1",
			)}
		>
			{ctx.live && !old && isBase ? (
				<Button
					variant="outline"
					onClick={() => prefill("Change the plan: ")}
					disabled={ctx.busy}
					className="h-11 px-3"
				>
					<PencilLineIcon data-icon="inline-start" />
					Ask for changes
				</Button>
			) : null}
			<Button
				ref={where === "top" ? useBtn : useBtnBottom}
				variant={old ? "outline" : "default"}
				onClick={putInUse}
				disabled={ctx.busy}
				className="h-11 px-3"
			>
				<CheckIcon data-icon="inline-start" />
				{old
					? `Use ${version ? `version ${version.n}` : "this version"} instead`
					: usingVersion && version
						? `Use version ${version.n}`
						: applied
							? "Use this version"
							: "Use this plan"}
			</Button>
		</div>
	);

	// the plan in use says so at the top of its card, where the decision sits on the others
	// the plan in use: its status on one line, then the two next steps side by side, then the undo
	const inUseRow = (
		<div className="flex flex-col gap-2">
			<div ref={status} tabIndex={-1} className="outline-none">
				<Answered>This is your plan now</Answered>
			</div>
			<div className={cn("grid gap-2", isBase ? "grid-cols-2" : "grid-cols-1")}>
				<ButtonLink variant="outline" className="h-11 px-3" to="/plan">
					Open the plan
				</ButtonLink>
				{isBase ? (
					<Button
						variant="outline"
						className="h-11 px-3"
						onClick={() => prefill("Change the plan: ")}
					>
						<PencilLineIcon data-icon="inline-start" />
						Ask for changes
					</Button>
				) : null}
			</div>
			{applied ? (
				<Button
					variant="ghost"
					// the name can be long: it wraps instead of running off the screen
					className="h-auto min-h-11 justify-start whitespace-normal px-2 py-2 text-left"
					onClick={switchBack}
				>
					<Undo2Icon data-icon="inline-start" />
					{prevName ? `Back to ${prevName}` : "Stop using this plan"}
				</Button>
			) : null}
		</div>
	);

	const toggleDay = (id: string) =>
		setOpenDays((s) => {
			const n = new Set(s);
			if (n.has(id)) n.delete(id);
			else n.add(id);
			return n;
		});
	const allOpen = openDays.size === plan.days.length;

	return (
		<Card
			label={old ? "Earlier version of the plan" : "Proposed plan"}
			title={plan.name}
			sub={plan.summary}
		>
			<span ref={top} aria-hidden="true" className="-mt-3 block h-0" />
			{plan.goal || plan.priority?.length ? (
				<p className="-mt-1 flex flex-wrap gap-1.5 text-xs">
					{plan.goal ? (
						<span className="rounded-full bg-primary-soft px-2 py-0.5 font-medium text-primary-strong">
							Goal: {GOAL_LABEL[plan.goal]}
						</span>
					) : null}
					{plan.priority?.length ? (
						<span className="rounded-full bg-muted px-2 py-0.5 font-medium">
							Priority: {plan.priority.map((m) => MUSCLE_LABEL[m]).join(", ")}
						</span>
					) : null}
				</p>
			) : null}
			{old ? (
				<div className="-mt-1 flex items-center justify-between gap-2 rounded-lg bg-muted px-2.5 py-1.5 text-xs">
					<p ref={heading} tabIndex={-1} className="font-medium outline-none">
						{vLabel
							? `${vLabel}: replaced by a newer version below`
							: "Replaced by a newer version below"}
					</p>
					<ButtonBase
						type="button"
						aria-expanded={true}
						onClick={() => {
							setShowOld(false);
							// back to the folded version's button, never to the top of the page
							requestAnimationFrame(() => folded.current?.focus());
						}}
						className="min-h-9 shrink-0 rounded-md px-2 text-link pointer-coarse:min-h-11"
					>
						Fold{version ? ` version ${version.n}` : ""}
					</ButtonBase>
				</div>
			) : vLabel ? (
				<p className="-mt-2 text-muted-foreground text-xs">
					{vLabel}
					{!inUse && usingVersion
						? ` · you are using version ${usingVersion}; changes asked here start from it`
						: ""}
				</p>
			) : null}
			<div className="flex flex-wrap gap-1.5 text-xs">
				<span className="rounded-full bg-muted px-2 py-1">
					{plan.days.length} day{plan.days.length === 1 ? "" : "s"} a week
				</span>
				{sets.map((m) => (
					<span
						key={m}
						className="rounded-full bg-muted px-2 py-1 tabular-nums"
					>
						{MUSCLE_LABEL[m]} {block.planned[m]}
					</span>
				))}
				<span className="px-1 py-1 text-muted-foreground">
					hard sets a week
				</span>
			</div>

			{since || block.requested?.length ? (
				<SinceBox
					requested={block.requested}
					lines={since?.lines ?? []}
					wording={since?.wording ?? []}
				/>
			) : null}

			{!inUse &&
			diff &&
			(diff.added.length ||
				diff.removed.length ||
				diff.sets.length ||
				diff.days[0] !== diff.days[1]) ? (
				<details
					className="group rounded-xl bg-muted/60 px-3 py-2.5 text-xs"
					open={!since || !previousInUse}
				>
					<summary className="flex min-h-6 cursor-pointer list-none items-center justify-between font-semibold">
						Compared with “{inUseName}”, in use now
						<ChevronDownIcon
							className="size-4 transition-transform group-open:rotate-180"
							aria-hidden="true"
						/>
					</summary>
					<div className="mt-2 flex flex-col gap-2 leading-snug">
						{diff.days[0] !== diff.days[1] ? (
							<p>
								Training days a week:&nbsp;
								<Delta from={diff.days[0]} to={diff.days[1]} />
							</p>
						) : null}
						{diff.sets.length ? (
							<div>
								<p className="mb-1 text-muted-foreground">Hard sets a week</p>
								<ul className="grid grid-cols-2 gap-x-3 gap-y-0.5">
									{[...diff.sets]
										.sort(
											(a, b) =>
												Math.abs(b.to - b.from) / Math.max(b.from, 1) -
												Math.abs(a.to - a.from) / Math.max(a.from, 1),
										)
										.map((x) => (
											<li key={x.muscle} className="flex justify-between gap-2">
												{MUSCLE_LABEL[x.muscle]}{" "}
												<Delta from={x.from} to={x.to} />
											</li>
										))}
								</ul>
							</div>
						) : null}
						{diff.removed.length ? (
							<details className="group/d">
								<summary className="cursor-pointer list-none">
									<span className="text-muted-foreground">
										Dropped ({diff.removed.length}){" "}
									</span>
									<span className="text-link group-open/d:hidden">show</span>
								</summary>
								<p className="mt-0.5">{diff.removed.join(", ")}</p>
							</details>
						) : null}
						{diff.added.length ? (
							<p>
								<span className="text-muted-foreground">New: </span>
								{diff.added.join(", ")}
							</p>
						) : null}
					</div>
				</details>
			) : !inUse && block.changes.length && !block.diff ? (
				<ul className="flex flex-col gap-0.5 rounded-xl bg-muted/60 px-3 py-2.5 text-muted-foreground text-xs leading-snug">
					{block.changes.map((c) => (
						<li key={c}>{c}</li>
					))}
				</ul>
			) : null}

			{inUse ? inUseRow : actions("top")}
			{!inUse && checks ? (
				<ButtonBase
					type="button"
					onClick={() => {
						scrollWithin(rulesRef.current, 96);
						rulesHeading.current?.focus({ preventScroll: true });
					}}
					className="-mt-1 inline-flex min-h-9 items-center gap-1.5 self-start rounded-lg px-1 text-xs pointer-coarse:min-h-11"
				>
					<CircleAlertIcon
						className="size-3.5 text-warning"
						aria-hidden="true"
					/>
					<span className="text-link">
						{checks} rule check{checks === 1 ? "" : "s"} to look at
					</span>
				</ButtonBase>
			) : null}

			<div className="flex items-center justify-between">
				<p className="font-semibold text-sm">The week</p>
				<ButtonBase
					type="button"
					onClick={() =>
						setOpenDays(
							allOpen ? new Set() : new Set(plan.days.map((d) => d.id)),
						)
					}
					className="min-h-9 rounded-md px-2 text-link text-xs pointer-coarse:min-h-11"
				>
					{allOpen ? "Fold all days" : "Open all days"}
				</ButtonBase>
			</div>
			<div className="-mt-1 flex flex-col gap-2">
				{plan.days.map((d) => {
					const dayOpen = openDays.has(d.id);
					const nSets = d.exercises.reduce((n, e) => n + e.sets, 0);
					const touched = d.exercises.filter((e) =>
						since?.marks.has(`${d.id}:${e.key}`),
					).length;
					const panel = `${uid}-${d.id}`;
					return (
						<div key={d.id} className="rounded-xl ring-1 ring-border">
							<h4>
								<ButtonBase
									type="button"
									aria-expanded={dayOpen}
									aria-controls={dayOpen ? panel : undefined}
									onClick={() => toggleDay(d.id)}
									className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted"
								>
									<span className="flex min-w-0 flex-1 flex-col">
										<span className="font-semibold text-sm">
											<span className="text-muted-foreground">
												{WD[d.weekday]} ·{" "}
											</span>
											{d.name}
										</span>
										<span className="text-muted-foreground text-xs">
											{d.focus} · {d.exercises.length} exercises, {nSets} sets
										</span>
									</span>
									{touched && !inUse ? (
										<span className="shrink-0 rounded-full bg-primary-soft px-2 py-0.5 font-semibold text-[11px] text-primary-strong">
											{touched} changed
										</span>
									) : null}
									<ChevronDownIcon
										className={cn(
											"size-4 shrink-0 text-muted-foreground transition-transform",
											dayOpen && "rotate-180",
										)}
										aria-hidden="true"
									/>
								</ButtonBase>
							</h4>
							{dayOpen ? (
								<ol
									id={panel}
									className="flex flex-col divide-y divide-border border-border border-t"
								>
									{d.exercises.map((e) => {
										const k = `${d.id}:${e.key}`;
										const isOpen = open === k;
										const mark = since?.marks.get(k);
										const rowPanel = `${uid}-${k}`;
										return (
											<li key={e.key}>
												<ButtonBase
													type="button"
													aria-expanded={isOpen}
													aria-controls={isOpen ? rowPanel : undefined}
													onClick={() => setOpen(isOpen ? null : k)}
													className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted"
												>
													<span className="flex min-w-0 flex-1 flex-col">
														<span className="flex flex-wrap items-center gap-x-2 font-medium text-sm leading-snug">
															{e.name}
															{mark ? (
																<span className="rounded-full bg-primary-soft px-1.5 font-semibold text-[10px] text-primary-strong uppercase tracking-wide">
																	{mark}
																</span>
															) : null}
														</span>
														<span className="text-muted-foreground text-xs">
															{e.effort} · rest {restText(e.rest)}
														</span>
													</span>
													<span className="shrink-0 text-right text-sm tabular-nums">
														{e.sets} × {e.repMin}–{e.repMax}
														{e.unit === "secs" ? " s" : ""}
													</span>
													<ChevronDownIcon
														className={cn(
															"size-4 shrink-0 text-muted-foreground transition-transform",
															isOpen && "rotate-180",
														)}
														aria-hidden="true"
													/>
												</ButtonBase>
												{isOpen ? (
													<div
														id={rowPanel}
														className="flex flex-col gap-2 px-3 pb-3 text-sm"
													>
														<p className="leading-snug">{e.cue}</p>
														<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
															<dt className="text-muted-foreground">
																Progression
															</dt>
															<dd>{PROG[e.progression]}</dd>
															<dt className="text-muted-foreground">Muscles</dt>
															<dd>
																{e.muscles
																	.map((m) => MUSCLE_LABEL[m])
																	.join(", ")}
															</dd>
															<dt className="text-muted-foreground">
																If taken
															</dt>
															<dd>{e.alt.name}</dd>
														</dl>
														{held && e.why ? <Moment refv={e.why} /> : null}
														{ctx.live && !inUse ? (
															<Button
																variant="outline"
																className="h-10 self-start pointer-coarse:h-11"
																onClick={() =>
																	prefill(`For ${e.name} on ${d.name}: `)
																}
															>
																<PencilLineIcon data-icon="inline-start" />
																Change this exercise
															</Button>
														) : null}
													</div>
												) : null}
											</li>
										);
									})}
								</ol>
							) : null}
						</div>
					);
				})}
			</div>

			{plan.rules?.length ? (
				<div ref={rulesRef} className="flex flex-col gap-1.5">
					<h3
						ref={rulesHeading}
						tabIndex={-1}
						className="font-semibold text-sm outline-none"
					>
						Rules
					</h3>
					<ul className="flex flex-col gap-2 text-xs leading-snug">
						{plan.rules.map((r) => (
							<li key={r.title} className="flex flex-col gap-1">
								<span>
									<span className="font-medium text-foreground">
										{r.title}.
									</span>{" "}
									<span className="text-muted-foreground">{r.body}</span>
								</span>
								{r.check ? (
									<span className="inline-flex items-start gap-1.5 self-start rounded-lg bg-warning/10 px-2 py-1 font-medium text-foreground">
										<CircleAlertIcon
											className="mt-0.5 size-3.5 shrink-0 text-warning"
											aria-hidden="true"
										/>
										{r.check}
									</span>
								) : null}
								{r.check && isBase ? (
									<ButtonBase
										type="button"
										onClick={() =>
											prefill(
												`Change the plan to fix this: ${(r.check ?? "").replace(/^This plan:\s*/, "")} `,
											)
										}
										aria-label={`Ask to fix: ${r.title}`}
										className="min-h-11 self-start text-link"
									>
										Ask to fix this
									</ButtonBase>
								) : null}
								{held && r.ref ? (
									<>
										<ButtonBase
											type="button"
											aria-expanded={rule === r.title}
											aria-label={`${r.title}: the source`}
											onClick={() =>
												setRule((x) => (x === r.title ? null : r.title))
											}
											className="-ml-1 inline-flex min-h-10 items-center gap-1 self-start rounded-md px-1 text-link pointer-coarse:min-h-11"
										>
											<PlayIcon className="size-3.5" aria-hidden="true" />
											Source
										</ButtonBase>
										{rule === r.title ? <Moment refv={r.ref} /> : null}
									</>
								) : null}
							</li>
						))}
					</ul>
				</div>
			) : null}

			{!inUse && (openDays.size || !(since || block.requested?.length))
				? // a first version is decided after its days; with a day open the top row is far away
					actions("bottom")
				: null}
		</Card>
	);
}
