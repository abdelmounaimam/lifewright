// The finance part of Settings: the plan and its versions, pay and buffers, accounts and the role of
// each pocket, the bank connection. Expected one-offs and manual entries live in one-offs.tsx, the
// person's own rules in rules-card.tsx, zakat in zakat-card.tsx.

import { formatMoment } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { SettingsCard, SettingsRow, useDraft } from "@lifewright/app/settings";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Figure } from "@lifewright/ui/figure";
import { fieldClass, FormField } from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { SelectField } from "@lifewright/ui/select-field";
import { cn } from "@lifewright/ui/utils";
import { Line } from "@lifewright/ui/well";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
	CalendarClockIcon,
	ChevronRightIcon,
	CircleAlertIcon,
	CopyIcon,
	HeartIcon,
	HistoryIcon,
	LandmarkIcon,
	LifeBuoyIcon,
	type LucideIcon,
	PlaneIcon,
	ReceiptIcon,
	RefreshCwIcon,
	ScaleIcon,
	ShoppingBagIcon,
	WalletIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";

import { isDerivedPocket } from "#/bank/pockets";
import type { Consent } from "#/bank/types";
import { MoneyInput } from "#/components/finance/form";
import { EditPlanSheet } from "#/components/finance/month/edit-plan-sheet";
import {
	noPayToCome,
	PayDaysFields,
	paydayFrom,
	payDaysOf,
} from "#/components/finance/pay-fields";
import type {
	AccountRole,
	AccountRow,
	MonthKey,
	PlanVersion,
	Settings,
	StatusLevel,
	TwiceWritten,
} from "#/finance/contract";
import { planFor } from "#/finance/engine";
import { actions } from "#/lib/actions";
import { figureParts } from "#/lib/amounts";
import { inCurrency, timeAgo } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";
import type { getSettingsBundle } from "#/server/finance/api.functions";

import { StatusDot } from "./parts";

export { ExpectedCard, ManualCard } from "./one-offs";

/** What getSettingsBundle answers. */
export type SettingsBundle = Awaited<ReturnType<typeof getSettingsBundle>>;

// ------------------------------------------------------------------ plan

/** A one-off move (or its undo) sits on top of the plan: it replaces nothing and nothing replaces it. */
const isMove = (p: PlanVersion) =>
	p.kind === "move" || p.kind === "move_revert";

/** A version's reason, or what stands in for it: "New job: 2,000 net" reads "New job · 2,000 net". */
const reasonOf = (p: PlanVersion, readable: (text: string) => string) =>
	readable(p.reason).replace(/^([^:]{1,40}):\s+/, "$1 · ") ||
	(p.kind === "move" ? "One-off move" : "No reason given");

export function PlanCard({
	plans,
	currentMonth,
	mealVouchersCents,
}: {
	plans: PlanVersion[];
	currentMonth: MonthKey;
	/** the meal vouchers of a month: the engine adds them to groceries, so Month's total includes them */
	mealVouchersCents: number;
}) {
	const { whole, formatMonthKey } = useFormat();
	const { loan } = useShown();
	const [open, setOpen] = useState(false);
	// Month's Edit plan links here with ?versions=1 ("All versions"): the list opens on arrival
	const askedVersions = useRouterState({
		select: (s) => /[?&]versions=1(&|$)/.test(s.location.searchStr),
	});
	const [all, setAll] = useState(false);
	useEffect(() => {
		if (askedVersions) setAll(true);
	}, [askedVersions]);
	const navigate = useNavigate();
	// closed: the link's ?versions=1 goes, so a reload does not open it again
	const showAll = (o: boolean) => {
		setAll(o);
		if (!o && askedVersions)
			void navigate({ to: "/settings", hash: "plan", replace: true });
	};
	// the version in force, by the engine's own rule
	const current = plans.length ? planFor(plans, currentMonth) : null;
	// the same total as Month's envelopes: the plan lines and the vouchers spent on groceries
	const total = current
		? current.lines.reduce((s, l) => s + l.amountCents, 0) + mealVouchersCents
		: 0;
	const planned = plans.filter(
		(p) => p.effectiveMonth > currentMonth && !isMove(p),
	).length;
	const earlierCount = plans.length - 1 - planned;
	// one part of a summary line: never broken inside, and the separator starts the next part, so a
	// narrow phone never ends a line on a lone "·"
	const part = (key: string, children: React.ReactNode, sep = true) => (
		<span key={key} className="whitespace-nowrap">
			{sep ? " · " : null}
			{children}
		</span>
	);
	return (
		<div id="plan" className="flex scroll-mt-24 flex-col gap-4">
			<SettingsCard
				title="Current plan"
				total={current ? whole(total) : undefined}
			>
				{current ? (
					<>
						<SettingsRow
							icon={WalletIcon}
							onClick={() => setOpen(true)}
							label={
								current.kind === "move"
									? `One-off move, ${formatMonthKey(current.effectiveMonth)} only`
									: `Since ${formatMonthKey(current.effectiveMonth)}`
							}
							detail={
								<>
									{/* the total is the card's header: what it is made of */}
									Envelopes
									{mealVouchersCents ? (
										<span className="whitespace-nowrap">
											{" "}
											(
											<span className="amount">
												{whole(mealVouchersCents)}
											</span>{" "}
											meal vouchers)
										</span>
									) : null}
									<br />
									{part(
										"saved",
										<>
											<span className="amount">
												{whole(current.savingsTargetCents)}
											</span>{" "}
											set aside
										</>,
										false,
									)}
									{loan
										? part(
												"debt",
												<>
													<span className="amount">
														{whole(current.debtTargetCents)}
													</span>{" "}
													to {loan}
												</>,
											)
										: null}
								</>
							}
						/>
						{/* the row is named after what it opens: every pay scenario of the plan (its versions) */}
						<SettingsRow
							icon={HistoryIcon}
							onClick={plans.length > 1 ? () => setAll(true) : undefined}
							label="Pay scenarios"
							detail={
								planned
									? `${planned} planned`
									: earlierCount > 0
										? `${earlierCount} earlier`
										: "Only this one"
							}
						/>
					</>
				) : (
					<SettingsRow icon={WalletIcon} label="No plan yet" />
				)}
			</SettingsCard>
			{current ? (
				<>
					<EditPlanSheet
						open={open}
						onOpenChange={setOpen}
						plan={current}
						month={currentMonth}
						// the card shows the plan in force: editing it starts from this month
						initialScope="this"
					/>
					<VersionsSheet
						open={all}
						onOpenChange={showAll}
						plans={plans}
						current={current}
						currentMonth={currentMonth}
					/>
				</>
			) : null}
		</div>
	);
}

/** Every version of the plan: the one in force, then the planned ones (soonest first), then the earlier ones. */
function VersionsSheet({
	open,
	onOpenChange,
	plans,
	current,
	currentMonth,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	plans: PlanVersion[];
	current: PlanVersion;
	currentMonth: MonthKey;
}) {
	const { formatMonthKey, readableText } = useFormat();
	const others = plans.filter((p) => p.id !== current.id);
	const planned = others
		.filter((p) => p.effectiveMonth > currentMonth)
		.sort(
			(a, b) =>
				a.effectiveMonth.localeCompare(b.effectiveMonth) ||
				a.createdAt.localeCompare(b.createdAt),
		);
	const earlier = others
		.filter((p) => p.effectiveMonth <= currentMonth)
		.sort(
			(a, b) =>
				b.effectiveMonth.localeCompare(a.effectiveMonth) ||
				b.createdAt.localeCompare(a.createdAt),
		);
	// a version another one replaced: a later one starting the same month
	const replaced = (p: PlanVersion) =>
		!isMove(p) &&
		plans.some(
			(o) =>
				o.id !== p.id &&
				o.effectiveMonth === p.effectiveMonth &&
				o.createdAt > p.createdAt &&
				!isMove(o),
		);
	const when = (p: PlanVersion) =>
		`${formatMonthKey(p.effectiveMonth, "short")} ${p.effectiveMonth.slice(0, 4)}${
			p.kind === "move" ? ", that month only" : ""
		}${replaced(p) ? ", replaced" : ""}`;
	const list = (title: string, items: PlanVersion[], now = false) =>
		items.length ? (
			<section className="flex flex-col" aria-label={title}>
				<h3 className="pb-1 font-semibold text-meta text-muted-foreground">
					{title}
				</h3>
				<ol className="flex flex-col divide-y divide-border">
					{items.map((p) => (
						<li key={p.id} className="flex flex-col gap-0.5 py-3">
							<span
								className={cn(
									"text-pretty text-body",
									now && "font-medium",
									replaced(p) && "text-muted-foreground",
								)}
							>
								{reasonOf(p, readableText)}
							</span>
							<span className="text-meta text-muted-foreground">{when(p)}</span>
						</li>
					))}
				</ol>
			</section>
		) : null;
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Pay scenarios"
			description="Each change to the plan is a new version, with its reason."
		>
			<div className="flex flex-col gap-5">
				{list("In force", [current], true)}
				{list("Planned", planned)}
				{list("Earlier", earlier)}
			</div>
		</ResponsiveSheet>
	);
}

// ------------------------------------------------------------------ pay and buffers

export function PayCard({
	settings,
	currentMonth,
}: {
	settings: Settings;
	/** the budget month whose meal vouchers can be set apart from the monthly amount */
	currentMonth: MonthKey;
}) {
	const id = useId();
	const { parseAmount, centsToInput, formatMonthKey } = useFormat();
	const { run, busy } = useWrite();
	const [days, setDays] = useState(() => payDaysOf(settings.payday));
	const [each, setEach] = useState(
		centsToInput(settings.payday.rhythm?.eachCents ?? undefined),
	);
	const [minSalary, setMinSalary] = useState(
		centsToInput(settings.payday.minSalaryCents),
	);
	const [mealVouchers, setMealVouchers] = useState(
		centsToInput(settings.mealVouchersMonthlyCents),
	);
	// this month's own amount (days off, leftover vouchers); empty: the monthly amount applies
	const savedMonth = settings.mealVouchersByMonth?.[currentMonth];
	const [mealVouchersMonth, setMealVouchersMonth] = useState(
		centsToInput(savedMonth),
	);
	const [buffer, setBuffer] = useState(centsToInput(settings.bufferCents));
	const [hourly, setHourly] = useState(centsToInput(settings.hourlyRateCents));
	const [employers, setEmployers] = useState(
		settings.payday.employerHints.join(", "),
	);

	// back to what is saved: when the settings change, and on Discard
	const reset = () => {
		setDays(payDaysOf(settings.payday));
		setEach(centsToInput(settings.payday.rhythm?.eachCents ?? undefined));
		setMinSalary(centsToInput(settings.payday.minSalaryCents));
		setMealVouchers(centsToInput(settings.mealVouchersMonthlyCents));
		setMealVouchersMonth(
			centsToInput(settings.mealVouchersByMonth?.[currentMonth]),
		);
		setBuffer(centsToInput(settings.bufferCents));
		setHourly(centsToInput(settings.hourlyRateCents));
		setEmployers(settings.payday.employerHints.join(", "));
	};
	useEffect(reset, [settings, currentMonth, centsToInput]);
	const monthCents =
		mealVouchersMonth.trim() === "" ? null : parseAmount(mealVouchersMonth);
	const monthInvalid = mealVouchersMonth.trim() !== "" && monthCents === null;
	// a typo is never saved as "back to the usual amount"
	const monthChanged = !monthInvalid && monthCents !== (savedMonth ?? null);
	const monthName = formatMonthKey(currentMonth).split(" ")[0];

	const dirty =
		JSON.stringify(days) !== JSON.stringify(payDaysOf(settings.payday)) ||
		parseAmount(each) !== (settings.payday.rhythm?.eachCents ?? null) ||
		parseAmount(minSalary) !== settings.payday.minSalaryCents ||
		parseAmount(mealVouchers) !== settings.mealVouchersMonthlyCents ||
		monthChanged ||
		parseAmount(buffer) !== settings.bufferCents ||
		parseAmount(hourly) !== settings.hourlyRateCents ||
		employers !== settings.payday.employerHints.join(", ");

	const save = () =>
		void run(
			() =>
				actions.updateSettings({
					payday: {
						...paydayFrom(days, parseAmount(each)),
						minSalaryCents:
							parseAmount(minSalary) ?? settings.payday.minSalaryCents,
						employerHints: employers
							.split(",")
							.map((s) => s.trim())
							.filter(Boolean),
					},
					mealVouchersMonthlyCents: parseAmount(mealVouchers) ?? 0,
					...(monthChanged
						? { mealVouchersByMonth: { [currentMonth]: monthCents } }
						: {}),
					bufferCents: parseAmount(buffer) ?? 0,
					hourlyRateCents: parseAmount(hourly) ?? settings.hourlyRateCents,
				}),
			{ success: "Saved" },
		);

	// one save bar for the screen, kept while another tab is open
	useDraft("pay", {
		tab: "plan",
		label: "Pay and buffers",
		dirty,
		busy,
		save: () => {
			save();
			return true;
		},
		discard: reset,
	});

	return (
		<SettingsCard title="Pay and buffers">
			{/* two by two at every width (short labels); the employer names take the whole row */}
			<form
				id={`${id}-form`}
				// items-start: the labels and fields of a pair stay level, a hint hangs under its own field
				className="grid grid-cols-2 items-start gap-x-3 gap-y-4 px-4 pt-2 pb-4"
				onSubmit={(e) => {
					e.preventDefault();
					save();
				}}
			>
				<PayDaysFields id={id} value={days} onChange={setDays} />
				{days.every === "month" || noPayToCome(days) ? null : (
					<FormField
						label="One pay"
						htmlFor={`${id}-each`}
						hint="Left empty, it is worth what the last one was. The month's total is in the plan."
						className="col-span-2"
					>
						<MoneyInput id={`${id}-each`} value={each} onChange={setEach} />
					</FormField>
				)}
				<FormField
					label="Employer names"
					htmlFor={`${id}-emp`}
					hint="As on the transfer, separated by commas."
					className="col-span-2"
				>
					<InputBase
						id={`${id}-emp`}
						value={employers}
						onChange={(e) => setEmployers(e.target.value)}
						className={fieldClass}
					/>
				</FormField>
				<FormField label="Pay at least" htmlFor={`${id}-min`}>
					<MoneyInput
						id={`${id}-min`}
						value={minSalary}
						onChange={setMinSalary}
					/>
				</FormField>
				<FormField label="Buffer" htmlFor={`${id}-buffer`}>
					<MoneyInput id={`${id}-buffer`} value={buffer} onChange={setBuffer} />
				</FormField>
				<FormField
					label="Meal vouchers"
					htmlFor={`${id}-mealVouchers`}
					hint="Own card, a month"
				>
					<MoneyInput
						id={`${id}-mealVouchers`}
						value={mealVouchers}
						onChange={setMealVouchers}
					/>
				</FormField>
				{/* the month's own amount only means something once there is a usual one */}
				{settings.mealVouchersMonthlyCents > 0 || savedMonth !== undefined ? (
					<FormField
						label={`In ${monthName}`}
						htmlFor={`${id}-mealVouchers-month`}
						hint="Empty: the usual amount"
					>
						<MoneyInput
							id={`${id}-mealVouchers-month`}
							value={mealVouchersMonth}
							onChange={setMealVouchersMonth}
							placeholder={centsToInput(parseAmount(mealVouchers) ?? 0)}
							invalid={monthInvalid}
						/>
					</FormField>
				) : null}
				<FormField label="Net hourly pay" htmlFor={`${id}-hourly`}>
					<MoneyInput id={`${id}-hourly`} value={hourly} onChange={setHourly} />
				</FormField>
				<p className="col-span-2 -mt-2 text-pretty text-meta text-muted-foreground">
					Buffer and meal vouchers stay out of safe to spend. Hourly pay turns a
					price into hours of work.
				</p>
				<ButtonBase type="submit" hidden disabled={!dirty || busy} />
			</form>
		</SettingsCard>
	);
}

// ------------------------------------------------------------------ accounts

const ROLES: { value: AccountRole; label: string }[] = [
	{ value: "main", label: "Main (pay lands here)" },
	{ value: "emergency", label: "Emergency fund" },
	{ value: "project", label: "Big project" },
	{ value: "zakat", label: "Zakat" },
	{ value: "tax", label: "Tax" },
	{ value: "travel", label: "Travel" },
	{ value: "purchases", label: "Planned purchases" },
	{ value: "spending", label: "Spending (bills paid from Main)" },
	{ value: "other", label: "Other or not set" },
];

/** A role in a row: its name without the explanation ("Main"). */
const roleName = (role: AccountRole) =>
	(ROLES.find((r) => r.value === role)?.label ?? role).replace(
		/\s*\(.*\)$/,
		"",
	);

const ROLE_ICON: Record<AccountRole, LucideIcon> = {
	main: LandmarkIcon,
	emergency: LifeBuoyIcon,
	project: HeartIcon,
	zakat: ScaleIcon,
	tax: ReceiptIcon,
	travel: PlaneIcon,
	purchases: ShoppingBagIcon,
	spending: CalendarClockIcon,
	other: WalletIcon,
};

/** The role, only when the account's name does not already say it ("Main · EUR" is the main one). */
function roleIfNew(a: AccountRow) {
	const norm = (t: string) =>
		t
			.toLowerCase()
			.normalize("NFD")
			.replace(/[^a-z0-9]+/g, " ")
			.trim();
	const name = norm(a.name);
	const role = norm(roleName(a.role));
	return name.startsWith(role) || role.startsWith(name)
		? null
		: roleName(a.role);
}

/** `others`: the accounts in another currency, listed with their own balance and out of the total. */
export function AccountsCard({
	accounts,
	others,
}: {
	accounts: AccountRow[];
	others: AccountRow[];
}) {
	const [openId, setOpenId] = useState<string | null>(null);
	const format = useFormat();
	const all = [...accounts, ...others];
	const selected = all.find((a) => a.id === openId) ?? null;
	return (
		<SettingsCard
			title="Accounts and pockets"
			total={
				accounts.length > 1
					? format.whole(accounts.reduce((sum, a) => sum + a.balanceCents, 0))
					: undefined
			}
		>
			{all.length ? (
				all.map((a) => {
					const own = a.currency === format.style.currency;
					const { whole } = inCurrency(format, a.currency);
					// a pocket with a job shows the job first ("Emergency fund", then "Savings pocket · £130")
					const role = a.role === "other" ? null : roleIfNew(a);
					// a pocket found in the main account's lines waits for its role
					const unset = a.role === "other" && isDerivedPocket(a);
					const kind =
						a.type !== "current" && !/pocket|vault/i.test(a.name)
							? `${a.name} pocket`
							: a.name;
					return (
						<SettingsRow
							key={a.id}
							icon={ROLE_ICON[a.role] ?? WalletIcon}
							onClick={() => setOpenId(a.id)}
							label={<span className="break-words">{role ?? a.name}</span>}
							detail={
								role ? (
									<>
										{kind} ·{" "}
										<span className="amount whitespace-nowrap">
											{whole(a.balanceCents)}
										</span>
									</>
								) : unset ? (
									<>
										Role not set ·{" "}
										<span className="amount whitespace-nowrap">
											{whole(a.balanceCents)}
										</span>
									</>
								) : (
									<>
										<span className="amount">{whole(a.balanceCents)}</span>
										{own ? null : " · Not counted, in another currency"}
									</>
								)
							}
						/>
					);
				})
			) : (
				<SettingsRow
					icon={LandmarkIcon}
					label="No account yet"
					detail="They appear after the first sync"
				/>
			)}
			<AccountSheet
				account={selected}
				onOpenChange={(o) => {
					if (!o) setOpenId(null);
				}}
			/>
		</SettingsCard>
	);
}

/** One account: its balance, its IBAN, and its role (saved as soon as it changes). A pocket found
 * in the main account's lines also takes a name (the bank gives it none). */
function AccountSheet({
	account,
	onOpenChange,
}: {
	account: AccountRow | null;
	onOpenChange: (open: boolean) => void;
}) {
	const id = useId();
	const format = useFormat();
	const follows = useShown();
	const { run, busy } = useWrite();
	// keep the last account while the sheet slides away
	const [shown, setShown] = useState(account);
	useEffect(() => {
		if (account) setShown(account);
	}, [account]);
	const a = account ?? shown;
	const [name, setName] = useState(a?.name ?? "");
	// another account, or another name saved: the same account read again keeps what is being typed
	const savedName = account?.name;
	useEffect(() => {
		if (savedName !== undefined) setName(savedName);
	}, [account?.id, savedName]);
	if (!a) return null;
	const own = inCurrency(format, a.currency);
	const balance = figureParts(own.whole(a.balanceCents), own);
	const derived = isDerivedPocket(a);
	const renamed = name.trim() !== "" && name.trim() !== a.name;
	const saveName = () => {
		if (!renamed || busy) return;
		void run(
			() =>
				actions.setAccountRole({
					accountId: a.id,
					role: a.role,
					name: name.trim(),
				}),
			{ success: "Pocket name saved" },
		);
	};
	return (
		<ResponsiveSheet
			open={account !== null}
			onOpenChange={onOpenChange}
			title={a.name}
		>
			<div className="flex flex-col gap-5">
				<div className="flex flex-col gap-1">
					<Figure {...balance} />
					{a.iban ? (
						<p className="break-all font-mono text-meta text-muted-foreground">
							{a.iban}
						</p>
					) : null}
					{derived ? (
						<p className="text-pretty text-meta text-muted-foreground">
							A pocket seen in the main account&apos;s moves: its balance is
							what went in minus what came back since the history starts.
						</p>
					) : null}
				</div>
				{derived ? (
					<form
						className="flex flex-col gap-3"
						onSubmit={(e) => {
							e.preventDefault();
							saveName();
						}}
					>
						<FormField
							label="Name"
							htmlFor={`${id}-name`}
							hint="The bank does not give it: name it as in your bank’s app."
						>
							<InputBase
								id={`${id}-name`}
								value={name}
								maxLength={60}
								onChange={(e) => setName(e.target.value)}
								className={fieldClass}
							/>
						</FormField>
						{renamed ? (
							<Button
								type="submit"
								className="h-11 self-start"
								disabled={busy}
								data-agent-confirm="Renames this pocket here, not at the bank"
							>
								Save
							</Button>
						) : null}
					</form>
				) : null}
				{own === format ? (
					<FormField
						label="Role"
						htmlFor={`${id}-role`}
						hint={`What its balance is for: the emergency fund, a goal${follows.zakat ? ", zakat" : ""}, or bills paid from Main later (Spending: not savings).`}
					>
						<SelectField
							id={`${id}-role`}
							value={a.role}
							onChange={(v) =>
								void run(
									() =>
										actions.setAccountRole({
											accountId: a.id,
											role: v,
										}),
									{ success: `${a.name}: role saved` },
								)
							}
							className={cn(busy && "opacity-60")}
							options={ROLES.filter(
								(r) =>
									r.value !== "zakat" || follows.zakat || a.role === "zakat",
							)}
						/>
					</FormField>
				) : (
					<p className="text-pretty text-body text-muted-foreground">
						In another currency: its money and its lines are in no figure of
						this app.
					</p>
				)}
			</div>
		</ResponsiveSheet>
	);
}

// ------------------------------------------------------------------ bank connection

const CONSENT_STATUS: Record<Consent["status"], StatusLevel> = {
	none: "neutral",
	active: "good",
	expiring: "watch",
	expired: "alert",
};

const CONSENT_LABEL: Record<Consent["status"], string> = {
	none: "Not connected",
	active: "Connected",
	expiring: "Expiring soon",
	expired: "Expired",
};

function LastError({ message }: { message: string }) {
	return (
		<div className="flex items-start gap-3 px-4 py-3 text-meta" role="alert">
			{/* the tile's column, so the text starts with the rows' text */}
			<span className="flex w-9 shrink-0 justify-center pt-0.5">
				<CircleAlertIcon className="size-4 text-caution" aria-hidden="true" />
			</span>
			<span className="text-pretty">{message}</span>
		</div>
	);
}

export function BankCard({ bundle }: { bundle: SettingsBundle }) {
	const { run, busy } = useWrite();
	const { formatDay } = useFormat();
	const viewer = useViewer();
	const c = bundle.consent;
	const [now, setNow] = useState<number | null>(null);
	useEffect(() => setNow(Date.now()), []);
	const [open, setOpen] = useState(false);
	const bad =
		c.status === "expired" || c.status === "expiring" || c.status === "none";
	const name = c.aspsp
		? c.aspsp.name
		: bundle.provider === "mock"
			? "Simulated bank"
			: "Your bank";
	const synced = bundle.lastSyncAt
		? formatMoment(bundle.lastSyncAt, viewer, {
				day: "numeric",
				month: "short",
				year: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			})
		: null;
	if (bundle.provider === "none") return <NoBankCard bundle={bundle} />;
	return (
		<div id="bank" className="scroll-mt-24">
			<SettingsCard title="Connection">
				<SettingsRow
					icon={LandmarkIcon}
					label={name}
					onClick={() => setOpen(true)}
					detail={
						<StatusDot status={CONSENT_STATUS[c.status]}>
							{CONSENT_LABEL[c.status]}
						</StatusDot>
					}
				/>
				<SettingsRow
					icon={RefreshCwIcon}
					label="Last sync"
					detail={
						bundle.lastSyncAt
							? now === null
								? synced
								: timeAgo(bundle.lastSyncAt, now)
							: "Never"
					}
					control={
						<Button
							variant="quiet"
							size="sm"
							className="-mr-2"
							disabled={busy}
							onClick={() =>
								void run(() => actions.syncNow(), {
									success: (r) =>
										r.added || r.updated
											? `Synced: ${r.added} new, ${r.updated} updated`
											: "Synced: nothing new",
								})
							}
						>
							{busy ? "Syncing…" : "Sync now"}
						</Button>
					}
				/>
				{bundle.lastError ? (
					<LastError message={bundle.lastError.message} />
				) : null}
				{bundle.provider === "mock" || !bundle.online ? (
					<p className="text-pretty px-4 py-3 text-meta text-muted-foreground">
						{bundle.provider === "mock"
							? `The accounts here are invented. To see your own, ask your assistant to connect your bank${bundle.online ? "" : ": the app is put online first, because your bank must be able to send you back to it"}.`
							: "Your bank must be able to send you back to this app: put it online first, with your assistant, then connect."}
					</p>
				) : null}
				{bad ? (
					<ConnectForm className="px-4 py-3">
						<Button
							type="submit"
							className="h-11 w-full"
							data-agent-confirm={
								c.status === "none"
									? "Connects the bank through its consent pages"
									: "Reconnects the bank through its consent pages"
							}
						>
							{c.status === "none"
								? `Connect ${bundle.bank ?? "your bank"}`
								: "Reconnect"}
							<ChevronRightIcon data-icon="inline-end" />
						</Button>
					</ConnectForm>
				) : null}
			</SettingsCard>
			<ResponsiveSheet
				open={open}
				onOpenChange={setOpen}
				title={name}
				footer={
					bad ? null : (
						<ConnectForm>
							<Button
								type="submit"
								variant="outline"
								className="h-11 w-full"
								data-agent-confirm="Reconnects the bank through its consent pages"
							>
								Reconnect
								<ChevronRightIcon data-icon="inline-end" />
							</Button>
						</ConnectForm>
					)
				}
			>
				<div className="flex flex-col gap-4">
					<dl className="flex flex-col divide-y divide-border">
						<Line label="Status">
							<StatusDot status={CONSENT_STATUS[c.status]}>
								{CONSENT_LABEL[c.status]}
							</StatusDot>
						</Line>
						<Line label="Access valid until">
							{c.validUntil
								? formatDay(c.validUntil.slice(0, 10), true)
								: "Not connected yet"}
						</Line>
						<Line label="Last sync">{synced ?? "Never"}</Line>
					</dl>
					<p className="text-pretty text-meta text-muted-foreground">
						Read only, through a regulated provider: this app can never move
						money.
					</p>
				</div>
			</ResponsiveSheet>
		</div>
	);
}

/** Nobody's bank yet: what the figures count, and how one is connected. The button is there once it can
 * work, never before. */
function NoBankCard({ bundle }: { bundle: SettingsBundle }) {
	const ready = bundle.canConnect && bundle.online;
	return (
		<div id="bank" className="scroll-mt-24">
			<SettingsCard title="Connection">
				<SettingsRow
					icon={LandmarkIcon}
					label="No bank connected"
					detail="The figures count what you told and wrote"
				/>
				{bundle.lastError ? (
					<LastError message={bundle.lastError.message} />
				) : null}
				<p className="text-pretty px-4 py-3 text-meta text-muted-foreground">
					{ready
						? "Your bank can send your lines by itself. This app only reads them, it can never move money."
						: `Your bank can send your lines by itself once ${bundle.online ? "it is set up here" : "this app is online"}: ask your assistant to do it with you. Until then, write an expense in Activity, or give your assistant the file that your bank lets you download.`}
				</p>
				{ready ? (
					<ConnectForm className="px-4 py-3">
						<Button
							type="submit"
							className="h-11 w-full"
							data-agent-confirm="Connects the bank through its consent pages"
						>
							{`Connect ${bundle.bank ?? "your bank"}`}
							<ChevronRightIcon data-icon="inline-end" />
						</Button>
					</ConnectForm>
				) : null}
			</SettingsCard>
		</div>
	);
}

/** What they wrote and their bank brought too. Both count, a pay once: they choose, two real payments can be alike. */
export function TwiceCard({ twice }: { twice: TwiceWritten[] }) {
	const { run, busy } = useWrite();
	const { money, formatDay } = useFormat();
	if (!twice.length) return null;
	const remove = (pairs: TwiceWritten[]) =>
		run(() => actions.removeLines(pairs.map((p) => p.written.id)), {
			success:
				pairs.length === 1 ? "Your line is removed" : "Your lines are removed",
		});
	return (
		<SettingsCard
			title="Written twice"
			footer="You wrote these, and your bank sent a line of the same amount (nearly, for a pay) about the same day. Both count, except for a pay. Remove yours when it is the same payment."
		>
			{twice.slice(0, 20).map((p) => (
				<SettingsRow
					key={p.written.id}
					icon={CopyIcon}
					label={`${p.written.merchant}, ${money(Math.abs(p.written.amountCents))}`}
					detail={`${formatDay(p.written.bookingDate)}. In your bank: ${p.bank.merchant || p.bank.description}, ${formatDay(p.bank.bookingDate)}`}
					control={
						<Button
							variant="quiet"
							size="sm"
							className="-mr-2"
							disabled={busy}
							aria-label={`Remove your line ${p.written.merchant}`}
							data-agent-confirm="Removes the line they wrote, keeps the bank's"
							onClick={() => void remove([p])}
						>
							Remove mine
						</Button>
					}
				/>
			))}
			{twice.length > 1 ? (
				<div className="px-4 py-3">
					<Button
						variant="outline"
						className="h-11 w-full"
						disabled={busy}
						data-agent-confirm="Removes every line they wrote that the bank has too"
						onClick={() => void remove(twice)}
					>
						Remove all {twice.length} of mine
					</Button>
				</div>
			) : null}
		</SettingsCard>
	);
}

/** A real navigation, by POST (a link or a prefetch can never start it): the bank's consent pages,
 *  then back to /settings?bank=connected. */
function ConnectForm({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<form
			method="post"
			action="/api/bank/connect"
			onSubmit={connectBank}
			className={className}
		>
			{children}
		</form>
	);
}

/** Reconnect: ask the server for the bank's address, then go there. A form post redirecting to the
 * bank would be blocked by the CSP (form-action 'self'); a navigation is not. Without JS, the form
 * posts normally (fine for the demo, which stays on this site). */
async function connectBank(e: React.FormEvent<HTMLFormElement>) {
	e.preventDefault();
	const button = e.currentTarget.querySelector("button");
	button?.setAttribute("disabled", "");
	try {
		const res = await fetch("/api/bank/connect", {
			method: "POST",
			headers: { accept: "application/json" },
		});
		const body = (await res.json().catch(() => null)) as {
			url?: string;
		} | null;
		window.location.assign(
			res.ok && body?.url ? body.url : "/settings?bank=error",
		);
	} catch {
		button?.removeAttribute("disabled");
		window.location.assign("/settings?bank=error");
	}
}
