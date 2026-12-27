// The person: what they said of themselves, their photos, and what they chose for the app. Everything may be missing. A
// photo needs "I am 18 or over, and the photos I add are of me", here and not only on the screen; removed, it is gone.

import { cleanPicture } from "@lifewright/app/pictures";
import { UserError } from "@lifewright/app/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import {
	choices as choiceRows,
	drafts,
	outfits,
	pieces,
	profiles,
	referencePhotos,
	stylistLooks,
	stylistMessages,
} from "#/db/schema";
import { picturesAreOn } from "#/env.server";
import { forgetPicture, keepPicture } from "#/pictures/files.server";
import type { Picture, UserSizes } from "#/rack/contract";
import type { Me } from "#/server/me";

import {
	Choices,
	type ChoicesChange,
	FIRST_STEPS,
	type FirstStep,
	type Measurements,
	personModeOf,
	type Profile,
	type ProfileChange,
	REFERENCE_SLOTS,
	type ReferencePhoto,
	type StepPassed,
	usablePhoto,
} from "./contract";
import { checkPhoto } from "./photo-check.server";

const NO_MEASUREMENTS: Measurements = {
	heightCm: null,
	weightKg: null,
	chestCm: null,
	waistCm: null,
	inseamCm: null,
	words: null,
};

export const NOT_ADULT =
	"First say that you are 18 or over and that these are photos of you.";

export const NO_LIMIT =
	"You have not said yet how much pictures may cost in a month: nothing is paid before you do.";

export const REMOVED_MEANWHILE =
	"You removed your photos while this one was being looked at: it was not kept.";
type Row = typeof profiles.$inferSelect;

const words = (x: unknown) => (typeof x === "string" ? x.trim() : "");
/** Not an answer: null. An empty list is one: "nothing". */
const list = (x: unknown) =>
	Array.isArray(x) ? x.map(words).filter(Boolean) : null;

export function profileOf(me: Me) {
	const { db } = me;

	const row = async () =>
		(await db.select().from(profiles).where(eq(profiles.owner, me.owner)))[0];

	/** The sizes: what they changed in the app, over what they answered at setup. */
	const sizesOf = (own?: Partial<UserSizes>): UserSizes => ({
		top: words(me.answers.topSize) || null,
		trousers: words(me.answers.trouserSize) || null,
		shoeEu: words(me.answers.shoeSize) || null,
		...own,
	});

	async function photos(): Promise<ReferencePhoto[]> {
		const rows = await db
			.select()
			.from(referencePhotos)
			.where(eq(referencePhotos.owner, me.owner));
		return REFERENCE_SLOTS.map(({ slot }) => {
			const at = rows.find((r) => r.slot === slot);
			return {
				slot,
				picture: at?.picture ?? null,
				day: at?.day ?? null,
				check: at?.check ?? null,
			};
		});
	}

	async function read(): Promise<Profile> {
		const [r, all, c] = [await row(), await photos(), await choices()];
		const sizes = sizesOf(r?.sizes);
		const known: Record<FirstStep, readonly unknown[]> = {
			// the side is asked at setup, the rest waits for the day the app opens
			clothes: [c.occasions, c.refuses],
			sizes: [sizes.top, sizes.trousers, sizes.shoeEu],
		};
		return {
			gender: r?.gender ?? null,
			adultDay: r?.adultDay ?? null,
			photos: all,
			mode: personModeOf(all.filter(usablePhoto).map((p) => p.slot)),
			measurements: { ...NO_MEASUREMENTS, ...r?.measurements },
			proportions: r?.proportions ?? null,
			sizes,
			style: r?.style ?? { styles: [], fit: null },
			toAsk: FIRST_STEPS.filter(
				(s) => known[s].every((x) => x === null) && !r?.passed.includes(s),
			),
			doneAt: r?.doneAt?.toISOString() ?? null,
		};
	}

	/** Writes some columns of the one row of this person. */
	async function write(set: Partial<typeof profiles.$inferInsert>) {
		await db
			.insert(profiles)
			.values({
				owner: me.owner,
				measurements: {},
				sizes: {},
				style: { styles: [], fit: null },
				...set,
			})
			.onConflictDoUpdate({ target: profiles.owner, set });
	}

	async function choices(): Promise<Choices> {
		const a = me.answers;
		const [r] = await db
			.select()
			.from(choiceRows)
			.where(eq(choiceRows.owner, me.owner));
		const answered: Choices = {
			side: Choices.shape.side.catch(null).parse(a.side ?? null),
			occasions: list(a.occasions),
			refuses: list(a.refuses),
			budget: typeof a.budget === "number" ? a.budget : null,
			budgetBy: Choices.shape.budgetBy.catch(null).parse(a.budgetBy ?? null),
			monthlyLimitUsd:
				typeof a.pictureLimit === "number" ? a.pictureLimit : null,
			street: "",
			follows: words(a.follows) || null,
		};
		return { ...answered, ...r?.chosen };
	}

	return {
		read,
		photos,
		choices,

		async change(change: ProfileChange): Promise<Profile> {
			await db.transaction(async (tx) => {
				const mine = profileOf(me.within(tx));
				const r = await mine.row();
				await mine.write({
					...(change.gender !== undefined ? { gender: change.gender } : {}),
					...(change.proportions !== undefined
						? { proportions: change.proportions }
						: {}),
					...(change.style ? { style: change.style } : {}),
					...(change.measurements
						? { measurements: { ...r?.measurements, ...change.measurements } }
						: {}),
					...(change.sizes ? { sizes: { ...r?.sizes, ...change.sizes } } : {}),
				});
			});
			return read();
		},
		row,
		write,

		async confirmAdult(): Promise<Profile> {
			// the first day it was said stays
			if (!(await row())?.adultDay) await write({ adultDay: me.today });
			return read();
		},

		/** Refuses, before anything is read or paid, for someone who has not said it. */
		async mustBeAdult() {
			if (!(await row())?.adultDay) throw new UserError("conflict", NOT_ADULT);
		},

		/** One of the four photos: cleaned, looked at when there is a key, kept. It takes the place of the one before. */
		async addPhoto(slot: number, bytes: Uint8Array): Promise<Profile> {
			if (!REFERENCE_SLOTS.some((r) => r.slot === slot))
				throw new UserError("invalid", "There are four photos, 1 to 4.");
			await this.mustBeAdult();
			// it is looked at on their key: nothing is paid before they said how much may be
			if (picturesAreOn() && (await choices()).monthlyLimitUsd === null)
				throw new UserError("conflict", NO_LIMIT);
			const removals = async (r: Promise<Row[]>) =>
				(await r)[0]?.photoRemovals[slot] ?? 0;
			const of = eq(profiles.owner, me.owner);
			const then = await removals(db.select().from(profiles).where(of));
			// nothing of it is written while it is looked at
			const clean = await cleanPicture(bytes);
			const check = await checkPhoto(me, slot, clean);
			await db.transaction(async (tx) => {
				const on = me.within(tx);
				// a removal goes before or after this, never in the middle
				const now = tx.select().from(profiles).where(of).for("update");
				if ((await removals(now)) !== then)
					throw new UserError("conflict", REMOVED_MEANWHILE);
				const picture = await keepPicture(on, clean);
				const [before] = await tx
					.select()
					.from(referencePhotos)
					.where(
						and(
							eq(referencePhotos.owner, me.owner),
							eq(referencePhotos.slot, slot),
						),
					);
				const next = { picture, check, day: me.today };
				await tx
					.insert(referencePhotos)
					.values({ owner: me.owner, slot, ...next })
					.onConflictDoUpdate({
						target: [referencePhotos.owner, referencePhotos.slot],
						set: next,
					});
				if (before) await erase(on, [before.picture]);
			});
			return read();
		},

		async keepPhoto(slot: number): Promise<Profile> {
			await db
				.update(referencePhotos)
				.set({
					check: sql`${referencePhotos.check} || '{"kept": true}'::jsonb`,
				})
				.where(
					and(
						eq(referencePhotos.owner, me.owner),
						eq(referencePhotos.slot, slot),
					),
				);
			return read();
		},

		/** The rows and the files go in one transaction: nothing of them is left in the database. */
		async removePhotos(slots: readonly number[]): Promise<Profile> {
			await db.transaction(async (tx) => {
				const on = me.within(tx);
				const of = eq(profiles.owner, me.owner);
				const [r] = await tx.select().from(profiles).where(of).for("update");
				// a photo that is being looked at now sees this, and is not kept
				if (r)
					await tx
						.update(profiles)
						.set({
							photoRemovals: {
								...r.photoRemovals,
								...Object.fromEntries(
									slots.map((s) => [s, (r.photoRemovals[s] ?? 0) + 1]),
								),
							},
						})
						.where(of);
				const rows = await tx
					.delete(referencePhotos)
					.where(
						and(
							eq(referencePhotos.owner, me.owner),
							inArray(referencePhotos.slot, [...slots]),
						),
					)
					.returning();
				await erase(
					on,
					rows.map((r) => r.picture),
				);
			});
			return read();
		},

		/** A step of the first visit is behind them, whatever was said in it. */
		async pass(
			step: FirstStep,
			said: Omit<StepPassed, "step">,
		): Promise<Profile> {
			await db.transaction(async (tx) => {
				const mine = profileOf(me.within(tx));
				if (said.profile) await mine.change(said.profile);
				if (said.choices) await mine.changeChoices(said.choices);
				const passed = (await mine.row())?.passed ?? [];
				await mine.write({ passed: [...new Set([...passed, step])] });
			});
			return read();
		},

		async finish(): Promise<Profile> {
			await write({ doneAt: new Date() });
			return read();
		},

		async changeChoices(change: ChoicesChange): Promise<Choices> {
			const set = Choices.partial().parse(change);
			await db
				.insert(choiceRows)
				.values({ owner: me.owner, chosen: set })
				.onConflictDoUpdate({
					target: choiceRows.owner,
					set: { chosen: sql`${choiceRows.chosen} || excluded.chosen` },
				});
			return choices();
		},
	};
}

/** Where each answer of setup is kept once it was changed in the app: over the answer. */
const CHOICE_OF: Record<string, keyof Choices> = {
	side: "side",
	occasions: "occasions",
	refuses: "refuses",
	budget: "budget",
	budgetBy: "budgetBy",
	pictureLimit: "monthlyLimitUsd",
	follows: "follows",
};
const SIZE_OF: Record<string, keyof UserSizes> = {
	topSize: "top",
	trouserSize: "trousers",
	shoeSize: "shoeEu",
};

/** They told their assistant something newer: what the app kept over that answer goes, and the answer is read again. */
export async function answersChanged(me: Me, was: Me["answers"]) {
	const kept = (of: Record<string, string>) =>
		Object.keys(was).flatMap((id) => of[id] ?? []);
	const [chosen, sizes] = [kept(CHOICE_OF), kept(SIZE_OF)];
	/** jsonb without these keys */
	const less = (column: AnyPgColumn, keys: string[]) =>
		sql`${column} - array[${sql.join(
			keys.map((k) => sql`${k}`),
			sql`, `,
		)}]::text[]`;
	if (chosen.length)
		await me.db
			.update(choiceRows)
			.set({ chosen: less(choiceRows.chosen, chosen) })
			.where(eq(choiceRows.owner, me.owner));
	if (sizes.length)
		await me.db
			.update(profiles)
			.set({ sizes: less(profiles.sizes, sizes) })
			.where(eq(profiles.owner, me.owner));
}

/** Where else a picture of theirs is named: the same photo sent for a piece, and what was made from that piece. */
const ELSEWHERE = [
	[pieces, "colours"],
	[drafts, "photos"],
	[drafts, "found"],
	[outfits, "pieces"],
	[stylistLooks, "items"],
	[stylistMessages, "blocks"],
] as const;

/** `value` without the picture: out of a list, null anywhere else. */
function without(value: unknown, id: string): unknown {
	const is = (x: unknown) => (x as { id?: unknown } | null)?.id === id;
	if (Array.isArray(value))
		return value.filter((x) => !is(x)).map((x) => without(x, id));
	return typeof value === "object" && value !== null
		? Object.fromEntries(
				Object.entries(value).map(([k, v]) => [
					k,
					is(v) ? null : without(v, id),
				]),
			)
		: value;
}

/** Takes photos away for good, with whatever names them, unless another of the four slots still shows the same file. */
async function erase(on: Me, pictures: readonly Picture[]) {
	const { db, owner } = on;
	const still = await db
		.select({ picture: referencePhotos.picture })
		.from(referencePhotos)
		.where(eq(referencePhotos.owner, owner));
	for (const { id } of pictures) {
		if (still.some((s) => s.picture.id === id)) continue;
		for (const [table, name] of ELSEWHERE) {
			// every one of them has an id, an owner and that column
			const t = table as typeof pieces;
			const column = t[name as "colours"];
			const rows = await db
				.select({ id: t.id, value: column })
				.from(t)
				.where(
					and(eq(t.owner, owner), sql`strpos(${column}::text, ${id}) > 0`),
				);
			for (const r of rows)
				await db
					.update(t)
					.set({ [name]: without(r.value, id) })
					.where(eq(t.id, r.id));
		}
		await on.files.erase(id);
		forgetPicture(id);
	}
}
