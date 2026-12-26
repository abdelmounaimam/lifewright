// A goal's detail (GoalDetailSheet: where it stands, what it needs, its milestones, Edit, Archive),
// and the form to add or edit one (GoalSheet: setGoal; archiveGoal from the detail). Progress comes from a pocket's
// balance when one is linked, else from an amount set aside by hand.

import { dayIn } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { Spinner } from "@lifewright/ui/spinner";
import { Textarea } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import { CheckIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import type {
	AccountRow,
	Goal,
	GoalKind,
	GoalStatus,
	StatusLevel,
} from "#/finance/contract";
import { actions } from "#/lib/actions";
import { amountSource, figureParts } from "#/lib/amounts";
import { daysBetween, type MoneyFormat, plural } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

import {
	fieldClass,
	invalidProps,
	MoneyInput,
	NativeSelect,
	useFieldErrors,
} from "../form";
import { FormField, ResponsiveSheet, SheetActions } from "../sheet";
import { Figure, Meter, Money, Row, STATUS } from "../ui";

/** A full bleed list in a sheet (rows padded like the sheet): separators start at the sheet's padding,
 *  20 px (the RowList's inset) and 24 on desktop. */
export const SHEET_BLEED = "-mx-5 lg:-mx-6 lg:[&>*+*]:before:left-6";
/** The same with a 36 px tile before the text: 68 px (padding, tile, gap), 72 on desktop. */
export const SHEET_BLEED_TILE = "-mx-5 lg:-mx-6 lg:[&>*+*]:before:left-[72px]";

const KINDS: { value: GoalKind; label: string }[] = [
	{ value: "emergency", label: "Emergency fund" },
	{ value: "purchase", label: "Planned purchase" },
	{ value: "provision", label: "Provision (tax, travel)" },
	{ value: "project", label: "Big project" },
	{ value: "custom", label: "Something else" },
];

/** The form's fields as typed, to tell a half edited form (`dirty`) from the one it opened on. */
const snapshot = (f: Record<string, string>) => JSON.stringify(f);

/**
 * The goal form (new or edit): its title, body, footer and whether it has unsaved changes, so the same
 * form fills its own sheet (a new goal) or swaps in place inside a goal's detail (Edit). `onDone` runs
 * after a save.
 */
function useGoalForm({
	open,
	goal,
	accounts,
	onDone,
}: {
	open: boolean;
	goal: Goal | null;
	accounts: AccountRow[];
	onDone: (savedId: string) => void;
}) {
	const id = useId();
	const { centsToInput, parseAmount } = useFormat();
	const { run, busy } = useWrite();
	const [name, setName] = useState("");
	const [kind, setKind] = useState<GoalKind>("purchase");
	const [target, setTarget] = useState("");
	const [day, setDay] = useState("");
	const [accountId, setAccountId] = useState("");
	const [manual, setManual] = useState("");
	const [activeFrom, setActiveFrom] = useState("");
	const [note, setNote] = useState("");
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"name" | "target" | "manual"
	>();
	const [initial, setInitial] = useState("");
	const fields = {
		name,
		kind,
		target,
		day,
		accountId,
		manual,
		activeFrom,
		note,
	};

	// filled once each time the form opens (a save refreshing `goal` behind it does not reset it)
	useEffect(() => {
		if (!open) return;
		const f = {
			name: goal?.name ?? "",
			kind: goal?.kind === "debt" ? "custom" : (goal?.kind ?? "purchase"),
			target: centsToInput(goal?.targetCents),
			day: goal?.targetDay ?? "",
			accountId: goal?.accountId ?? "",
			manual: centsToInput(goal?.manualCents ?? 0),
			activeFrom: goal?.activeFrom ?? "",
			note: goal?.note ?? "",
		};
		setName(f.name);
		setKind(f.kind);
		setTarget(f.target);
		setDay(f.day);
		setAccountId(f.accountId);
		setManual(f.manual);
		setActiveFrom(f.activeFrom);
		setNote(f.note);
		setInitial(snapshot(f));
		reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- `goal` is read when the form opens
	}, [open, goal?.id, reset]);
	const dirty = open && initial !== "" && snapshot(fields) !== initial;

	const pockets = accounts.filter((a) => a.role !== "main");

	const submit = async () => {
		const targetCents = parseAmount(target);
		const manualCents = accountId ? 0 : parseAmount(manual || "0");
		if (
			!check({
				name: !name.trim() && "Give the goal a name.",
				target: !targetCents && "Type the amount to reach, like 3000.",
				manual: manualCents === null && "Type an amount, like 250, or 0.",
			})
		)
			return;
		if (!targetCents) return;
		const r = await run(
			() =>
				actions.setGoal({
					...(goal ? { id: goal.id, priority: goal.priority } : {}),
					name: name.trim(),
					kind,
					targetCents,
					targetDay: day || null,
					accountId: accountId || null,
					manualCents: manualCents ?? 0,
					activeFrom: activeFrom || null,
					note: note.trim() || null,
				}),
			{ success: goal ? "Goal saved" : "Goal added" },
		);
		if (r) onDone(r.id);
	};

	// no secondary: the sheet's "‹ goal" (an edit) or its X (a new goal) is the way out without saving
	const footer = (
		<SheetActions
			primary={
				<Button
					size="lg"
					className="h-11"
					// an edit saves only once something changed
					disabled={busy || (goal ? !dirty : false)}
					data-agent-confirm={
						goal ? "Saves the goal's new amounts" : "Adds a savings goal"
					}
					onClick={() => void submit()}
				>
					{busy ? <Spinner data-icon="inline-start" /> : null}
					{goal ? "Save" : "Add goal"}
				</Button>
			}
		/>
	);

	const body = (
		<form
			ref={formRef}
			noValidate
			className="flex flex-col gap-5"
			onSubmit={(e) => {
				e.preventDefault();
				void submit();
			}}
		>
			<FormField label="Name" htmlFor={`${id}-name`} error={errors.name}>
				<InputBase
					id={`${id}-name`}
					value={name}
					onChange={(e) => {
						setName(e.target.value);
						clear("name");
					}}
					{...invalidProps(`${id}-name`, errors.name)}
					placeholder="Coffee machine"
					className={fieldClass}
				/>
			</FormField>
			{/* the amount is the subject of the form: the large field, on its own line */}
			<FormField
				label="Amount to reach"
				htmlFor={`${id}-target`}
				error={errors.target}
			>
				<MoneyInput
					id={`${id}-target`}
					value={target}
					onChange={(v) => {
						setTarget(v);
						clear("target");
					}}
					large
					invalid={Boolean(errors.target)}
				/>
			</FormField>
			{/* each on its own line: "Emergency fund" never truncates in a half width select */}
			<FormField label="Kind" htmlFor={`${id}-kind`}>
				<NativeSelect
					id={`${id}-kind`}
					value={kind}
					onChange={(v) => setKind(v as GoalKind)}
				>
					{KINDS.map((k) => (
						<option key={k.value} value={k.value}>
							{k.label}
						</option>
					))}
				</NativeSelect>
			</FormField>
			<FormField label="By" htmlFor={`${id}-day`}>
				<InputBase
					id={`${id}-day`}
					type="date"
					value={day}
					onChange={(e) => setDay(e.target.value)}
					className={fieldClass}
				/>
			</FormField>
			<FormField
				label="Progress from"
				htmlFor={`${id}-acc`}
				hint="A pocket’s balance counts on its own. Without one, say how much is already set aside."
			>
				<NativeSelect
					id={`${id}-acc`}
					value={accountId}
					onChange={setAccountId}
				>
					<option value="">Set aside by hand</option>
					{pockets.map((a) => (
						<option key={a.id} value={a.id}>
							{a.name}
						</option>
					))}
				</NativeSelect>
			</FormField>
			{!accountId ? (
				<FormField
					label="Already set aside"
					htmlFor={`${id}-manual`}
					error={errors.manual}
				>
					<MoneyInput
						id={`${id}-manual`}
						value={manual}
						onChange={(v) => {
							setManual(v);
							clear("manual");
						}}
						invalid={Boolean(errors.manual)}
					/>
				</FormField>
			) : null}
			<FormField
				label="Starts on"
				htmlFor={`${id}-from`}
				hint="Optional: before this date the goal waits, with nothing to do."
			>
				<InputBase
					id={`${id}-from`}
					type="date"
					value={activeFrom}
					onChange={(e) => setActiveFrom(e.target.value)}
					className={fieldClass}
				/>
			</FormField>
			<FormField label="Note" htmlFor={`${id}-note`}>
				<Textarea
					id={`${id}-note`}
					value={note}
					onChange={(e) => setNote(e.target.value)}
					rows={2}
					className="min-h-16 rounded-xl text-base lg:text-body"
				/>
			</FormField>
			<ButtonBase type="submit" hidden />
		</form>
	);

	return { title: goal ? "Edit goal" : "New goal", body, footer, dirty };
}

/** A new goal, in its own sheet (an edit swaps in place inside the goal's detail). */
export function GoalSheet({
	open,
	onOpenChange,
	accounts,
	onAdded,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	accounts: AccountRow[];
	/** the new goal was saved: the screen shows where it landed */
	onAdded?: (id: string) => void;
}) {
	const form = useGoalForm({
		open,
		goal: null,
		accounts,
		onDone: (savedId) => {
			onOpenChange(false);
			onAdded?.(savedId);
		},
	});
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={form.title}
			footer={form.footer}
			dirty={form.dirty}
		>
			{form.body}
		</ResponsiveSheet>
	);
}

const KIND_LABEL: Record<string, string> = {
	emergency: "Emergency fund",
	debt: "Debt",
	purchase: "Planned purchase",
	provision: "Provision",
	project: "Big project",
	custom: "Goal",
};

/** "29 Jan" within the months ahead, "29 Jan 2028" further out. */
const shortDay = (day: string, today: string, f: MoneyFormat) =>
	f.formatDay(day, daysBetween(today, day) > 300);

/** "5 days", "4 weeks", "3 months": how far a date runs past another. */
function howLate(days: number) {
	if (days < 14) return plural(days, "day");
	if (days < 63) return plural(Math.round(days / 7), "week");
	return plural(Math.round(days / 30.4), "month");
}

/** Where a goal gets to, in one line: the date at this pace, what it needs, or "Reached". */
export function goalPace(g: GoalStatus, today: string, f: MoneyFormat) {
	if (g.progress >= 1) return "Reached";
	// one wording for every projection (the emergency fund's comes from the plan's transfers, the
	// others from the last 3 months); past the target date it says by how much
	if (g.projectedDay) {
		const target = g.goal.targetDay;
		const late = target ? daysBetween(target, g.projectedDay) : 0;
		return late > 0
			? `At this pace ${shortDay(g.projectedDay, today, f)}, ${howLate(late)} past the date`
			: `At this pace ${shortDay(g.projectedDay, today, f)}`;
	}
	if (!g.active) return "Not started";
	// a date and no pace yet: what it takes says more than "no pace" (the engine's words: "£80 by Mon
	// 30 Nov" when the date is this month)
	if (g.neededPerMonthCents !== null && g.neededPerMonthCents > 0)
		return g.neededText
			? `Needs ${g.neededText}`
			: `Needs ${f.whole(g.neededPerMonthCents)} a month${g.goal.kind === "emergency" ? " on top of the plan" : ""}`;
	return "No pace yet";
}

/** "Late · at this pace 29 Jan, 4 weeks past the date": a dot and the status word (`word`, else the
 *  status's own label), then the pace, no pill. */
export function StatusLine({
	status,
	word,
	children,
}: {
	status: StatusLevel | null;
	/** the word the row uses for the same status ("Late", "Behind") */
	word?: string;
	children: React.ReactNode;
}) {
	return (
		<p className="text-pretty text-meta text-muted-foreground">
			{status ? (
				<>
					<span
						className={cn(
							"inline-flex items-center gap-1.5 font-medium",
							STATUS[status].text,
						)}
					>
						<span
							aria-hidden="true"
							className={cn("size-2 rounded-full", STATUS[status].fill)}
						/>
						{word ?? STATUS[status].label}
					</span>
					{" · "}
				</>
			) : null}
			{children}
		</p>
	);
}

/**
 * What a goal still needs, as a row ("Extra a month · £30", or "Extra by Mon 30 Nov · £80") with the
 * rest of the engine's words under it ("on top of the plan's transfers", "from January 2027"). "To reach
 * it on time" goes: the row says it. Any other wording stays one line, as the engine wrote it.
 */
function NeededRow({ g }: { g: GoalStatus }) {
	const format = useFormat();
	const text = (g.neededText ?? "").replace(/[\s  ]+/gu, " ");
	const m = new RegExp(
		`^${amountSource(format)} (a month|by [^,]+?)(?: (from \\S+ \\d{4}))?(?: (.+))?$`,
		"u",
	).exec(text);
	const cents = g.neededPerMonthCents;
	if (!m || cents === null)
		return (
			<div className="text-pretty py-2 text-body">
				<dt className="inline text-muted-foreground">Needs </dt>
				<dd className="inline">{g.neededText}</dd>
			</div>
		);
	const [, per, from, rest] = m;
	const note = [from, rest === "to reach it on time" ? undefined : rest]
		.filter(Boolean)
		.join(", ");
	return (
		<div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-1.5 text-body">
			<dt className="text-muted-foreground">Extra {per}</dt>
			<dd className="text-right">
				<Money cents={cents} whole className="font-medium" />
			</dd>
			{note ? (
				<dd className="col-span-2 text-pretty text-meta text-muted-foreground">
					{note}
				</dd>
			) : null}
		</div>
	);
}

/** "At this pace 29 Jan" after a status word reads "at this pace 29 Jan". */
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * A goal's detail, opened from its row: where it stands, what it needs, its milestones, Edit (footer)
 * and Archive (end of the body). Edit swaps the form in place inside the same sheet: "‹ goal" or a save
 * comes back to the detail; X, Esc, a swipe or the backdrop close the whole sheet (asking first when
 * the form has changes). An archive closes the sheet, with Undo in its toast.
 */
export function GoalDetailSheet({
	open,
	onOpenChange,
	g,
	accounts,
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	g: GoalStatus | null;
	accounts: AccountRow[];
}) {
	const [editing, setEditing] = useState(false);
	// a sheet opens on the detail, never on a form left open last time
	useEffect(() => {
		if (open) setEditing(false);
	}, [open]);
	const { run, busy } = useWrite();
	const format = useFormat();
	const { formatDay, percent, whole } = format;
	const today = dayIn(useViewer().timeZone);
	const form = useGoalForm({
		open: open && editing,
		goal: g?.goal ?? null,
		accounts,
		onDone: () => setEditing(false),
	});
	if (!g) return null;
	const goal = g.goal;
	const archive = async () => {
		const r = await run(() => actions.archiveGoal(goal.id).then(() => true), {
			success: `${goal.name} archived`,
			undo: () =>
				actions.setGoal({
					id: goal.id,
					kind: goal.kind,
					name: goal.name,
					targetCents: goal.targetCents,
					archived: false,
				}),
			undone: "Goal back",
		});
		if (r) onOpenChange(false);
	};
	if (editing)
		return (
			<ResponsiveSheet
				open={open}
				onOpenChange={onOpenChange}
				onBack={() => setEditing(false)}
				backLabel={goal.name}
				bodyKey="edit"
				dirty={form.dirty}
				title={form.title}
				footer={form.footer}
			>
				{form.body}
			</ResponsiveSheet>
		);
	const kind = KIND_LABEL[goal.kind] ?? "Goal";
	const enough =
		g.neededPerMonthCents !== null &&
		g.actualPerMonthCents >= g.neededPerMonthCents;
	const flagged =
		g.active && g.progress < 1 && (g.status === "watch" || g.status === "alert")
			? g.status
			: null;
	const pace = g.active
		? goalPace(g, today, format)
		: `Starts ${g.goal.activeFrom ? formatDay(g.goal.activeFrom, true) : "later"}, nothing to do before then`;
	// the milestone being worked on: the first one not reached yet
	const current = g.milestones?.findIndex((m) => !m.reached) ?? -1;
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={g.goal.name}
			// a goal named after its kind says it once
			description={kind === goal.name ? undefined : kind}
			bodyKey="detail"
		>
			<div className="flex flex-col gap-5">
				<div className="flex flex-col gap-3">
					{/* Edit is a secondary action, quiet beside the figure (as "Edit plan" on Month): it swaps
					    the form in place, so it is no footer button */}
					<div className="flex items-start justify-between gap-3">
						{g.currentCents > 0 ? (
							<Figure
								{...figureParts(whole(g.currentCents), format)}
								suffix={
									<>
										of <Money cents={g.goal.targetCents} whole />
									</>
								}
							/>
						) : (
							<p className="flex flex-wrap items-baseline gap-x-1.5">
								<span className="font-semibold text-title">Not started</span>
								<span className="text-body text-muted-foreground">
									· <Money cents={g.goal.targetCents} whole /> to reach
								</span>
							</p>
						)}
						<Button
							variant="quiet"
							size="sm"
							className="-mr-2.5 shrink-0 pointer-coarse:-mr-3.5"
							onClick={() => setEditing(true)}
						>
							Edit goal
						</Button>
					</div>
					{/* a data series: the fill is the data colour (Meter has no data tone, so its fill is
					    recoloured here); the status is the line under it, a dot and a word */}
					<Meter
						size="hero"
						value={g.progress}
						status={g.active ? "good" : "neutral"}
						label={`${g.goal.name}: ${percent(g.progress)} reached`}
						className={g.active ? "[&>div>div:first-child]:bg-data" : undefined}
					/>
					<StatusLine status={flagged} word="Late">
						{flagged ? lower(pace) : pace}
					</StatusLine>
				</div>

				{g.active ? (
					<dl className="flex flex-col divide-y divide-border">
						{g.neededText ? (
							<NeededRow g={g} />
						) : (
							<Row label="Extra a month">
								{g.neededPerMonthCents === null ? (
									<span className="font-medium">None</span>
								) : (
									<Money
										cents={g.neededPerMonthCents}
										whole
										className="font-medium"
									/>
								)}
							</Row>
						)}
						{/* an emergency level counts the plan's transfers, so the last 3 months' pace is not
						    set against what it still needs */}
						{g.goal.kind === "emergency" ? null : (
							<Row label="Going in a month (average)">
								{g.actualPerMonthCents === 0 ? (
									<span className="font-medium">Nothing yet</span>
								) : (
									<Money
										cents={g.actualPerMonthCents}
										whole
										className={cn(
											"font-medium",
											g.neededPerMonthCents !== null &&
												!enough &&
												"text-caution",
										)}
									/>
								)}
							</Row>
						)}
						{g.goal.targetDay ? (
							<Row label="Target date">{formatDay(g.goal.targetDay, true)}</Row>
						) : null}
					</dl>
				) : null}

				{g.active && g.milestones?.length ? (
					<section className="flex flex-col gap-1">
						<h3 className="font-medium text-meta text-muted-foreground">
							Milestones
						</h3>
						<dl className="flex flex-col divide-y divide-border">
							{g.milestones.map((m, i) => {
								const now = i === current;
								// the milestone this goal stands for is not named twice
								const label =
									m.label.trim().toLowerCase() ===
									g.goal.name.trim().toLowerCase()
										? "This goal"
										: m.label;
								return (
									<Row
										key={m.label}
										className={cn(now && "text-foreground")}
										label={
											<span
												className={cn(
													"flex items-center gap-2",
													now && "font-medium text-foreground",
												)}
											>
												{m.reached ? (
													<CheckIcon
														className="size-4 text-positive"
														aria-label="Reached"
													/>
												) : (
													<span
														aria-hidden="true"
														className={cn(
															"mx-1 size-2 rounded-full",
															now ? "bg-data" : "bg-foreground/15",
														)}
													/>
												)}
												{label}
												{now && label !== "This goal" ? (
													<span className="font-normal text-caption text-muted-foreground">
														next
													</span>
												) : null}
											</span>
										}
									>
										<Money
											cents={m.cents}
											whole
											className={now ? "font-medium" : "text-muted-foreground"}
										/>
									</Row>
								);
							})}
						</dl>
					</section>
				) : null}

				{/* destructive, at the end of the detail (never in the footer); Undo is in its toast */}
				<Button
					variant="quiet"
					size="sm"
					className="-ml-2.5 self-start text-destructive hover:bg-destructive/10 active:bg-destructive/15 pointer-coarse:-ml-3.5 dark:text-destructive"
					disabled={busy}
					data-agent-confirm="Archives this goal"
					onClick={() => void archive()}
				>
					Archive goal
				</Button>
			</div>
		</ResponsiveSheet>
	);
}
