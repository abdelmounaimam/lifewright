import { parseNumber } from "@lifewright/app/numbers";
import { errorText, useViewer, useWrite } from "@lifewright/app/screen";
import { ButtonBase } from "@lifewright/ui/button";
import { Checkbox } from "@lifewright/ui/checkbox";
import { FileInput, FileInputTrigger } from "@lifewright/ui/file-input";
import { InputBase } from "@lifewright/ui/input";
import { RadioGroup, RadioGroupItem } from "@lifewright/ui/radio-group";
import { TextareaBase } from "@lifewright/ui/textarea";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { type ReactNode, useState } from "react";

import { CheckIcon, CloseIcon } from "#/components/icons";
import { LimitFirst } from "#/components/month-limit";
import { BodyFigure, ReferenceExample } from "#/components/profile/figures";
import { RemovePhotosDialog } from "#/components/profile/remove-photos";
import {
	ADULT_WORDS,
	BODY_RANGES,
	EU_TROUSER_SIZES,
	type Gender,
	PERSON_MODE_TEXT,
	PHOTO_TIPS,
	PREFERRED_FITS,
	type PreferredFit,
	type Profile,
	type ProfileChange,
	PROPORTION_STEPS,
	type ProportionKey,
	type Proportions,
	proportionsFor,
	REFERENCE_SLOTS,
	type ReferencePhoto,
	SHAPE_LABEL,
	SHAPES_FOR,
	SHOE_FRACTIONS,
	SHOE_SIZES,
	TOP_SIZES,
	WAIST_SIZES,
} from "#/lib/contract";
import { useMoney } from "#/lib/data";
import { PHOTO_TYPES, refusedPhoto } from "#/lib/images";
import { NotKept, pictureUrl, uploadReference } from "#/lib/pictures";
import {
	confirmAdult,
	keepPhoto,
	removePhoto,
} from "#/profile/profile.functions";

/*
 * The fields of the profile, for its page (one group per section), the first visit and the first picture.
 * Each group edits a Draft held by its page; `changeFor` turns the group's part of it into what the server saves.
 */

type BodyKey = keyof typeof BODY_RANGES;

/** How a kept centimetre or kilo is shown to this person. */
type BodyUnits = Record<BodyKey, { unit: string; factor: number }>;
export function useBodyUnits(): BodyUnits {
	const { weight, height } = useViewer().units;
	const length =
		height === "cm"
			? { unit: "cm", factor: 1 }
			: { unit: "in", factor: 1 / 2.54 };
	return {
		heightCm: length,
		weightKg:
			weight === "lb"
				? { unit: "lb", factor: 2.20462 }
				: { unit: "kg", factor: 1 },
		chestCm: length,
		waistCm: length,
		inseamCm: length,
	};
}

export interface Draft {
	gender: Gender | null;
	/** As typed, in the person's units, so "1," or an empty box stay as they are while typing. */
	body: Record<BodyKey, string>;
	units: BodyUnits;
	/** The shape and its proportions; null until a shape is picked. */
	proportions: Proportions | null;
	words: string;
	top: string | null;
	trousers: string | null;
	shoeEu: string | null;
	styles: ("casual" | "gym")[];
	fit: PreferredFit | null;
}

const round = (n: number) => Math.round(n * 10) / 10;

export function draftOf(p: Profile, units: BodyUnits): Draft {
	const m = p.measurements;
	const text = (key: BodyKey) => {
		const n = m[key];
		return n === null ? "" : String(round(n * units[key].factor));
	};
	return {
		gender: p.gender,
		body: {
			heightCm: text("heightCm"),
			weightKg: text("weightKg"),
			chestCm: text("chestCm"),
			waistCm: text("waistCm"),
			inseamCm: text("inseamCm"),
		},
		units,
		proportions: p.proportions,
		words: m.words ?? "",
		top: p.sizes.top,
		trousers: p.sizes.trousers,
		shoeEu: p.sizes.shoeEu,
		styles: p.style.styles,
		fit: p.style.fit,
	};
}

/** What was typed, in centimetres or kilos; null: nothing, NaN: not a number. */
function kept(d: Draft, key: BodyKey): number | null {
	const typed = d.body[key].trim();
	if (!typed) return null;
	const n = parseNumber(typed);
	return n === null ? Number.NaN : round(n / d.units[key].factor);
}
/** Empty, or a number in its range. */
function bodyOk(d: Draft, key: BodyKey) {
	const n = kept(d, key);
	const [lo, hi] = BODY_RANGES[key];
	return n === null || (n >= lo && n <= hi);
}

/** A shape is picked, and it is one of the shapes of their gender. */
const shapeFits = (d: Draft) =>
	d.proportions !== null &&
	SHAPES_FOR[d.gender ?? "unspecified"].includes(d.proportions.shape);

export type Group = "about" | "body" | "sizes" | "style";

/** Whether a group can be saved. Nothing in it is required: what is there must hold. */
export const groupValid = (group: Group, d: Draft): boolean =>
	group !== "body" ||
	((d.proportions === null || shapeFits(d)) &&
		BODY_FIELDS.every((f) => bodyOk(d, f.key)));

/** What the server saves for a group. */
export function changeFor(group: Group, d: Draft): ProfileChange {
	switch (group) {
		case "about":
			return { gender: d.gender };
		case "body":
			return {
				measurements: {
					heightCm: kept(d, "heightCm"),
					weightKg: kept(d, "weightKg"),
					chestCm: kept(d, "chestCm"),
					waistCm: kept(d, "waistCm"),
					inseamCm: kept(d, "inseamCm"),
					words: d.words.trim() || null,
				},
				proportions: d.proportions,
			};
		case "sizes":
			return {
				sizes: { top: d.top, trousers: d.trousers, shoeEu: d.shoeEu },
			};
		case "style":
			return { style: { styles: d.styles, fit: d.fit } };
	}
}

export interface FieldsProps {
	draft: Draft;
	set: (change: Partial<Draft>) => void;
}

// ---------- Building blocks ----------

export function Field({
	label,
	hint,
	children,
}: {
	label: ReactNode;
	hint?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className="flex flex-col gap-2.5">
			<span className="caps">{label}</span>
			{hint && (
				<span className="-mt-1.5 text-xs text-muted-foreground">{hint}</span>
			)}
			{children}
		</div>
	);
}

/** A square choice, black when picked. */
export function Choice({
	on,
	onClick,
	children,
	className,
}: {
	on: boolean;
	onClick: () => void;
	children: ReactNode;
	className?: string;
}) {
	return (
		<Toggle
			pressed={on}
			onPressedChange={onClick}
			className={cn(
				"caps flex h-11 items-center justify-center px-2 ring-1 ring-inset transition-colors",
				on
					? "bg-primary text-primary-foreground ring-foreground"
					: "ring-foreground/25 hover:ring-foreground",
				className,
			)}
		>
			{children}
		</Toggle>
	);
}

// 16 px text: iOS zooms into anything smaller when it gets the focus.
export const INPUT =
	"w-full border-b border-foreground bg-transparent py-2 text-base outline-none placeholder:text-muted-foreground focus:border-b-2 focus:pb-[7px]";

// ---------- Groups ----------

const GENDER_LABEL: Record<Gender, string> = {
	man: "Man",
	woman: "Woman",
	unspecified: "Rather not say",
};

/** Who is drawn. It is not which clothes they look at, and the hint says so. */
export function GenderChoice({
	label,
	hint,
	value,
	onChange,
}: {
	label: string;
	hint: string;
	value: Gender | null;
	onChange: (gender: Gender | null) => void;
}) {
	return (
		<Field label={label} hint={hint}>
			<div className="grid grid-cols-3 gap-2">
				{(Object.keys(GENDER_LABEL) as Gender[]).map((g) => (
					<Choice
						key={g}
						on={value === g}
						onClick={() => onChange(value === g ? null : g)}
						className="text-[10px] sm:text-[11px]"
					>
						{GENDER_LABEL[g]}
					</Choice>
				))}
			</div>
		</Field>
	);
}

export function AboutFields({ draft, set }: FieldsProps) {
	return (
		<GenderChoice
			label="In a picture you are"
			hint="It decides how the image service describes you, and the shapes you pick from. Not which clothes you look at."
			value={draft.gender}
			onChange={(gender) => set({ gender })}
		/>
	);
}

/** Every number is optional: the shape and the proportions carry the body. */
const BODY_FIELDS: { key: BodyKey; label: string }[] = [
	{ key: "heightCm", label: "Height" },
	{ key: "weightKg", label: "Weight" },
	{ key: "chestCm", label: "Chest" },
	{ key: "waistCm", label: "Waist" },
	{ key: "inseamCm", label: "Inseam" },
];

function BodyInput({
	field: f,
	draft,
	set,
}: FieldsProps & { field: (typeof BODY_FIELDS)[number] }) {
	const { unit, factor } = draft.units[f.key];
	const bad = !bodyOk(draft, f.key);
	const id = `body-${f.key}`;
	return (
		<label className="flex flex-col gap-1.5">
			<span className="caps">
				{f.label} <span className="text-muted-foreground">{unit}</span>
			</span>
			<InputBase
				id={id}
				inputMode="decimal"
				value={draft.body[f.key]}
				onChange={(e) =>
					set({
						body: {
							...draft.body,
							[f.key]: e.target.value.replace(/[^\d.,]/g, ""),
						},
					})
				}
				aria-invalid={bad || undefined}
				aria-describedby={bad ? `${id}-range` : undefined}
				className={cn(INPUT, "tabular-nums", bad && "border-destructive")}
			/>
			{bad && (
				<span id={`${id}-range`} className="text-xs text-destructive">
					{Math.ceil(BODY_RANGES[f.key][0] * factor)} to{" "}
					{Math.floor(BODY_RANGES[f.key][1] * factor)} {unit}
				</span>
			)}
		</label>
	);
}

/** The controls of the proportions, in the order shown, with the words of each step. */
const PROPORTION_CONTROLS: {
	key: ProportionKey;
	label: string;
	steps: Record<string, string>;
}[] = [
	{
		key: "height",
		label: "Height",
		steps: { petite: "Petite", average: "Average", tall: "Tall" },
	},
	{
		key: "shoulders",
		label: "Shoulders",
		steps: {
			narrow: "Narrow",
			slightly_narrow: "Slightly narrow",
			average: "Average",
			slightly_broad: "Slightly broad",
			broad: "Broad",
		},
	},
	{
		key: "waist",
		label: "Waist and belly",
		steps: {
			flat: "Flat",
			slight: "Slight curve",
			soft: "Soft",
			full: "Full",
			round: "Round",
		},
	},
	{
		key: "hips",
		label: "Hips",
		steps: {
			narrow: "Narrow",
			slightly_narrow: "Slightly narrow",
			average: "Average",
			slightly_wide: "Slightly wide",
			wide: "Wide",
		},
	},
	{
		key: "legs",
		label: "Legs",
		steps: {
			short: "Short for the torso",
			average: "Average",
			long: "Long for the torso",
		},
	},
	{
		key: "arms",
		label: "Arms",
		steps: {
			slim: "Slim",
			average: "Average",
			toned: "Toned",
			strong: "Strong",
		},
	},
];

/**
 * One proportion as a row of small squares from one end to the other, the picked one black: the figure next to it
 * follows at once.
 */
function Segments({
	control,
	value,
	onChange,
}: {
	control: (typeof PROPORTION_CONTROLS)[number];
	value: string;
	onChange: (v: string) => void;
}) {
	const steps = PROPORTION_STEPS[control.key] as readonly string[];
	const at = steps.indexOf(value);
	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-baseline justify-between gap-2">
				<span className="caps">{control.label}</span>
				<span className="truncate text-xs text-muted-foreground">
					{control.steps[value]}
				</span>
			</div>
			<RadioGroup
				aria-label={control.label}
				value={value}
				onValueChange={(v) => v && onChange(v)}
				className="flex gap-1"
			>
				{steps.map((s, i) => (
					<RadioGroupItem
						key={s}
						value={s}
						aria-label={control.steps[s]}
						className={cn(
							"relative h-8 flex-1 ring-1 ring-inset transition-colors",
							s === value
								? "bg-primary ring-foreground"
								: "ring-foreground/20 hover:ring-foreground",
						)}
					>
						{/* Steps behind the picked one are marked, so the row reads as a scale. */}
						{i < at && (
							<span
								aria-hidden
								className="absolute inset-x-[35%] top-1/2 h-px bg-foreground/40"
							/>
						)}
					</RadioGroupItem>
				))}
			</RadioGroup>
		</div>
	);
}

/** A shape card: the figure of the shape at its preset proportions, and its name. */
function ShapeCard({
	gender,
	shape,
	on,
}: {
	gender: Gender | null;
	shape: Proportions["shape"];
	on: boolean;
}) {
	return (
		<RadioGroupItem
			value={shape}
			className={cn(
				"flex flex-col items-stretch ring-1 ring-inset transition-colors",
				on ? "ring-foreground" : "ring-foreground/15 hover:ring-foreground/50",
			)}
		>
			<BodyFigure
				gender={gender}
				proportions={proportionsFor(shape)}
				className="mx-auto h-44 w-auto pt-3 pb-1 sm:h-48"
			/>
			<span
				className={cn(
					"caps flex min-h-9 items-center justify-center px-1 py-1.5 text-center text-[9px] leading-tight tracking-[0.08em] sm:text-[10px] sm:tracking-[0.12em]",
					on ? "bg-primary text-primary-foreground" : "",
				)}
			>
				{SHAPE_LABEL[shape]}
			</span>
		</RadioGroupItem>
	);
}

/**
 * The proportions step (onboarding's "Your shape", the profile's section): the shape closest to theirs among drawn
 * figures, then a few proportions to adjust with the figure following, then the numbers, all optional.
 */
export function BodyFields({ draft, set }: FieldsProps) {
	const shapes = SHAPES_FOR[draft.gender ?? "unspecified"];
	// A shape picked under another gender (the about step changed since) is not one of these: picked again first.
	const p = shapeFits(draft) ? draft.proportions : null;
	const heightCm = kept(draft, "heightCm");
	const heightOk = heightCm !== null && bodyOk(draft, "heightCm");
	// Picking a shape sets its preset proportions; the height impression stays.
	const pick = (shape: Proportions["shape"]) =>
		set({ proportions: proportionsFor(shape, draft.proportions?.height) });
	const adjust = (key: ProportionKey, value: string) =>
		p && set({ proportions: { ...p, [key]: value } as Proportions });

	return (
		<div className="flex flex-col gap-10">
			<Field
				label="Closest shape"
				hint="Pick one, then adjust the details just below."
			>
				<RadioGroup<Proportions["shape"]>
					aria-label="Body shape"
					value={p?.shape ?? null}
					onValueChange={(s) => s && pick(s)}
					className="grid grid-cols-3 gap-1.5 sm:grid-cols-6 sm:gap-2.5"
				>
					{shapes.map((s) => (
						<ShapeCard
							key={s}
							gender={draft.gender}
							shape={s}
							on={p?.shape === s}
						/>
					))}
				</RadioGroup>
			</Field>

			{p && (
				<Field
					label="Your proportions"
					hint="Roughly is enough. The figure follows your choices."
				>
					<div className="grid grid-cols-[minmax(0,7.5rem)_1fr] items-start gap-4 sm:grid-cols-[minmax(0,11rem)_1fr] sm:gap-8">
						<BodyFigure
							gender={draft.gender}
							proportions={p}
							heightCm={heightOk ? heightCm : null}
							live
							className="sticky top-20 w-full"
						/>
						<div className="flex flex-col gap-4">
							{PROPORTION_CONTROLS.filter(
								(c) => c.key !== "height" || !heightOk,
							).map((c) => (
								<Segments
									key={c.key}
									control={c}
									value={p[c.key]}
									onChange={(v) => adjust(c.key, v)}
								/>
							))}
							{heightOk && (
								<p className="text-xs text-muted-foreground">
									Height from your {draft.body.heightCm}{" "}
									{draft.units.heightCm.unit}.
								</p>
							)}
						</div>
					</div>
				</Field>
			)}

			<Field
				label={
					<>
						Numbers <span className="text-muted-foreground">· optional</span>
					</>
				}
				hint="Only if you know them. They make the scale exact."
			>
				<div className="grid grid-cols-2 gap-x-6 gap-y-5">
					{BODY_FIELDS.slice(0, 2).map((f) => (
						<BodyInput key={f.key} field={f} draft={draft} set={set} />
					))}
				</div>
				<div className="grid grid-cols-3 gap-x-4 sm:gap-x-6">
					{BODY_FIELDS.slice(2).map((f) => (
						<BodyInput key={f.key} field={f} draft={draft} set={set} />
					))}
				</div>
			</Field>
			<label className="flex flex-col gap-1.5">
				<span className="caps">
					In your own words{" "}
					<span className="text-muted-foreground">· optional</span>
				</span>
				<TextareaBase
					id="body-words"
					rows={2}
					maxLength={400}
					value={draft.words}
					onChange={(e) => set({ words: e.target.value })}
					placeholder="Broad shoulders, soft stomach, long legs…"
					className={cn(INPUT, "resize-none")}
				/>
			</label>
		</div>
	);
}

const FRACTION_LABEL: Record<(typeof SHOE_FRACTIONS)[number], string> = {
	"": "Whole",
	" 1/3": "⅓",
	".5": "½",
	" 2/3": "⅔",
};

/** "42 2/3" → [42, " 2/3"]; a range or anything else → null. */
function splitShoe(
	s: string | null,
): [number, (typeof SHOE_FRACTIONS)[number]] | null {
	const m = /^(\d{2})(\.5| 1\/3| 2\/3)?$/.exec(s ?? "");
	return m
		? [Number(m[1]), (m[2] ?? "") as (typeof SHOE_FRACTIONS)[number]]
		: null;
}

export function SizeFields({ draft, set }: FieldsProps) {
	const [system, setSystem] = useState<"W" | "EU">(() =>
		draft.trousers && !/^W/.test(draft.trousers) ? "EU" : "W",
	);
	const shoe = splitShoe(draft.shoeEu);
	return (
		<div className="flex flex-col gap-9">
			<Field label="Top">
				<div className="grid grid-cols-7 gap-1.5">
					{TOP_SIZES.map((s) => (
						<Choice
							key={s}
							on={draft.top === s}
							onClick={() => set({ top: draft.top === s ? null : s })}
							className="px-0"
						>
							{s}
						</Choice>
					))}
				</div>
			</Field>
			<Field
				label={
					<span className="flex items-baseline justify-between">
						Bottom
						<span role="group" aria-label="Size system" className="flex gap-3">
							{(["W", "EU"] as const).map((sys) => (
								<Toggle
									key={sys}
									pressed={system === sys}
									onPressedChange={() => setSystem(sys)}
									className={cn(
										"caps pb-0.5",
										system === sys
											? "border-b border-foreground"
											: "text-muted-foreground",
									)}
								>
									{sys === "W" ? "Waist (inches)" : "EU"}
								</Toggle>
							))}
						</span>
					</span>
				}
			>
				<div className="grid grid-cols-5 gap-1.5">
					{(system === "W" ? WAIST_SIZES : EU_TROUSER_SIZES).map((s) => (
						<Choice
							key={s}
							on={draft.trousers === s}
							onClick={() => set({ trousers: draft.trousers === s ? null : s })}
							className="px-0"
						>
							{s}
						</Choice>
					))}
				</div>
			</Field>
			<Field
				label="Shoes (EU)"
				hint={
					draft.shoeEu && !shoe
						? `Now ${draft.shoeEu}: pick one size to change it.`
						: undefined
				}
			>
				<div className="grid grid-cols-7 gap-1.5">
					{SHOE_SIZES.map((n) => (
						<Choice
							key={n}
							on={shoe?.[0] === n}
							onClick={() =>
								set({
									shoeEu: shoe?.[0] === n ? null : `${n}${shoe?.[1] ?? ""}`,
								})
							}
							className="px-0"
						>
							{n}
						</Choice>
					))}
				</div>
				<div
					role="group"
					aria-label="Half and third sizes"
					className="grid grid-cols-4 gap-1.5"
				>
					{SHOE_FRACTIONS.map((f) => (
						<Choice
							key={f || "whole"}
							on={shoe !== null && shoe[1] === f}
							onClick={() => shoe && set({ shoeEu: `${shoe[0]}${f}` })}
							className={cn(
								"normal-case",
								!shoe && "pointer-events-none opacity-40",
							)}
						>
							{FRACTION_LABEL[f]}
						</Choice>
					))}
				</div>
			</Field>
		</div>
	);
}

const STYLE_CHOICES: { label: string; styles: ("casual" | "gym")[] }[] = [
	{ label: "Casual", styles: ["casual"] },
	{ label: "Gym", styles: ["gym"] },
	{ label: "Both", styles: ["casual", "gym"] },
];
const FIT_LABEL: Record<PreferredFit, string> = {
	slim: "Slim",
	regular: "Regular",
	oversized: "Oversized",
};

export function StyleFields({ draft, set }: FieldsProps) {
	return (
		<div className="flex flex-col gap-9">
			<Field label="You dress for" hint="The fitting room opens on it.">
				<div className="grid grid-cols-3 gap-2">
					{STYLE_CHOICES.map((c) => (
						<Choice
							key={c.label}
							on={draft.styles.join() === c.styles.join()}
							onClick={() => set({ styles: c.styles })}
						>
							{c.label}
						</Choice>
					))}
				</div>
			</Field>
			<Field label="Preferred fit">
				<div className="grid grid-cols-3 gap-2">
					{PREFERRED_FITS.map((f) => (
						<Choice
							key={f}
							on={draft.fit === f}
							onClick={() => set({ fit: draft.fit === f ? null : f })}
						>
							{FIT_LABEL[f]}
						</Choice>
					))}
				</div>
			</Field>
		</div>
	);
}

// ---------- Photos ----------

/** What each kind of photo adds, said once above the slots: every photo is optional. */
export function PhotoRoles() {
	const roles = [
		["Face photos", "make the outfit look like you."],
		["Full body photos", "make the fit follow your body."],
		[
			"Without photos,",
			"your outfits are drawn on a mannequin with your proportions.",
		],
	] as const;
	return (
		<ul className="flex flex-col gap-2 text-sm">
			{roles.map(([who, what]) => (
				<li key={who} className="flex items-baseline gap-3">
					<span
						aria-hidden
						className="size-1.5 shrink-0 translate-y-[-2px] bg-primary"
					/>
					<span>
						<span className="font-medium">{who}</span> {what}
					</span>
				</li>
			))}
		</ul>
	);
}

/** The mode the photos there are give, said under the slots: it changes as photos come and go. */
export function PhotoMode({ profile }: { profile: Profile }) {
	const text = PERSON_MODE_TEXT[profile.mode];
	return (
		<p
			aria-live="polite"
			className="flex flex-wrap items-baseline gap-x-2 border-t border-foreground/15 pt-4 text-sm"
		>
			<span className="caps">{text.title}</span>
			{text.hint && <span className="text-muted-foreground">{text.hint}</span>}
		</p>
	);
}

export function PhotoTips() {
	return (
		<ul className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
			{PHOTO_TIPS.map((t) => (
				<li key={t} className="flex items-start gap-2 text-xs">
					<span aria-hidden className="mt-[5px] size-1.5 shrink-0 bg-primary" />
					{t}
				</li>
			))}
		</ul>
	);
}

/** Before the first photo or the first picture: said once, kept with its day. */
export function AdultBox({
	checked,
	disabled = false,
	onChange,
}: {
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
}) {
	return (
		<Checkbox
			checked={checked}
			disabled={disabled}
			onCheckedChange={(v) => onChange(v === true)}
			className="group/adult flex cursor-pointer items-start gap-4 p-5 text-left ring-1 ring-foreground outline-none ring-inset focus-visible:ring-2"
		>
			<span
				aria-hidden
				className="mt-0.5 flex size-5 shrink-0 items-center justify-center ring-1 ring-foreground ring-inset group-data-checked/adult:bg-primary"
			>
				{checked && <CheckIcon className="size-3 text-primary-foreground" />}
			</span>
			<span className="flex flex-col gap-1">
				<span className="text-base leading-snug">{ADULT_WORDS}</span>
				<span className="text-xs text-muted-foreground">
					A photo is sent to the image service with an outfit when you ask for a
					picture, and nowhere else. You can remove them at any time.
				</span>
			</span>
		</Checkbox>
	);
}

export function PhotoSlots({ profile }: { profile: Profile }) {
	const money = useMoney();
	const { run, busy } = useWrite();
	const adult = profile.adultDay !== null;
	const unpaid = money.on && money.limitUsd === null;
	const open = adult && !unpaid;
	return (
		<div className="flex flex-col gap-7">
			{!adult && (
				<AdultBox
					checked={busy}
					disabled={busy}
					onChange={(v) =>
						v && void run(() => confirmAdult({ data: { agreed: true } }))
					}
				/>
			)}
			{adult && unpaid && <LimitFirst />}
			<div
				inert={!open}
				className={cn(
					"grid grid-cols-2 gap-x-3 gap-y-7 transition-opacity md:grid-cols-4 md:gap-x-4",
					!open && "opacity-50",
				)}
			>
				{REFERENCE_SLOTS.map((r) => (
					<PhotoSlot
						key={r.slot}
						meta={r}
						gender={profile.gender}
						photo={profile.photos.find((x) => x.slot === r.slot)}
					/>
				))}
			</div>
		</div>
	);
}

/** The photo picker holds nothing: each pick is read once and let go. */
const NO_FILES: File[] = [];

/**
 * One reference photo: the example drawing until there is a photo, the photo picked shown at once while it uploads
 * and gets checked, then the check's answer. A refused photo offers Retake, and Keep it (the check can be wrong).
 */
function PhotoSlot({
	meta,
	gender,
	photo,
}: {
	meta: (typeof REFERENCE_SLOTS)[number];
	gender: Gender | null;
	photo?: ReferencePhoto;
}) {
	const { run, busy } = useWrite();
	const [sending, setSending] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const [removing, setRemoving] = useState(false);
	// The picked file, shown while the server resizes and checks it.
	const [preview, setPreview] = useState<string | null>(null);
	const check = photo?.check;
	const picture = photo?.picture ?? null;
	const refused = !sending && check?.status === "refused" && !check.kept;
	const shown = preview ?? (picture && pictureUrl(picture.id, 640));

	const pick = async (file: File) => {
		const url = URL.createObjectURL(file);
		setPreview(url);
		setSending(true);
		setFailed(null);
		try {
			let next: string | undefined;
			// what went wrong is said under the photo, not in a toast far from it
			await run(() =>
				uploadReference(meta.slot, file).then(
					(p) => {
						next = p.photos.find((x) => x.slot === meta.slot)?.picture?.id;
					},
					(e) => setFailed(e instanceof NotKept ? e.message : errorText(e)),
				),
			);
			if (next) {
				// the server's copy takes over once loaded, so the tile never goes blank in between
				const img = new Image();
				img.src = pictureUrl(next, 640);
				await img.decode().catch(() => {});
			}
		} finally {
			setSending(false);
			setPreview(null);
			URL.revokeObjectURL(url);
		}
	};

	return (
		<FileInput
			accept={PHOTO_TYPES}
			onReject={([no]) => no && setFailed(refusedPhoto(no.file))}
			value={NO_FILES}
			onValueChange={([file], change) => {
				change.cancel();
				if (file) void pick(file);
			}}
			className="flex flex-col gap-2"
		>
			<div className="relative">
				<FileInputTrigger className="group relative block aspect-[3/4] w-full cursor-pointer overflow-hidden bg-tile text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground">
					{shown ? (
						<img
							src={shown}
							alt={meta.label}
							onError={(e) => (e.currentTarget.style.visibility = "hidden")}
							onLoad={(e) => (e.currentTarget.style.visibility = "")}
							className={cn(
								"absolute inset-0 size-full object-cover transition-opacity",
								sending && "opacity-60",
							)}
						/>
					) : (
						<>
							<ReferenceExample
								slot={meta.slot}
								gender={gender}
								className="absolute inset-0 size-full text-foreground"
							/>
							<span className="caps absolute bottom-2.5 left-1/2 -translate-x-1/2 bg-card px-2.5 py-1 whitespace-nowrap ring-1 ring-foreground ring-inset">
								+ Add
							</span>
						</>
					)}
					{/* The frame, over the photo: red when refused, black on hover. */}
					<span
						aria-hidden
						className={cn(
							"pointer-events-none absolute inset-0 ring-inset transition-shadow",
							refused
								? "ring-2 ring-destructive"
								: "group-hover:ring-1 group-hover:ring-foreground",
						)}
					/>
					{sending && (
						<span className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-card/90 p-2.5">
							<span className="caps">Checking…</span>
							<span className="relative h-px w-full overflow-hidden bg-foreground/15">
								<span className="photo-check-bar absolute inset-y-0 left-0 bg-primary" />
							</span>
						</span>
					)}
					{!sending && check?.status === "passed" && (
						<span className="caps absolute top-0 right-0 flex items-center gap-1 bg-primary px-2 py-1 text-primary-foreground">
							<CheckIcon className="size-3" /> Good
						</span>
					)}
				</FileInputTrigger>
				{/* Every photo is optional: a photo there can go. Outside the trigger, so it never opens the picker. */}
				{picture && !sending && (
					<ButtonBase
						aria-label={`Remove the ${meta.label.toLowerCase()} photo`}
						disabled={busy}
						onClick={() => setRemoving(true)}
						className="absolute top-0 left-0 flex size-8 items-center justify-center bg-card text-foreground ring-1 ring-foreground ring-inset hover:bg-primary hover:text-primary-foreground"
					>
						<CloseIcon className="size-3.5" />
					</ButtonBase>
				)}
			</div>
			<RemovePhotosDialog
				open={removing}
				onOpenChange={setRemoving}
				title={`Remove the ${meta.label.toLowerCase()} photo?`}
				remove={() => removePhoto({ data: { slot: meta.slot } })}
			/>
			<span className="caps">
				{meta.slot}. {meta.label}
			</span>
			{failed ? (
				<p role="alert" className="text-xs text-destructive">
					{failed}
				</p>
			) : refused ? (
				<div className="photo-check-in flex flex-col gap-2">
					<p className="text-xs text-destructive">
						{check.reason}{" "}
						<span className="text-muted-foreground">
							Not used until you keep it or retake it.
						</span>
					</p>
					<div className="flex gap-2">
						<FileInputTrigger className="caps flex h-8 flex-1 cursor-pointer items-center justify-center bg-primary text-primary-foreground">
							Retake
						</FileInputTrigger>
						<ButtonBase
							disabled={busy}
							onClick={() =>
								void run(() => keepPhoto({ data: { slot: meta.slot } }))
							}
							className="caps h-8 flex-1 ring-1 ring-foreground ring-inset"
						>
							Keep it
						</ButtonBase>
					</div>
				</div>
			) : check?.status === "unchecked" && !sending ? (
				<p className="text-xs text-muted-foreground">{check.reason}</p>
			) : check?.status === "refused" && check.kept && !sending ? (
				<p className="text-xs text-muted-foreground">
					Kept, although the check refused it.
				</p>
			) : (
				<p className="text-xs text-muted-foreground">{meta.hint}</p>
			)}
		</FileInput>
	);
}
