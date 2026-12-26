// The food settings: targets with their date of effect (a change applies from the day chosen; past
// days keep the target of their time), the pace goal, Track only, raw or cooked weighing, the evening
// reminder (only on a device with notifications: off this device, its switch subscribes first), the
// export of their log, and the sources with their licences. Targets edit through the screen's save bar
// (the frame's useDraft); switches and choices save at once.

import { useViewer } from "@lifewright/app/screen";
import {
	type Notifications,
	SettingsCard,
	SettingsRow,
	useDraft,
} from "@lifewright/app/settings";
import { Button } from "@lifewright/ui/button";
import { fieldClass, FormField, useFieldErrors } from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { Anchor } from "@lifewright/ui/link";
import { NumberInput } from "@lifewright/ui/number-input";
import { Segmented } from "@lifewright/ui/segmented";
import { SwitchControl } from "@lifewright/ui/switch";
import { useRouterState } from "@tanstack/react-router";
import {
	BanIcon,
	BellIcon,
	CircleHelpIcon,
	ClockIcon,
	CookingPotIcon,
	DatabaseIcon,
	EggFriedIcon,
	ExternalLinkIcon,
	EyeOffIcon,
	FanIcon,
	FileDownIcon,
	HeaterIcon,
	type LucideIcon,
	MicrowaveIcon,
	ScaleIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";

import { useFood, useOffline, useWrite } from "#/components/food/actions";
import { ATTRIBUTION } from "#/components/food/attribution";
import { nums } from "#/components/kit/nums";
import {
	EQUIPMENT,
	type Equipment,
	type PaceGoal,
	type Settings,
	type Targets,
} from "#/food/contract";
import { diaryDay, type FoodFormat } from "#/food/engine";
import { NOT_COVERED } from "#/food/engine/start";
import { useFormat } from "#/lib/use-format";

import { neverLine } from "./never-line";
import { reminderRow } from "./reminder-state";
import { targetsSince } from "./targets-since";

/** The evening reminder's earliest time (the server enforces it too). */
const REMINDER_FROM = "15:00";
/** The lowest target the app takes (the server enforces it too). */
const MIN_KCAL = 800;

/** "1,900 kcal · 110 g protein", or "No targets". */
function targetsLine({ fmtKcal, fmtGrams }: FoodFormat, t: Targets) {
	const parts = [
		t.kcal !== null ? fmtKcal(t.kcal) : null,
		t.protein !== null ? `${fmtGrams(t.protein)} protein` : null,
		t.carbs !== null ? `${fmtGrams(t.carbs)} carbs` : null,
		t.fat !== null ? `${fmtGrams(t.fat)} fat` : null,
	].filter(Boolean);
	return parts.length ? parts.join(" · ") : "No targets";
}

export function TargetsCard({
	settings,
	startingKcal,
}: {
	settings: Settings;
	/** a first idea of a target, for someone who has none (engine/start.ts); null when there is none */
	startingKcal: number | null;
}) {
	const format = useFormat();
	const {
		aboutEnergy,
		energyOf,
		energyUnit,
		fmtAbout,
		fmtAmount,
		fmtDay,
		fmtKcal,
		kcalFrom,
		parseDecimal,
	} = format;
	const { timeZone } = useViewer();
	const svc = useFood();
	const { run, busy } = useWrite();
	const id = useId();
	const today = diaryDay(new Date(), timeZone);
	const t = settings.targets;
	const show = (v: number | null) => (v === null ? "" : fmtAmount(v));
	/** a stored energy as the field shows it, in the unit they count in */
	const energy = (kcal: number | null) =>
		show(kcal === null ? null : Math.round(energyOf(kcal)));
	const start = {
		kcal: energy(t.kcal),
		protein: show(t.protein),
		carbs: show(t.carbs),
		fat: show(t.fat),
		from: today,
	};
	const [f, setF] = useState(start);
	/** they typed in the form: until then a prefill from Progress is only a proposal */
	const [touched, setTouched] = useState(false);
	const startKey = JSON.stringify(start);
	// a saved change (or another device's) resets the form to what is stored
	useEffect(() => {
		setF(start);
		setTouched(false);
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- startKey stands for start, a new object each render
	}, [startKey]);
	// Progress' "Update target" arrives with the suggested kcal: the editor opens prefilled, unsaved
	const suggest = useRouterState({
		select: (s) => s.location.state.suggestKcal,
	});
	useEffect(() => {
		if (typeof suggest === "number")
			setF((x) => ({ ...x, kcal: energy(suggest) }));
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- energy is only how a figure is written
	}, [suggest]);
	const { formRef, errors, check, clear } = useFieldErrors<
		"kcal" | "protein" | "carbs" | "fat" | "from"
	>();
	const dirty =
		f.kcal !== start.kcal ||
		f.protein !== start.protein ||
		f.carbs !== start.carbs ||
		f.fat !== start.fat;
	const opt = (s: string) => (s.trim() ? parseDecimal(s) : null);
	/** the energy field in kcal; as it is stored when they did not touch it (a kJ figure is rounded) */
	const kcal = () => {
		const typed = opt(f.kcal);
		return f.kcal === start.kcal || typed === null
			? f.kcal === start.kcal
				? t.kcal
				: null
			: kcalFrom(typed);
	};
	const save = () => {
		const bad = (s: string, max: number) => {
			if (!s.trim()) return false;
			const v = parseDecimal(s);
			return v === null || v <= 0 || v > max
				? "Enter a number, or leave empty."
				: false;
		};
		const ok = check({
			kcal:
				bad(f.kcal, energyOf(10000)) ||
				((kcal() ?? MIN_KCAL) < MIN_KCAL && `At least ${fmtKcal(MIN_KCAL)}.`),
			protein: bad(f.protein, 500),
			carbs: bad(f.carbs, 1000),
			fat: bad(f.fat, 500),
			from: !/^\d{4}-\d{2}-\d{2}$/.test(f.from) && "Pick a day.",
		});
		if (!ok) return false;
		void run(
			() =>
				svc.updateSettings({
					targetsFrom: f.from,
					targets: {
						kcal: kcal(),
						protein: opt(f.protein),
						carbs: opt(f.carbs),
						fat: opt(f.fat),
					},
				}),
			{
				success:
					f.from === today
						? "Targets saved, from today"
						: `Targets saved, from ${fmtDay(f.from, true)}`,
			},
		);
		return true;
	};
	useDraft("food-targets", {
		tab: "food",
		label: "Targets",
		dirty,
		// the suggestion they did not touch: leaving drops it without "Discard changes?"
		proposal: typeof suggest === "number" && !touched,
		busy,
		save,
		discard: () => {
			setF(start);
			setTouched(false);
		},
	});
	const editing = !settings.trackOnly || typeof suggest === "number";
	const versions = settings.targetVersions;
	// ", since 21 Nov 2026", or ", from your answers" until they change them here
	const since = targetsSince(format, versions);
	const offersStart =
		t.kcal === null &&
		f.kcal === "" &&
		startingKcal !== null &&
		!settings.trackOnly;
	const field = (
		k: "kcal" | "protein" | "carbs" | "fat",
		label: string,
		unit: string,
		hint?: string,
	) => (
		<FormField
			label={label}
			htmlFor={`${id}-${k}`}
			error={errors[k]}
			hint={hint}
		>
			<NumberInput
				id={`${id}-${k}`}
				value={f[k]}
				onChange={(v) => {
					setF((x) => ({ ...x, [k]: v }));
					setTouched(true);
					clear(k);
				}}
				unit={unit}
				placeholder={k === "carbs" || k === "fat" ? "None" : ""}
				invalid={Boolean(errors[k])}
			/>
		</FormField>
	);
	return (
		<div id="targets">
			<SettingsCard
				title="Targets"
				description={
					settings.trackOnly
						? "Hidden while Track only is on. They come back when you turn it off."
						: nums(`${targetsLine(format, t)}${since}`)
				}
				inset={16}
			>
				{/* Track only hides the targets: the fields fold away with them (Progress' "Update target"
				    still opens them, prefilled) */}
				{editing ? (
					<form
						ref={formRef}
						noValidate
						className="flex flex-col gap-4 px-4 pt-3 pb-4"
						onSubmit={(e) => {
							e.preventDefault();
							save();
						}}
					>
						<div className="grid grid-cols-2 gap-3">
							{field("kcal", "Energy", energyUnit)}
							{field("protein", "Protein", "g")}
							{field("carbs", "Carbs", "g", "Optional")}
							{field("fat", "Fat", "g", "Optional")}
						</div>
						{dirty ? (
							<FormField
								label="Applies from"
								htmlFor={`${id}-from`}
								error={errors.from}
								hint="Days before keep the target they had."
							>
								<InputBase
									id={`${id}-from`}
									type="date"
									value={f.from}
									onChange={(e) => {
										setF((x) => ({ ...x, from: e.target.value }));
										setTouched(true);
										clear("from");
									}}
									className={fieldClass}
								/>
							</FormField>
						) : null}
						{offersStart ? (
							<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
								<p className="min-w-0 flex-1 basis-56 text-pretty text-meta text-muted-foreground">
									An estimate to start from:{" "}
									<span className="amount">{fmtAbout(startingKcal)}</span> a
									day, from your weight, height and age. After a few weeks of
									logging, Progress reads it from your own figures.{" "}
									{NOT_COVERED}
								</p>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => {
										// the figure they just read, not the one behind it
										setF((x) => ({
											...x,
											kcal: show(aboutEnergy(startingKcal)),
										}));
										setTouched(true);
										clear("kcal");
									}}
								>
									Use it
								</Button>
							</div>
						) : null}
						{typeof suggest === "number" &&
						f.kcal === energy(suggest) &&
						dirty ? (
							<p className="text-meta text-muted-foreground">
								Suggested by Is my target right? (
								<span className="amount">{fmtKcal(suggest)}</span>). Nothing
								changes until you save.
							</p>
						) : null}
					</form>
				) : (
					<div className="pb-3" />
				)}
			</SettingsCard>
		</div>
	);
}

const EQUIPMENT_ICON: Record<Equipment, LucideIcon> = {
	pan: EggFriedIcon,
	pot: CookingPotIcon,
	microwave: MicrowaveIcon,
	oven: HeaterIcon,
	air_fryer: FanIcon,
};

/** Their kitchen: a switch per piece of equipment, saved with the screen's save bar (the recipe book
 *  shows the cooking method their kitchen allows, and says what a recipe needs). */
export function KitchenCard({ settings }: { settings: Settings }) {
	const svc = useFood();
	const { run, busy } = useWrite();
	const id = useId();
	const saved = settings.equipment;
	const savedKey = EQUIPMENT.filter((e) => saved.includes(e.id))
		.map((e) => e.id)
		.join(",");
	const [have, setHave] = useState<Equipment[]>(saved);
	// a saved change (or another device's) resets the switches to what is stored
	useEffect(() => {
		setHave(saved);
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- savedKey stands for saved, a new array each load
	}, [savedKey]);
	/** in the EQUIPMENT order, so the save sends a stable list */
	const ordered = EQUIPMENT.map((e) => e.id).filter((e) => have.includes(e));
	const dirty = ordered.join(",") !== savedKey;
	useDraft("food-kitchen", {
		tab: "food",
		label: "Kitchen",
		dirty,
		busy,
		save: () => {
			void run(() => svc.updateSettings({ equipment: ordered }), {
				success: "Kitchen saved",
			});
			return true;
		},
		discard: () => setHave(saved),
	});
	return (
		<div id="kitchen">
			<SettingsCard
				title="Kitchen"
				description="Recipes show the cooking method your kitchen allows."
			>
				{EQUIPMENT.map((e) => (
					<SettingsRow
						key={e.id}
						icon={EQUIPMENT_ICON[e.id]}
						label={e.label}
						htmlFor={`${id}-${e.id}`}
						control={
							<SwitchControl
								id={`${id}-${e.id}`}
								checked={have.includes(e.id)}
								readOnly={busy}
								onCheckedChange={(on) =>
									setHave((h) =>
										on ? [...h, e.id] : h.filter((x) => x !== e.id),
									)
								}
							/>
						}
					/>
				))}
			</SettingsCard>
		</div>
	);
}

/** What they never eat, as they said it: which dishes that leaves out, and which words leave out none. */
export function NeverCard({
	said,
	unknown,
}: {
	said: readonly string[];
	unknown: readonly string[];
}) {
	return (
		<div id="never">
			<SettingsCard
				title="What you never eat"
				footer="It reads the names of the foods: it is not an allergy check. To change the words, ask the assistant that set up the app."
			>
				<SettingsRow
					icon={BanIcon}
					label={said.length ? said.join(", ") : "Nothing named"}
					detail={neverLine(said, unknown)}
				/>
				{unknown.length ? (
					<SettingsRow
						icon={CircleHelpIcon}
						label={`Not understood: ${unknown.join(", ")}`}
						detail="No dish is left out for this. Try another word for it, or the name of one food."
					/>
				) : null}
			</SettingsCard>
		</div>
	);
}

/** Percent of body weight per week. */
const PACES = ["0.25", "0.5", "0.75", "1"];

export function GoalCard({ settings }: { settings: Settings }) {
	const { fmtPercentExact } = useFormat();
	const svc = useFood();
	const offline = useOffline();
	const { run } = useWrite();
	const [goal, setGoal] = useState<PaceGoal>(settings.pace.goal);
	const [pct, setPct] = useState(String(settings.pace.percentPerWeek));
	useEffect(() => {
		setGoal(settings.pace.goal);
		setPct(String(settings.pace.percentPerWeek));
	}, [settings.pace.goal, settings.pace.percentPerWeek]);
	const save = (patch: { goal?: PaceGoal; percentPerWeek?: number }) =>
		run(() => svc.updateSettings({ pace: patch }), { success: "Goal saved" });
	return (
		<SettingsCard
			title="Pace goal"
			description="What “Is my target right?” compares your trend with."
			inset={16}
		>
			<div className="flex flex-col gap-3 px-4 pt-3 pb-4">
				<Segmented
					name="pace-goal"
					label="Goal"
					value={goal}
					onChange={(g) => {
						if (offline) return;
						setGoal(g);
						void save({ goal: g });
					}}
					options={[
						{ value: "lose", label: "Lose" },
						{ value: "maintain", label: "Maintain" },
						{ value: "gain", label: "Gain" },
					]}
				/>
				{goal === "maintain" ? null : (
					<div className="flex flex-col gap-1.5">
						<p className="text-meta text-muted-foreground">
							Body weight per week
						</p>
						<Segmented
							name="pace-pct"
							label="Body weight per week"
							size="sm"
							value={PACES.includes(pct) ? pct : null}
							onChange={(v) => {
								if (offline) return;
								setPct(v);
								void save({ percentPerWeek: Number(v) });
							}}
							options={PACES.map((value) => ({
								value,
								label: fmtPercentExact(Number(value) / 100),
							}))}
						/>
					</div>
				)}
			</div>
		</SettingsCard>
	);
}

export function LoggingCard({ settings }: { settings: Settings }) {
	const { energyUnit } = useFormat();
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const id = useId();
	return (
		<SettingsCard title="Logging">
			<SettingsRow
				icon={EyeOffIcon}
				label="Track only"
				detail={`No targets, no ${energyUnit} left: just what you eat`}
				htmlFor={`${id}-track`}
				control={
					<SwitchControl
						id={`${id}-track`}
						checked={settings.trackOnly}
						disabled={offline}
						readOnly={busy}
						onCheckedChange={(on) =>
							void run(() => svc.updateSettings({ trackOnly: on }), {
								success: on ? "Track only on" : "Targets back",
							})
						}
					/>
				}
			/>
			<SettingsRow
				icon={ScaleIcon}
				label="I weigh food"
				detail={
					settings.weighMode === "raw"
						? "Raw or dry first in search"
						: "Cooked first in search"
				}
				control={
					<Segmented
						name={`${id}-weigh`}
						label="I weigh food"
						size="sm"
						value={settings.weighMode}
						className="w-36"
						onChange={(m) => {
							if (offline) return;
							void run(() => svc.updateSettings({ weighMode: m }), {
								success: m === "raw" ? "Weighing raw" : "Weighing cooked",
							});
						}}
						options={[
							{ value: "raw", label: "Raw" },
							{ value: "cooked", label: "Cooked" },
						]}
					/>
				}
			/>
		</SettingsCard>
	);
}

export function ReminderCard({
	settings,
	device,
}: {
	settings: Settings;
	/** this device's notifications: the reminder reaches only a subscribed device */
	device: Notifications;
}) {
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const id = useId();
	const [time, setTime] = useState(settings.reminders.time);
	useEffect(() => setTime(settings.reminders.time), [settings.reminders.time]);
	// the reminder only makes sense in the evening: "nothing logged since 15:00" (the server refuses
	// earlier times too)
	const early = time !== "" && time < REMINDER_FROM;
	const row = reminderRow(device.status, settings.reminders.daily);
	const turn = async (next: boolean) => {
		// off this device: the tap itself asks for permission and subscribes (iOS asks only from a
		// gesture); a refusal leaves the reminder off, the card above says why
		if (next && row.subscribesFirst && !(await device.setEnabled(true))) return;
		if (next === settings.reminders.daily) return;
		await run(() => svc.updateSettings({ reminders: { daily: next } }), {
			success: next ? "Evening reminder on" : "Evening reminder off",
		});
	};
	return (
		<SettingsCard title="Evening reminder" footer={row.footer}>
			<SettingsRow
				icon={BellIcon}
				label="Remind me to log"
				detail={row.detail}
				htmlFor={row.control === "switch" ? `${id}-on` : undefined}
				control={
					// this device cannot get it: a muted value, not a switch that would promise a reminder
					row.control === "off" ? (
						<span className="text-body text-muted-foreground">Off</span>
					) : (
						<SwitchControl
							id={`${id}-on`}
							checked={row.checked}
							disabled={offline}
							readOnly={busy || device.busy}
							aria-busy={device.busy || undefined}
							onCheckedChange={(next) => void turn(next)}
						/>
					)
				}
			/>
			{row.showTime ? (
				<SettingsRow
					icon={ClockIcon}
					label="At"
					detail={
						<span className={early ? "text-negative" : undefined}>
							After 15:00
						</span>
					}
					htmlFor={`${id}-time`}
					control={
						<InputBase
							id={`${id}-time`}
							type="time"
							min={REMINDER_FROM}
							max="23:59"
							value={time}
							disabled={offline}
							aria-invalid={early || undefined}
							onChange={(e) => setTime(e.target.value)}
							onBlur={() => {
								if (early || !time) {
									setTime(settings.reminders.time);
									return;
								}
								if (time !== settings.reminders.time)
									void run(() => svc.updateSettings({ reminders: { time } }), {
										success: `Reminder at ${time}`,
									});
							}}
							className={`${fieldClass} w-28`}
						/>
					}
				/>
			) : null}
		</SettingsCard>
	);
}

/** Their data as files: the log (every entry) and the weigh-ins, each its own CSV (GET /api/export.csv,
 *  ?kind=weights for the weigh-ins; a download, never cached by the worker since it skips /api/). */
export function ExportCard() {
	const files = [
		{
			href: "/api/export.csv",
			label: "Export my log (CSV)",
			detail: "Every entry, for a spreadsheet",
		},
		{
			href: "/api/export.csv?kind=weights",
			label: "Export weigh-ins (CSV)",
			detail: "Every weigh-in, for a spreadsheet",
		},
	];
	return (
		<SettingsCard title="Your data">
			{files.map((f) => (
				<Anchor
					key={f.href}
					href={f.href}
					download
					className="pressable flex min-h-14 items-center gap-3 px-4 py-3 outline-none focus-visible:bg-muted"
				>
					<span
						aria-hidden="true"
						className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground [&_svg]:size-4"
					>
						<FileDownIcon />
					</span>
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="text-body text-primary dark:text-primary-strong">
							{f.label}
						</span>
						<span className="text-meta text-muted-foreground">{f.detail}</span>
					</span>
				</Anchor>
			))}
		</SettingsCard>
	);
}

export function SourcesCard() {
	// what each gives, then its licence, said once
	const rows = [
		{ ...ATTRIBUTION.off, what: "Packaged products" },
		{ ...ATTRIBUTION.ciqual, what: "Generic foods, 2025 table" },
	];
	return (
		<SettingsCard title="Sources and licences">
			{rows.map((r) => (
				<Anchor
					key={r.name}
					href={r.url}
					target="_blank"
					rel="noreferrer noopener"
					className="pressable flex min-h-14 items-center gap-3 px-4 py-3 outline-none focus-visible:bg-muted"
				>
					<span
						aria-hidden="true"
						className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground [&_svg]:size-4"
					>
						<DatabaseIcon />
					</span>
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="text-body">{r.name}</span>
						<span className="text-meta text-muted-foreground">
							{r.what} · {r.license}
						</span>
					</span>
					<ExternalLinkIcon
						className="size-4 shrink-0 text-subtle-foreground"
						aria-hidden="true"
					/>
				</Anchor>
			))}
		</SettingsCard>
	);
}
