// Who the person is. One file, profile/profile.json, written by the setup interview and read by every
// app, skill and tool. The public repository never has one: its absence is how setup knows that this
// copy belongs to nobody yet.
//
// Three rules:
//   - nothing about a person is written in the code: it is here, or it is asked;
//   - nothing is invented: what the person did not say is null, and the apps say so;
//   - nothing leaks from one person to another: someone who shares the apps starts empty.
//
// No node import here: the browser may read this file too (the server decides what to send it).

import { z } from "zod";

/** The access label: the same word signs in, owns the rows and keys the profile. */
export const PERSON_LABEL = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** What a clock can be set to. Not Intl.supportedValuesOf: it leaves out names that many computers give
 * for their own zone (Asia/Kolkata, Europe/Kyiv). */
const isTimeZone = (v: string) => {
	try {
		return (
			/^(?:UTC|[A-Za-z_]+(?:\/[\w+-]+)+)$/.test(v) &&
			Boolean(new Intl.DateTimeFormat("en", { timeZone: v }))
		);
	} catch {
		return false;
	}
};

const CURRENCIES = new Set(Intl.supportedValuesOf("currency"));

export const isLocale = (v: string) => {
	try {
		return Intl.getCanonicalLocales(v).length === 1;
	} catch {
		return false;
	}
};

export const unitsSchema = z.strictObject({
	/** what they weigh themselves in */
	weight: z.enum(["kg", "lb"]).default("kg"),
	/** what they lift at the gym, when it is not the same: kilos for the body and pounds on the bar is common
	 * in Canada and in the United Kingdom. Left out: as `weight`. */
	gym: z.enum(["kg", "lb"]).optional(),
	height: z.enum(["cm", "ft"]).default("cm"),
	energy: z.enum(["kcal", "kJ"]).default("kcal"),
	distance: z.enum(["km", "mi"]).default("km"),
});

/** Where and how someone lives: safe to share with the other people of the same home. */
const placeShape = {
	/** what the assistant speaks and writes with them, as a BCP 47 tag: "en", "fr", "pt-BR" */
	language: z.string().refine(isLocale, "not a language tag"),
	/** how numbers are written, the order of a date and the clock, never the words: "en-GB", "fr-FR" */
	locale: z.string().refine(isLocale, "not a locale tag"),
	timeZone: z.string().refine(isTimeZone, "not a time zone"),
	/** ISO 3166, two letters */
	country: z.string().regex(/^[A-Z]{2}$/, "two capital letters"),
	currency: z.string().refine((v) => CURRENCIES.has(v), "not a currency code"),
	units: unitsSchema.prefault({}),
	/** 1 is Monday, 7 is Sunday */
	weekStartsOn: z.int().min(1).max(7).default(1),
};

export const personSchema = z.strictObject({
	/** what to call them */
	name: z.string().trim().min(1).max(60),
	/** "she/her", in their own words; null: not said, so the apps never assume */
	pronouns: z.string().trim().min(1).max(40).nullable().default(null),
	...placeShape,
	/**
	 * Standing rules that every module respects, in their own words: "halal food only", "no loans with
	 * interest", "never message anyone for me". Read by the assistant, never overridden by a module.
	 */
	principles: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
	/** which of the chosen modules this person uses; null: all of them */
	uses: z.array(z.string()).nullable().default(null),
	/** the answers to the questions of each module, by module id (module.ts). null: asked, not known. */
	modules: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
});

export type Person = z.output<typeof personSchema>;

export const profileSchema = z
	.strictObject({
		version: z.literal(1),
		/** the name they gave their assistant */
		assistant: z
			.strictObject({ name: z.string().trim().min(1).max(40) })
			.default({ name: "Jarvis" }),
		/** the label of the person this copy belongs to */
		owner: z.string().regex(PERSON_LABEL),
		people: z.record(z.string().regex(PERSON_LABEL), personSchema),
		/** the modules they chose, by id */
		modules: z.array(z.string()).default([]),
	})
	.check((ctx) => {
		const p = ctx.value;
		if (!Object.hasOwn(p.people, p.owner))
			ctx.issues.push({
				code: "custom",
				message: `"${p.owner}" is not in people`,
				path: ["owner"],
				input: p.owner,
			});
		if (new Set(p.modules).size !== p.modules.length)
			ctx.issues.push({
				code: "custom",
				message: "lists a module twice",
				path: ["modules"],
				input: p.modules,
			});
	});

export type Profile = z.output<typeof profileSchema>;
export type ProfileInput = z.input<typeof profileSchema>;

/** What an app knows about someone: the profile's person, or the place alone for anyone else. */
export type Subject = Omit<Person, "name"> & {
	label: string;
	/** null: this person has no entry in the profile */
	name: string | null;
};

/** With no profile at all (a developer's machine, a test): neutral everywhere, nobody's life. */
export const NEUTRAL_PLACE = {
	language: "en",
	locale: "en-GB",
	timeZone: "UTC",
	country: "GB",
	currency: "GBP",
	units: unitsSchema.parse({}),
	weekStartsOn: 1,
} as const satisfies Pick<Person, keyof typeof placeShape>;

const placeOf = (p: Pick<Person, keyof typeof placeShape>) => ({
	language: p.language,
	locale: p.locale,
	timeZone: p.timeZone,
	country: p.country,
	currency: p.currency,
	units: { ...p.units },
	weekStartsOn: p.weekStartsOn,
});

/**
 * The person behind an access label. Someone without an entry (a relative given a code) takes the place
 * of the owner, since they most likely share it, and nothing else: no name, no principle, no answer.
 */
export function subjectOf(profile: Profile | null, label: string): Subject {
	const own =
		profile && Object.hasOwn(profile.people, label)
			? profile.people[label]
			: undefined;
	if (own) return { ...structuredClone(own), label };
	const owner = profile?.people[profile.owner];
	return {
		label,
		name: null,
		pronouns: null,
		...placeOf(owner ?? NEUTRAL_PLACE),
		principles: [],
		uses: null,
		modules: {},
	};
}

/** The labels of the people who use a module. */
export const usersOf = (profile: Profile, module: string): string[] =>
	Object.entries(profile.people)
		.filter(([, person]) => person.uses?.includes(module) ?? true)
		.map(([label]) => label);
