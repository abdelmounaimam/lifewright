// What a person tells about themselves so that a picture looks like them: their photos, their body, their sizes, their
// taste. Everything may be left out. Types and limits: the browser reads this file.

import { z } from "zod";

import { daySchema, type Picture, UserSizes } from "#/rack/contract";

/** Drives the prompt's wording (man, woman, person; he, she, they). */
export const GENDERS = ["man", "woman", "unspecified"] as const;
export const Gender = z.enum(GENDERS);
export type Gender = z.infer<typeof Gender>;

/**
 * The body shapes of the proportions step, drawn as figures. Each gender sees its own set (SHAPES_FOR); "rather not
 * say" sees a neutral one.
 */
export const BODY_SHAPES = [
	"slim",
	"average",
	"athletic",
	"broad",
	"heavier",
	"rounder",
	"rectangle",
	"pear",
	"inverted_triangle",
	"hourglass",
	"round",
] as const;
export const BodyShape = z.enum(BODY_SHAPES);
export type BodyShape = z.infer<typeof BodyShape>;

export const SHAPES_FOR: Record<Gender, readonly BodyShape[]> = {
	man: ["slim", "average", "athletic", "broad", "heavier", "rounder"],
	woman: ["rectangle", "pear", "inverted_triangle", "hourglass", "round"],
	unspecified: ["slim", "average", "athletic", "pear", "round"],
};

export const SHAPE_LABEL: Record<BodyShape, string> = {
	slim: "Slim",
	average: "Average",
	athletic: "Athletic",
	broad: "Broad shoulders",
	heavier: "Heavier",
	rounder: "Rounder middle",
	rectangle: "Rectangle",
	pear: "Pear",
	inverted_triangle: "Inverted triangle",
	hourglass: "Hourglass",
	round: "Round",
};

/**
 * The qualitative proportions, a few steps each, from one end to the other. No number is needed: they are what the
 * figure is drawn from and what the prompt says in words. `height` only counts when no height in cm is given.
 */
export const PROPORTION_STEPS = {
	height: ["petite", "average", "tall"],
	shoulders: [
		"narrow",
		"slightly_narrow",
		"average",
		"slightly_broad",
		"broad",
	],
	waist: ["flat", "slight", "soft", "full", "round"],
	hips: ["narrow", "slightly_narrow", "average", "slightly_wide", "wide"],
	legs: ["short", "average", "long"],
	arms: ["slim", "average", "toned", "strong"],
} as const;
export type ProportionKey = keyof typeof PROPORTION_STEPS;
export const PROPORTION_KEYS = Object.keys(PROPORTION_STEPS) as ProportionKey[];

export const Proportions = z.object({
	shape: BodyShape,
	height: z.enum(PROPORTION_STEPS.height),
	shoulders: z.enum(PROPORTION_STEPS.shoulders),
	waist: z.enum(PROPORTION_STEPS.waist),
	hips: z.enum(PROPORTION_STEPS.hips),
	legs: z.enum(PROPORTION_STEPS.legs),
	arms: z.enum(PROPORTION_STEPS.arms),
});
export type Proportions = z.infer<typeof Proportions>;

/** What the controls are set to when a shape is picked; the person adjusts from there. */
export const SHAPE_PRESETS: Record<
	BodyShape,
	Omit<Proportions, "shape" | "height">
> = {
	slim: {
		shoulders: "slightly_narrow",
		waist: "flat",
		hips: "slightly_narrow",
		legs: "average",
		arms: "slim",
	},
	average: {
		shoulders: "average",
		waist: "slight",
		hips: "average",
		legs: "average",
		arms: "average",
	},
	athletic: {
		shoulders: "slightly_broad",
		waist: "flat",
		hips: "average",
		legs: "average",
		arms: "toned",
	},
	broad: {
		shoulders: "broad",
		waist: "slight",
		hips: "average",
		legs: "average",
		arms: "strong",
	},
	heavier: {
		shoulders: "slightly_broad",
		waist: "full",
		hips: "slightly_wide",
		legs: "average",
		arms: "toned",
	},
	rounder: {
		shoulders: "average",
		waist: "round",
		hips: "average",
		legs: "average",
		arms: "average",
	},
	rectangle: {
		shoulders: "average",
		waist: "slight",
		hips: "average",
		legs: "average",
		arms: "average",
	},
	pear: {
		shoulders: "slightly_narrow",
		waist: "slight",
		hips: "wide",
		legs: "average",
		arms: "average",
	},
	inverted_triangle: {
		shoulders: "broad",
		waist: "slight",
		hips: "slightly_narrow",
		legs: "average",
		arms: "average",
	},
	hourglass: {
		shoulders: "slightly_broad",
		waist: "flat",
		hips: "slightly_wide",
		legs: "average",
		arms: "average",
	},
	round: {
		shoulders: "average",
		waist: "round",
		hips: "slightly_wide",
		legs: "average",
		arms: "toned",
	},
};

export const proportionsFor = (
	shape: BodyShape,
	height: Proportions["height"] = "average",
): Proportions => ({
	shape,
	height,
	...SHAPE_PRESETS[shape],
});

/** How the image model sees the person, from the photos there are (see personModeOf). */
export const PERSON_MODES = ["mannequin", "face", "body", "full"] as const;
export const PersonMode = z.enum(PERSON_MODES);
export type PersonMode = z.infer<typeof PersonMode>;

export const PREFERRED_FITS = ["slim", "regular", "oversized"] as const;
export const PreferredFit = z.enum(PREFERRED_FITS);
export type PreferredFit = z.infer<typeof PreferredFit>;

/** `styles` empty means both, or not said: the fitting room then opens on all of them. */
export const StylePrefs = z.object({
	styles: z.array(z.enum(["casual", "gym"])),
	fit: PreferredFit.nullable(),
});
export type StylePrefs = z.infer<typeof StylePrefs>;

/** Always kept in centimetres and kilos; a screen shows them in the units of the person. */
export const BODY_RANGES = {
	heightCm: [120, 230],
	weightKg: [30, 250],
	chestCm: [60, 180],
	waistCm: [50, 180],
	inseamCm: [50, 110],
} as const;

const within = ([min, max]: readonly [number, number]) =>
	z.number().min(min).max(max).nullable();

export const Measurements = z.object({
	heightCm: within(BODY_RANGES.heightCm),
	weightKg: within(BODY_RANGES.weightKg),
	chestCm: within(BODY_RANGES.chestCm),
	waistCm: within(BODY_RANGES.waistCm),
	inseamCm: within(BODY_RANGES.inseamCm),
	/** their build in their own words */
	words: z.string().trim().max(400).nullable(),
});
export type Measurements = z.infer<typeof Measurements>;

export const TOP_SIZES = ["XS", "S", "M", "L", "XL", "2XL", "3XL"] as const;
/** Waist in inches (W26 to W40) or French / EU trouser sizes (34 to 50), as `trouserSize`. */
export const WAIST_SIZES = Array.from({ length: 15 }, (_, i) => `W${26 + i}`);
export const EU_TROUSER_SIZES = Array.from({ length: 9 }, (_, i) =>
	String(34 + i * 2),
);
/** Whole EU shoe sizes; a half ("42.5") or a third ("42 1/3", "42 2/3") can be added to each. */
export const SHOE_SIZES = Array.from({ length: 14 }, (_, i) => 35 + i);
export const SHOE_FRACTIONS = ["", " 1/3", ".5", " 2/3"] as const;

/** The four photos, any of them or none: a face gives the face, a full body gives the body. */
export const REFERENCE_SLOTS = [
	{
		slot: 1,
		kind: "face",
		label: "Face, front",
		hint: "Close-up, facing the window, neutral face, no glasses or cap.",
	},
	{
		slot: 2,
		kind: "face",
		label: "Face, three-quarter",
		hint: "Same light, head turned about 45 degrees.",
	},
	{
		slot: 3,
		kind: "body",
		label: "Full body, front",
		hint: "Head to toe, phone at waist height about 3 m away (or a timer), arms slightly away from the body.",
	},
	{
		slot: 4,
		kind: "body",
		label: "Full body, side",
		hint: "Same setup, turned side on, natural posture.",
	},
] as const;

export const FACE_SLOTS: readonly number[] = REFERENCE_SLOTS.filter(
	(r) => r.kind === "face",
).map((r) => r.slot);
export const BODY_SLOTS: readonly number[] = REFERENCE_SLOTS.filter(
	(r) => r.kind === "body",
).map((r) => r.slot);

export function personModeOf(slots: readonly number[]): PersonMode {
	const face = slots.some((s) => FACE_SLOTS.includes(s));
	const body = slots.some((s) => BODY_SLOTS.includes(s));
	return face && body ? "full" : face ? "face" : body ? "body" : "mannequin";
}

/** What the person is told about a mode (photo step, Review, outfit page). */
export const PERSON_MODE_TEXT: Record<
	PersonMode,
	{ title: string; hint: string | null }
> = {
	mannequin: {
		title: "Generated on a mannequin",
		hint: "Add a face photo to see yourself.",
	},
	face: {
		title: "Your face, your proportions",
		hint: "Add a full body photo for a closer fit.",
	},
	body: {
		title: "Your body, a neutral face",
		hint: "Add a face photo to see yourself.",
	},
	full: { title: "Generated from your photos", hint: null },
};

/** Tips shown with every photo slot. */
export const PHOTO_TIPS = [
	"Daylight, facing a window",
	"Fitted plain clothes",
	"Plain background",
	"No mirror selfie, no filter",
] as const;

/** What the check of a photo said. unchecked: no key, or the check did not answer; it blocks nothing. */
export const PhotoCheck = z.object({
	status: z.enum(["passed", "refused", "unchecked"]),
	reason: z.string().nullable(),
	/** the person kept a photo the check refused: the check can be wrong */
	kept: z.boolean(),
});
export type PhotoCheck = z.infer<typeof PhotoCheck>;

export type ReferencePhoto = {
	slot: number;
	picture: Picture | null;
	day: string | null;
	check: PhotoCheck | null;
};

/** The photos the image model gets: there, and not refused (unless the person kept it). */
export const usablePhoto = (r: ReferencePhoto) =>
	r.picture !== null && !(r.check?.status === "refused" && !r.check.kept);

/**
 * What the first visit asks, in order, and only when setup knows nothing of it. None is required: each can be passed.
 * Who they are, their photos and their shape serve the pictures alone: they are asked at the first one.
 */
export const FIRST_STEPS = ["clothes", "sizes"] as const;
export const FirstStep = z.enum(FIRST_STEPS);
export type FirstStep = z.infer<typeof FirstStep>;

/** Said once, before the first photo or the first picture, and kept with its day. */
export const ADULT_WORDS = "I am 18 or over, and the photos I add are of me.";

export type Profile = {
	/** null: not said yet. The picture then speaks of "the person" */
	gender: Gender | null;
	/** what they agreed to with ADULT_WORDS; null: no photo is taken and no picture is made */
	adultDay: string | null;
	photos: ReferencePhoto[];
	/** how the next picture is made, from the photos there are */
	mode: PersonMode;
	measurements: Measurements;
	proportions: Proportions | null;
	sizes: UserSizes;
	style: StylePrefs;
	/** what the first visit still asks: nothing is known of it, and it was not passed */
	toAsk: FirstStep[];
	/** the first visit is over */
	doneAt: string | null;
};

/**
 * What is true of a photo that was removed, for the screen that removes and for the assistant: `gone`, then `elsewhere`. The words
 * are those of packages/app/AGENTS.md, "Pictures".
 */
export const PHOTOS_GONE = {
	gone: "They are gone from the app, for good.",
	elsewhere:
		"The backups already made still have them. The command pnpm lw backup wardrobe makes new ones and takes the photos out of those on your computer. If your private repository keeps the backups, its history still has the photos in those of earlier days, on this computer and on GitHub: only making that history again without them takes them out. An old backup that is restored brings them back.",
} as const;

/** Only what is sent changes. */
export const ProfileChange = z.object({
	gender: Gender.nullable().optional(),
	measurements: Measurements.partial().optional(),
	proportions: Proportions.nullable().optional(),
	sizes: UserSizes.partial().optional(),
	style: StylePrefs.optional(),
});
export type ProfileChange = z.infer<typeof ProfileChange>;

// ---------- What they chose for the app (the questions of module.json, then Settings) ----------

export const SIDES = ["women", "men", "both"] as const;
const lines = z.array(z.string().trim().min(1).max(120)).max(30);

/** null everywhere: not said yet. It is never read as "nothing", nor as zero. */
export const Choices = z.object({
	/** null: the clothes of both sides are looked at */
	side: z.enum(SIDES).nullable(),
	occasions: lines.nullable(),
	/** what they refuse to wear */
	refuses: lines.nullable(),
	/** for the clothes of their list, in their currency; null: no bar is shown */
	budget: z.number().min(0).max(1_000_000).nullable(),
	budgetBy: daySchema.nullable(),
	/** what pictures may cost in one month, in dollars, the currency of the bill. 0 stops them; null: asked before
	 * the first one, and nothing is paid until then */
	monthlyLimitUsd: z.number().min(0).max(1000).nullable(),
	/** the background of the "street" setting, in their words; empty: a quiet street, nowhere in particular */
	street: z.string().trim().max(200),
	/** someone they follow for clothes */
	follows: z.string().trim().max(200).nullable(),
});
export type Choices = z.infer<typeof Choices>;
export const ChoicesChange = Choices.partial();
export type ChoicesChange = z.infer<typeof ChoicesChange>;

/** A step of the first visit, with what was said in it. */
export const StepPassed = z.object({
	step: FirstStep,
	profile: ProfileChange.optional(),
	choices: ChoicesChange.optional(),
});
export type StepPassed = z.infer<typeof StepPassed>;
