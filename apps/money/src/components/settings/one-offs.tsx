// Expected one-offs and manual entries, in the Bank tab. Each list shows its next three rows and the
// rest behind "All 7 ›"; a numbered series ("Evening course (1/3)" to "(3/3)") reads as one
// row. A row opens its sheet: the details, and Delete (with Undo) at the end. "All" and an item share
// one sheet (the item swaps in, "‹ All" goes back). Adding is the card's "Add".

import { dayIn } from "@lifewright/app/dates";
import { RowList, RowTile, useViewer, useWrite } from "@lifewright/app/screen";
import { SettingsCard, SettingsRow } from "@lifewright/app/settings";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { Segmented } from "@lifewright/ui/segmented";
import { SwitchControl } from "@lifewright/ui/switch";
import {
	ArrowDownLeftIcon,
	ArrowUpRightIcon,
	BanknoteIcon,
	ChevronRightIcon,
	CoinsIcon,
	HandshakeIcon,
	type LucideIcon,
	ShoppingBagIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";

import {
	EnvelopeSelect,
	fieldClass,
	invalidProps,
	MoneyInput,
	NativeSelect,
	useFieldErrors,
} from "#/components/finance/form";
import {
	FormField,
	ResponsiveSheet,
	SheetActions,
} from "#/components/finance/sheet";
import { Figure, Row, Well } from "#/components/finance/ui";
import type {
	EnvelopeId,
	ExpectedEvent,
	ManualEntry,
	ManualKind,
} from "#/finance/contract";
import { actions } from "#/lib/actions";
import { figureParts } from "#/lib/amounts";
import { envelopeLabel } from "#/lib/categories";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { MoreRow } from "./parts";

/** How many rows a list shows before "All N ›". */
const FOLD = 3;

/** "Add" on the right of a list's title. */
function AddButton({ onClick, label }: { onClick: () => void; label: string }) {
	return (
		<Button variant="quiet" size="sm" aria-label={label} onClick={onClick}>
			Add
		</Button>
	);
}

/** Delete, at the end of an item's sheet body: red text, no fill, aligned to the text edge. */
function DeleteButton({
	onClick,
	disabled,
	children = "Delete",
	confirm,
}: {
	onClick: () => void;
	/** what deleting does, for the agent bridge's confirmation */
	confirm: string;
	disabled?: boolean;
	children?: React.ReactNode;
}) {
	return (
		<Button
			variant="quiet"
			size="lg"
			className="-ml-3 h-11 self-start px-3 text-destructive hover:bg-destructive/8 active:bg-destructive/10 dark:text-destructive"
			disabled={disabled}
			data-agent-confirm={confirm}
			onClick={onClick}
		>
			{children}
		</Button>
	);
}

/** A row inside a sheet's list: its tile, the whole row opens the item, a chevron at the end. */
function SheetRow({
	icon,
	label,
	detail,
	onClick,
}: {
	icon: LucideIcon;
	label: React.ReactNode;
	detail: React.ReactNode;
	onClick: () => void;
}) {
	return (
		<li>
			<ButtonBase
				type="button"
				onClick={onClick}
				className="pressable -mx-5 flex min-h-14 w-[calc(100%+2.5rem)] items-center gap-3 px-5 py-3 text-left outline-none focus-visible:bg-muted lg:-mx-6 lg:w-[calc(100%+3rem)] lg:px-6"
			>
				<RowTile icon={icon} />
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="text-body">{label}</span>
					<span className="text-meta text-muted-foreground">{detail}</span>
				</span>
				<ChevronRightIcon
					className="size-4 shrink-0 text-subtle-foreground"
					aria-hidden="true"
				/>
			</ButtonBase>
		</li>
	);
}

/** Keeps the last item while its sheet slides away. */
function useLast<T>(value: T | null) {
	const [last, setLast] = useState(value);
	useEffect(() => {
		if (value) setLast(value);
	}, [value]);
	return value ?? last;
}

// ------------------------------------------------------------------ expected one-offs

/** One row of the list: a one-off, or a numbered series of them. */
interface ExpectedGroup {
	key: string;
	label: string;
	direction: "in" | "out";
	items: ExpectedEvent[];
}

const SERIES = /^(.*\S)\s*\((\d+)\s*\/\s*(\d+)\)$/;

/** Upcoming first, by date; a numbered series ("… (1/3)" to "… (3/3)", same direction) in one row. */
export function groupExpected(list: ExpectedEvent[]): ExpectedGroup[] {
	const sorted = [...list].sort(
		(a, b) =>
			Number(Boolean(a.matchedTxId)) - Number(Boolean(b.matchedTxId)) ||
			a.day.localeCompare(b.day),
	);
	const groups = new Map<string, ExpectedGroup>();
	for (const e of sorted) {
		const m = SERIES.exec(e.label);
		const key = m ? `${e.direction}|${m[1]}|${m[3]}` : e.id;
		const g = groups.get(key);
		if (g) g.items.push(e);
		else
			groups.set(key, {
				key,
				label: m ? m[1] : e.label,
				direction: e.direction,
				items: [e],
			});
	}
	// a series with one part left reads as that part
	return [...groups.values()].map((g) =>
		g.items.length === 1 ? { ...g, label: g.items[0].label } : g,
	);
}

const directionIcon = (d: "in" | "out") =>
	d === "in" ? ArrowDownLeftIcon : ArrowUpRightIcon;

const signedCents = (e: ExpectedEvent) =>
	e.direction === "in" ? e.amountCents : -e.amountCents;

/** "−£350 · 26 Nov 2026", or "4 × −£225 · from 25 Sep 2027" for a series. */
function GroupDetail({ g }: { g: ExpectedGroup }) {
	const { money, formatDay } = useFormat();
	const first = g.items[0];
	const arrived = g.items.every((e) => e.matchedTxId);
	if (g.items.length === 1)
		return (
			<>
				<span className="amount">
					{money(signedCents(first), { signed: true, cents: false })}
				</span>{" "}
				· {formatDay(first.day, true)}
				{arrived ? " · arrived" : ""}
			</>
		);
	const same = g.items.every((e) => e.amountCents === first.amountCents);
	const total = g.items.reduce((s, e) => s + signedCents(e), 0);
	return (
		<>
			<span className="amount">
				{same
					? `${g.items.length} × ${money(signedCents(first), { signed: true, cents: false })}`
					: money(total, { signed: true, cents: false })}
			</span>{" "}
			· from {formatDay(first.day, true)}
		</>
	);
}

/** What a list's sheet shows: the whole list, or one item (opened from the card or from the list). */
type ListSheet =
	| { view: "all" }
	| { view: "item"; key: string; fromAll: boolean };

/**
 * One sheet per list: the whole list, or one item. An item opened from the list swaps in place ("‹ All"
 * goes back); X, swipe and Esc close the whole sheet.
 */
function useListSheet() {
	const [sheet, setSheet] = useState<ListSheet | null>(null);
	// the last view stays while the sheet slides away
	const shown = useLast(sheet);
	return {
		sheet,
		shown,
		openAll: () => setSheet({ view: "all" }),
		openItem: (key: string, fromAll: boolean) =>
			setSheet({ view: "item", key, fromAll }),
		close: () => setSheet(null),
		/** after a delete: back to the list when it was opened from it, else closed */
		after: () =>
			setSheet((s) =>
				s?.view === "item" && s.fromAll ? { view: "all" } : null,
			),
	};
}

export function ExpectedCard({ expected }: { expected?: ExpectedEvent[] }) {
	const [adding, setAdding] = useState(false);
	const list = useListSheet();
	const groups = groupExpected(expected ?? []);
	const shown = list.shown;
	const item =
		shown?.view === "item"
			? (groups.find((g) => g.key === shown.key) ?? null)
			: null;
	const lastItem = useLast(item);
	const count = expected?.length ?? 0;
	return (
		<SettingsCard
			title="Expected one-offs"
			action={
				<AddButton
					label="Add an expected one-off"
					onClick={() => setAdding(true)}
				/>
			}
		>
			{groups.length ? (
				groups
					.slice(0, FOLD)
					.map((g) => (
						<SettingsRow
							key={g.key}
							icon={directionIcon(g.direction)}
							label={g.label}
							detail={<GroupDetail g={g} />}
							onClick={() => list.openItem(g.key, false)}
						/>
					))
			) : (
				<p className="px-4 py-3.5 text-meta text-muted-foreground">
					Nothing yet, like paid leave or a tax bill.
				</p>
			)}
			{groups.length > FOLD ? (
				<MoreRow onClick={list.openAll}>All {count}</MoreRow>
			) : null}
			<ResponsiveSheet
				open={list.sheet !== null}
				onOpenChange={(o) => {
					if (!o) list.close();
				}}
				title={
					shown?.view === "item"
						? (lastItem?.label ?? "Expected one-off")
						: "Expected one-offs"
				}
				onBack={
					shown?.view === "item" && shown.fromAll ? list.openAll : undefined
				}
				backLabel="All"
				bodyKey={shown?.view === "item" ? shown.key : "all"}
			>
				{shown?.view === "item" ? (
					lastItem ? (
						<ExpectedDetail g={lastItem} onDeleted={list.after} />
					) : null
				) : (
					<RowList inset={48}>
						{groups.map((g) => (
							<SheetRow
								key={g.key}
								icon={directionIcon(g.direction)}
								label={g.label}
								detail={<GroupDetail g={g} />}
								onClick={() => list.openItem(g.key, true)}
							/>
						))}
					</RowList>
				)}
			</ResponsiveSheet>
			<AddExpectedSheet open={adding} onOpenChange={setAdding} />
		</SettingsCard>
	);
}

/** One expected one-off (or a series): amount, direction, dates, and Delete (with Undo) at the end. */
function ExpectedDetail({
	g,
	onDeleted,
}: {
	g: ExpectedGroup;
	onDeleted: () => void;
}) {
	const { run, busy } = useWrite();
	const first = g.items[0];
	const series = g.items.length > 1;
	const same = g.items.every((e) => e.amountCents === first.amountCents);
	const format = useFormat();
	const { money, formatDay } = format;
	const figure = figureParts(
		money(
			series && !same
				? g.items.reduce((s, e) => s + signedCents(e), 0)
				: signedCents(first),
			{
				signed: true,
				cents: false,
			},
		),
		format,
	);
	const remove = async () => {
		const items = g.items;
		// deleted at once, with a way back: the same one-offs, added again
		const done = await run(
			() =>
				Promise.all(items.map((e) => actions.deleteExpected(e.id))).then(
					() => true,
				),
			{
				success: `${g.label} deleted`,
				undo: () =>
					Promise.all(
						items.map((e) =>
							actions.addExpected({
								direction: e.direction,
								day: e.day,
								amountCents: e.amountCents,
								label: e.label,
								exceptional: e.exceptional,
							}),
						),
					),
				undone: series ? "One-offs back" : "One-off back",
			},
		);
		if (done) onDeleted();
	};
	return (
		<div className="flex flex-col gap-4">
			<Figure
				{...figure}
				suffix={series && same ? `× ${g.items.length}` : undefined}
			/>
			<dl className="flex flex-col divide-y divide-border">
				<Row label="Direction">
					{g.direction === "in" ? "Coming in" : "Going out"}
				</Row>
				{series ? null : (
					<Row label="Expected on">
						{formatDay(first.day, true)}
						{first.matchedTxId ? ", arrived" : ""}
					</Row>
				)}
				<Row label="Exceptional">
					{first.exceptional ? "Yes, out of the savings rate" : "No"}
				</Row>
			</dl>
			{series ? (
				<section aria-label="Dates" className="flex flex-col">
					<h3 className="pb-1 font-semibold text-meta text-muted-foreground">
						Dates
					</h3>
					<dl className="flex flex-col divide-y divide-border">
						{g.items.map((e) => (
							<Row key={e.id} label={formatDay(e.day, true)}>
								<span className="amount">
									{money(signedCents(e), { signed: true })}
								</span>
								{e.matchedTxId ? (
									<span className="text-muted-foreground">, arrived</span>
								) : null}
							</Row>
						))}
					</dl>
				</section>
			) : null}
			<p className="text-pretty text-meta text-muted-foreground">
				Matched to the transaction once it lands.
			</p>
			<DeleteButton
				disabled={busy}
				onClick={() => void remove()}
				confirm="Deletes this planned one-off expense"
			>
				{series ? `Delete all ${g.items.length}` : "Delete"}
			</DeleteButton>
		</div>
	);
}

function AddExpectedSheet({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const id = useId();
	const { run, busy } = useWrite();
	const { parseAmount } = useFormat();
	const [direction, setDirection] = useState<"in" | "out">("in");
	const [label, setLabel] = useState("");
	const [amount, setAmount] = useState("");
	const [day, setDay] = useState("");
	const [exceptional, setExceptional] = useState(true);
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"label" | "amount" | "day"
	>();

	const submit = async () => {
		const cents = parseAmount(amount);
		if (
			!check({
				label: !label.trim() && "Name it, like “Paid leave”.",
				amount: !cents && "Type the amount, like 1200.",
				day: !day && "Pick the expected date.",
			})
		)
			return;
		if (!cents) return;
		const r = await run(
			() =>
				actions.addExpected({
					direction,
					label: label.trim(),
					amountCents: cents,
					day,
					exceptional,
				}),
			{ success: "Added" },
		);
		if (r) {
			clearForm();
			onOpenChange(false);
		}
	};
	// a half filled form asks before the sheet closes; closed, it starts empty again
	const dirty =
		Boolean(label.trim() || amount || day) ||
		direction !== "in" ||
		!exceptional;
	const clearForm = () => {
		setDirection("in");
		setLabel("");
		setAmount("");
		setDay("");
		setExceptional(true);
	};

	return (
		<ResponsiveSheet
			open={open}
			dirty={dirty}
			onOpenChange={(o) => {
				onOpenChange(o);
				if (!o) {
					reset();
					clearForm();
				}
			}}
			title="Expected one-off"
			description="Money you know is coming or going, matched to the transaction once it lands."
			footer={
				<SheetActions
					primary={
						<Button
							size="lg"
							className="h-11"
							disabled={busy}
							data-agent-confirm="Adds a planned one-off expense"
							onClick={() => void submit()}
						>
							Add
						</Button>
					}
				/>
			}
		>
			<form
				ref={formRef}
				noValidate
				className="flex flex-col gap-5"
				onSubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<Segmented
					name={`${id}-dir`}
					label="Direction"
					value={direction}
					onChange={setDirection}
					options={[
						{ value: "in", label: "Coming in" },
						{ value: "out", label: "Going out" },
					]}
				/>
				<FormField
					label="Amount"
					htmlFor={`${id}-amount`}
					error={errors.amount}
				>
					<MoneyInput
						id={`${id}-amount`}
						large
						value={amount}
						onChange={(v) => {
							setAmount(v);
							clear("amount");
						}}
						invalid={Boolean(errors.amount)}
					/>
				</FormField>
				<FormField label="What" htmlFor={`${id}-label`} error={errors.label}>
					<InputBase
						id={`${id}-label`}
						value={label}
						onChange={(e) => {
							setLabel(e.target.value);
							clear("label");
						}}
						{...invalidProps(`${id}-label`, errors.label)}
						placeholder="Paid leave"
						className={fieldClass}
					/>
				</FormField>
				<FormField label="Expected on" htmlFor={`${id}-day`} error={errors.day}>
					<InputBase
						id={`${id}-day`}
						type="date"
						value={day}
						onChange={(e) => {
							setDay(e.target.value);
							clear("day");
						}}
						{...invalidProps(`${id}-day`, errors.day)}
						className={fieldClass}
					/>
				</FormField>
				<Well className="p-0">
					<label
						htmlFor={`${id}-exc`}
						className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2.5"
					>
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="text-body">Exceptional</span>
							<span className="text-meta text-muted-foreground">
								Kept out of the savings rate
							</span>
						</span>
						<SwitchControl
							id={`${id}-exc`}
							checked={exceptional}
							onCheckedChange={setExceptional}
						/>
					</label>
				</Well>
				<ButtonBase type="submit" hidden />
			</form>
		</ResponsiveSheet>
	);
}

// ------------------------------------------------------------------ manual entries

const manualKinds = (
	loan: string | null,
): { value: ManualKind; label: string; hint: string }[] => [
	{
		value: "asset",
		label: "Something you own",
		hint: "Cash at home, gold, a balance outside your bank",
	},
	{
		value: "income",
		label: "Income outside the bank",
		hint: "Paid in cash, or on another account",
	},
	{
		value: "expense",
		label: "Spending outside the bank",
		hint: "Not cash already withdrawn: it is counted once",
	},
	...(loan
		? [
				{
					value: "debt_repayment" as const,
					label: `To ${loan}`,
					hint: "Given by hand",
				},
			]
		: []),
];

const KIND_ICON: Record<ManualKind, LucideIcon> = {
	asset: CoinsIcon,
	income: ArrowDownLeftIcon,
	expense: ShoppingBagIcon,
	debt_repayment: HandshakeIcon,
};
const kindIcon = (kind: ManualKind) => KIND_ICON[kind] ?? BanknoteIcon;

function ManualDetailLine({ m }: { m: ManualEntry }) {
	const { money, formatDay } = useFormat();
	return (
		<>
			<span className="amount">{money(m.amountCents, { cents: false })}</span> ·{" "}
			{formatDay(m.day, true)}
		</>
	);
}

export function ManualCard({ manual }: { manual?: ManualEntry[] }) {
	const [adding, setAdding] = useState(false);
	const sheet = useListSheet();
	// newest first
	const list = [...(manual ?? [])].sort((a, b) => b.day.localeCompare(a.day));
	const shown = sheet.shown;
	const item =
		shown?.view === "item"
			? (list.find((m) => m.id === shown.key) ?? null)
			: null;
	const lastItem = useLast(item);
	return (
		<SettingsCard
			title="Manual entries"
			action={
				<AddButton label="Add a manual entry" onClick={() => setAdding(true)} />
			}
		>
			{list.length ? (
				list
					.slice(0, FOLD)
					.map((m) => (
						<SettingsRow
							key={m.id}
							icon={kindIcon(m.kind)}
							label={m.label}
							detail={<ManualDetailLine m={m} />}
							onClick={() => sheet.openItem(m.id, false)}
						/>
					))
			) : (
				<p className="px-4 py-3.5 text-meta text-muted-foreground">
					Nothing yet, like cash at home or gold.
				</p>
			)}
			{list.length > FOLD ? (
				<MoreRow onClick={sheet.openAll}>All {list.length}</MoreRow>
			) : null}
			<ResponsiveSheet
				open={sheet.sheet !== null}
				onOpenChange={(o) => {
					if (!o) sheet.close();
				}}
				title={
					shown?.view === "item"
						? (lastItem?.label ?? "Manual entry")
						: "Manual entries"
				}
				onBack={
					shown?.view === "item" && shown.fromAll ? sheet.openAll : undefined
				}
				backLabel="All"
				bodyKey={shown?.view === "item" ? shown.key : "all"}
			>
				{shown?.view === "item" ? (
					lastItem ? (
						<ManualDetail m={lastItem} onDeleted={sheet.after} />
					) : null
				) : (
					<RowList inset={48}>
						{list.map((m) => (
							<SheetRow
								key={m.id}
								icon={kindIcon(m.kind)}
								label={m.label}
								detail={<ManualDetailLine m={m} />}
								onClick={() => sheet.openItem(m.id, true)}
							/>
						))}
					</RowList>
				)}
			</ResponsiveSheet>
			<AddManualSheet open={adding} onOpenChange={setAdding} />
		</SettingsCard>
	);
}

/** One manual entry: what, when, how much, and Delete (with Undo) at the end. */
function ManualDetail({
	m,
	onDeleted,
}: {
	m: ManualEntry;
	onDeleted: () => void;
}) {
	const { run, busy } = useWrite();
	const { loan } = useShown();
	const format = useFormat();
	const { formatDay } = format;
	const figure = figureParts(format.whole(m.amountCents), format);
	const remove = async () => {
		// deleted at once, with a way back: the same entry, recorded again
		const { id: _id, ...again } = m;
		const done = await run(() => actions.deleteManual(m.id).then(() => true), {
			success: `${m.label} deleted`,
			undo: () => actions.recordManual(again),
			undone: "Entry back",
		});
		if (done) onDeleted();
	};
	return (
		<div className="flex flex-col gap-4">
			<Figure {...figure} />
			<dl className="flex flex-col divide-y divide-border">
				<Row label="Kind">
					{manualKinds(loan ?? "the loan").find((k) => k.value === m.kind)
						?.label ?? m.kind}
				</Row>
				<Row label="Date">{formatDay(m.day, true)}</Row>
				{m.envelope ? (
					<Row label="Envelope">{envelopeLabel(m.envelope)}</Row>
				) : null}
			</dl>
			{m.note ? (
				<p className="text-pretty text-body text-muted-foreground">{m.note}</p>
			) : null}
			<DeleteButton
				disabled={busy}
				onClick={() => void remove()}
				confirm="Deletes this manual entry"
			/>
		</div>
	);
}

function AddManualSheet({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const id = useId();
	const { run, busy } = useWrite();
	const { parseAmount } = useFormat();
	const kinds = manualKinds(useShown().loan);
	const today = dayIn(useViewer().timeZone);
	const [kind, setKind] = useState<ManualKind>("asset");
	const [label, setLabel] = useState("");
	const [amount, setAmount] = useState("");
	const [day, setDay] = useState(today);
	const [envelope, setEnvelope] = useState<EnvelopeId | "">("");
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"label" | "amount"
	>();

	const submit = async () => {
		const cents = parseAmount(amount);
		if (
			!check({
				label: !label.trim() && "Name it, like “Cash at home”.",
				amount: !cents && "Type the amount, like 200.",
			})
		)
			return;
		if (!cents) return;
		const r = await run(
			() =>
				actions.recordManual({
					kind,
					label: label.trim(),
					amountCents: cents,
					day,
					envelope: kind === "expense" ? envelope || null : null,
					note: null,
				}),
			{ success: "Recorded" },
		);
		if (r) {
			clearForm();
			onOpenChange(false);
		}
	};
	// a half filled form asks before the sheet closes; closed, it starts empty again
	const dirty =
		Boolean(label.trim() || amount || envelope) ||
		kind !== "asset" ||
		day !== today;
	const clearForm = () => {
		setKind("asset");
		setLabel("");
		setAmount("");
		setDay(today);
		setEnvelope("");
	};

	return (
		<ResponsiveSheet
			open={open}
			dirty={dirty}
			onOpenChange={(o) => {
				onOpenChange(o);
				if (!o) {
					reset();
					clearForm();
				}
			}}
			title="Manual entry"
			description="What the bank cannot see, counted like the rest."
			footer={
				<SheetActions
					primary={
						<Button
							size="lg"
							className="h-11"
							// as Check in "Can I afford it?": nothing to record until the amount reads
							disabled={busy || !parseAmount(amount)}
							data-agent-confirm="Records a manual entry in the balances"
							onClick={() => void submit()}
						>
							Record
						</Button>
					}
				/>
			}
		>
			<form
				ref={formRef}
				noValidate
				className="flex flex-col gap-5"
				onSubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<FormField
					label="Kind"
					htmlFor={`${id}-kind`}
					hint={kinds.find((k) => k.value === kind)?.hint}
				>
					<NativeSelect
						id={`${id}-kind`}
						value={kind}
						onChange={(v) => setKind(v as ManualKind)}
					>
						{kinds.map((k) => (
							<option key={k.value} value={k.value}>
								{k.label}
							</option>
						))}
					</NativeSelect>
				</FormField>
				<FormField
					label="Amount"
					htmlFor={`${id}-amount`}
					error={errors.amount}
				>
					<MoneyInput
						id={`${id}-amount`}
						large
						value={amount}
						onChange={(v) => {
							setAmount(v);
							clear("amount");
						}}
						invalid={Boolean(errors.amount)}
					/>
				</FormField>
				<FormField label="What" htmlFor={`${id}-label`} error={errors.label}>
					<InputBase
						id={`${id}-label`}
						value={label}
						onChange={(e) => {
							setLabel(e.target.value);
							clear("label");
						}}
						{...invalidProps(`${id}-label`, errors.label)}
						placeholder="Cash at home"
						className={fieldClass}
					/>
				</FormField>
				<FormField label="Date" htmlFor={`${id}-day`}>
					<InputBase
						id={`${id}-day`}
						type="date"
						value={day}
						onChange={(e) => setDay(e.target.value)}
						className={fieldClass}
					/>
				</FormField>
				{kind === "expense" ? (
					<FormField label="Envelope" htmlFor={`${id}-env`}>
						<EnvelopeSelect
							id={`${id}-env`}
							value={envelope}
							onChange={setEnvelope}
							none="Choose"
						/>
					</FormField>
				) : null}
				<ButtonBase type="submit" hidden />
			</form>
		</ResponsiveSheet>
	);
}
