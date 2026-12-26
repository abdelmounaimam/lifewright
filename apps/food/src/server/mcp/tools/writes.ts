// The write tools besides log_food: edit_entry (correct, move, delete or restore a line; move or clear
// a whole meal and undo it), create_food (a food of their own from a label, never twice), log_weight (a
// morning weigh-in). Each writes at once when the request is clear, answers with what changed and how
// to undo it, then where the day or the trend stands.

import { z } from "zod";

import { WEIGHT_KG, weightInRange } from "#/food/bounds";
import type {
	Day,
	Entry,
	Food,
	FoodService,
	FoodState,
	Meal,
	ProgressView,
	Serving,
	UpdateEntryInput,
} from "#/food/contract";
import {
	computedKcal,
	energyCheck,
	KJ_PER_KCAL,
	kcalFromKj,
	labelErrors,
	resolveKcal,
} from "#/food/engine/energy";
import { KG_PER_LB } from "#/food/engine/format";
import { entryNutrients, sumNutrients } from "#/food/engine/nutrients";
import { MESSAGES } from "#/food/engine/progress";
import { normalise } from "#/food/text";
import { FoodError } from "#/server/food/errors";

import { DELETE, data, defineTool, WRITE } from "../define";
import { confirmOldDay, dayArg } from "./dates";
import { listText, mealArg } from "./log";
import { ownWords } from "./own-words";
import {
	carbsFatUnknown,
	clean,
	dayAfterJson,
	dayLine,
	dayWord,
	dec1Trim,
	entryJson,
	foodJson,
	grams,
	int,
	kcal,
	kg,
	lineName,
	lineSpoken,
	quantityText,
	r1,
	rateText,
	spokenName,
	whenText,
} from "./present";
import { resolveQuantity } from "./resolve";
import { format, service, today as todayOf } from "./service";

const refuse = (message: string): never => {
	throw new FoodError("invalid", message);
};

// ---- edit_entry ----

/** On a line logged by portion, a bare quantity above this is probably grams: ask which. */
export const MAX_BARE_PORTIONS = 5;
/** An edit that multiplies the line's kcal by more than this waits for confirm: true. */
export const CONFIRM_KCAL_FACTOR = 5;
/** Lines named one by one in a voice line; more are counted. */
const SAID_LINES = 3;

/** " today", " yesterday", " on Fri 20 Nov": a day after a meal, always said. */
const onDay = (day: Day, today: Day) => whenText(day, today) || " today";

/** "200 g Poulet, filet, sans peau, cru and 1 banana Banane" or "5 lines", with their own words for packaged products. */
async function linesSaid(svc: FoodService, lines: Entry[]): Promise<string> {
	if (lines.length > SAID_LINES) return `${lines.length} lines`;
	const own = await ownWords(svc, lines);
	return listText(lines.map((e) => lineSpoken(e, own.get(e.foodId ?? ""))));
}

const linesOf = (
	v: Awaited<ReturnType<FoodService["day"]>>,
	meal?: Meal,
): Entry[] =>
	v.meals.filter((m) => !meal || m.meal === meal).flatMap((m) => m.entries);

const mealMove = z.strictObject({
	date: dayArg
		.optional()
		.describe("The day of the meal to move, YYYY-MM-DD. Default: today."),
	from: mealArg.describe("The meal whose lines move."),
	to: mealArg.describe("The meal they go to."),
	to_date: dayArg
		.optional()
		.describe("Another day to move them to. Default: the same day."),
});

const mealClear = z.strictObject({
	date: dayArg.optional().describe("YYYY-MM-DD. Default: today."),
	meal: mealArg
		.optional()
		.describe(
			"The meal to clear. Without it, the whole day (that waits for confirm).",
		),
});

export const editEntry = defineTool({
	name: "edit_entry",
	title: "Edit the diary",
	description:
		'Changes their diary after a log. One line, by its entry_id (from get_day or log_food): "it was 150 g, not 200": quantity 150; "move the banana to dinner": meal dinner; "delete the banana": delete true; "put it back": restore true (the same line, same figures). A whole meal in one call: "move the snack to dinner": move_meal {from: "snack", to: "dinner"} (date, to_date optional); "clear lunch": clear_meal {meal: "lunch"} (without meal, the whole day). Undo of a clear: restore_ids, the ids its answer gives. Undo of a logged recipe or saved meal: undo_batches, as the undo of log_food says it. kcal and protein change only on a quick add line. Call it directly when they said what to change, then say the change in one line; the answer is needs_confirmation (nothing changed) only for a change that multiplies a line\'s kcal by more than 5, a date more than 7 days back, or clearing a whole day. Returns what changed, how to undo it, then the day\'s totals.',
	inputSchema: {
		entry_id: z
			.string()
			.min(1)
			.max(200)
			.optional()
			.describe(
				"The line's id, from get_day or log_food. Not with move_meal, clear_meal, restore_ids or undo_batches.",
			),
		quantity: z
			.number()
			.finite()
			.positive()
			.max(5000)
			.optional()
			.describe("The new quantity, in the line's unit unless unit is given."),
		unit: z
			.string()
			.min(1)
			.max(40)
			.optional()
			.describe(
				'"g", "ml", or a portion of the food ("tablespoon", "pot", "banana").',
			),
		meal: mealArg.optional().describe("Move the line to this meal."),
		date: dayArg.optional().describe("Move the line to this day, YYYY-MM-DD."),
		kcal: z
			.number()
			.finite()
			.min(0)
			.max(20000)
			.optional()
			.describe("Quick add lines only: the new kcal."),
		protein: z
			.number()
			.finite()
			.min(0)
			.max(2000)
			.nullable()
			.optional()
			.describe(
				"Quick add lines only: the new grams of protein; null when they do not know it.",
			),
		carbs: z
			.number()
			.finite()
			.min(0)
			.max(2000)
			.nullable()
			.optional()
			.describe(
				"Quick add lines only: the new grams of carbs; null when they do not know them.",
			),
		fat: z
			.number()
			.finite()
			.min(0)
			.max(2000)
			.nullable()
			.optional()
			.describe(
				"Quick add lines only: the new grams of fat; null when they do not know them.",
			),
		delete: z
			.literal(true)
			.optional()
			.describe("true to delete the line (nothing else with it)."),
		restore: z
			.literal(true)
			.optional()
			.describe(
				"true to put back a line deleted by mistake (its entry_id from the delete answer), nothing else with it.",
			),
		move_meal: mealMove
			.optional()
			.describe(
				'Every line of a meal to another meal (and day) in one call: "move the snack to dinner".',
			),
		clear_meal: mealClear
			.optional()
			.describe(
				'Deletes every line of a meal ("clear lunch"), or of the day without meal. Undo with restore_ids.',
			),
		restore_ids: z
			.array(z.string().min(1).max(200))
			.min(1)
			.max(100)
			.optional()
			.describe(
				"The ids a clear_meal or undo_batches answer gave: puts those lines back as they were.",
			),
		undo_batches: z
			.array(z.string().min(1).max(200))
			.min(1)
			.max(10)
			.optional()
			.describe(
				'Takes out every line logged together (a recipe, a saved meal), by batch_id: "take out the cottage pie". From log_food\'s undo, or the batch_id of its lines in get_day. Undo with restore_ids.',
			),
		confirm: z
			.literal(true)
			.optional()
			.describe(
				"true only after they confirmed what an answer needs_confirmation said: a change that multiplies the line's kcal by more than 5, a date more than 7 days back, or clearing a whole day.",
			),
	},
	annotations: DELETE,
	run: async (args) => {
		const svc = service();
		const today = todayOf();
		const changes = [
			args.quantity,
			args.unit,
			args.meal,
			args.date,
			args.kcal,
			args.protein,
			args.carbs,
			args.fat,
		].filter((x) => x !== undefined).length;
		const modes = [
			args.entry_id,
			args.move_meal,
			args.clear_meal,
			args.restore_ids,
			args.undo_batches,
		].filter((x) => x !== undefined).length;
		if (modes !== 1)
			refuse(
				"Give exactly one of entry_id (one line), move_meal, clear_meal, restore_ids or undo_batches.",
			);
		if (
			args.move_meal ||
			args.clear_meal ||
			args.restore_ids ||
			args.undo_batches
		) {
			if (changes || args.delete || args.restore)
				refuse(
					"move_meal, clear_meal, restore_ids and undo_batches go alone (only confirm with them).",
				);
			if (args.undo_batches) return undoBatches(svc, args.undo_batches, today);
			if (args.move_meal)
				return moveWholeMeal(svc, args.move_meal, args.confirm, today);
			if (args.clear_meal)
				return clearWholeMeal(svc, args.clear_meal, args.confirm, today);
			return restoreLines(svc, args.restore_ids as string[], today);
		}
		const id = args.entry_id as string;
		if (args.delete && args.restore) refuse("Delete or restore, not both.");
		if ((args.delete || args.restore) && changes)
			refuse(
				`${args.delete ? "Delete" : "Restore"} alone, or change fields without it.`,
			);
		if (!args.delete && !args.restore && !changes)
			refuse(
				"Nothing to change: give quantity, unit, meal, date, kcal, protein, carbs or fat, or delete: true.",
			);

		// the line by id, whatever its day (deleted lines too, for a restore)
		const found = await svc.entry(id);
		const { deleted, ...before } = found;
		// their words for a packaged product ("oven fries"), never an Open Food Facts name aloud
		const own = (await ownWords(svc, [before])).get(before.foodId ?? "");

		if (args.restore) {
			const back = await svc.restoreEntry(id);
			const view = await svc.day(back.day);
			return data(
				`Put back ${lineSpoken(back, own)} at ${back.meal}${whenText(back.day, today)}. ${dayLine(view, today)}`,
				{
					status: "restored",
					after: entryJson(back),
					undo: { entry_id: back.id, delete: true },
					day: dayAfterJson(view),
				},
			);
		}
		if (deleted)
			refuse(
				`That line (${lineSpoken(before, own)}) is already deleted. To put it back, call edit_entry with restore: true.`,
			);
		if (args.date) {
			const old = confirmOldDay(
				args.date,
				today,
				args.confirm,
				"Nothing was changed.",
			);
			if (old) return old;
		}

		if (args.delete) {
			await svc.deleteEntry(id);
			const view = await svc.day(before.day);
			return data(
				`Deleted ${lineSpoken(before, own)} from ${before.meal}${whenText(before.day, today)}. ${dayLine(view, today)}`,
				{
					status: "deleted",
					before: entryJson(before),
					undo: { entry_id: id, restore: true },
					day: dayAfterJson(view),
				},
			);
		}

		const quick = before.source === "quick";
		const values = [args.kcal, args.protein, args.carbs, args.fat].some(
			(v) => v !== undefined,
		);
		if (values && !quick)
			refuse(
				"kcal, protein, carbs and fat change only on a quick add line. Change the quantity instead.",
			);
		if ((args.quantity !== undefined || args.unit !== undefined) && quick)
			refuse("A quick add line has no quantity: change its kcal or protein.");
		// a line in portions: "15" alone is more likely grams than 15 tablespoons, so ask
		if (
			before.unit === "serving" &&
			args.unit === undefined &&
			args.quantity !== undefined &&
			args.quantity > MAX_BARE_PORTIONS
		)
			refuse(
				`This line is counted in portions (${clean(before.servingLabel ?? "1 portion", 60)}). Is ${format().fmtAmount(args.quantity)} the number of portions, or grams? Ask them, then call again with unit "g" or the portion name.`,
			);

		const patch: UpdateEntryInput = { id };
		if (args.meal) patch.meal = args.meal;
		if (args.date) patch.day = args.date;
		if (args.kcal !== undefined) patch.kcal = args.kcal;
		if (args.protein !== undefined) patch.protein = args.protein;
		// the service's rule: null is unknown; carbs and fat stay unknown until a number is given for
		// either, and clearing both makes them unknown again
		if (args.carbs !== undefined) patch.carbs = args.carbs;
		if (args.fat !== undefined) patch.fat = args.fat;
		let note: string | null = null;
		if (args.unit !== undefined && before.foodId) {
			const food = (await svc.food(before.foodId)).food;
			const q = resolveQuantity(
				food,
				args.quantity ?? before.quantity,
				args.unit,
				(f) => spokenName(f.name, f.source, own),
			);
			patch.quantity = q.quantity;
			patch.unit = q.unit;
			patch.servingId = q.servingId;
			note = q.note;
		} else if (args.quantity !== undefined) patch.quantity = args.quantity;
		// a change that multiplies the line's kcal by more than 5 is said first, never written at once
		if (
			before.foodId &&
			patch.quantity !== undefined &&
			before.nutrients.kcal > 0 &&
			args.confirm !== true
		) {
			const food = (await svc.food(before.foodId)).food;
			const unit = patch.unit ?? before.unit;
			const servingId =
				patch.unit !== undefined ? (patch.servingId ?? null) : before.servingId;
			let next: number | null = null;
			try {
				next = entryNutrients(food, patch.quantity, unit, servingId).nutrients
					.kcal;
			} catch {
				next = null; // the service refuses it with its own message below
			}
			if (next !== null && next > CONFIRM_KCAL_FACTOR * before.nutrients.kcal) {
				const serving =
					unit === "serving"
						? food.servings.find((x) => x.id === servingId)
						: undefined;
				const asked = quantityText({
					...before,
					quantity: patch.quantity,
					unit,
					servingLabel:
						unit === "serving" ? (serving?.label ?? before.servingLabel) : null,
					amount: serving ? serving.amount * patch.quantity : null,
				});
				return data(
					`That takes ${lineName(before, own)} from ${quantityText(before)} (${kcal(before.nutrients.kcal)}) to ${asked} (${kcal(next)}). Check with them; if they confirm, call again with confirm: true. Nothing was changed.`,
					{
						status: "needs_confirmation",
						before: entryJson(before),
						proposed: {
							quantity: patch.quantity,
							unit,
							serving_id: servingId,
							kcal: Math.round(next),
						},
						next: "Say the change to them. Only if they confirm, call edit_entry again with the same arguments and confirm: true.",
					},
				);
			}
		}
		const after = await svc.updateEntry(patch);
		const view = await svc.day(after.day);

		const said: string[] = [];
		if (patch.quantity !== undefined)
			said.push(
				`${quantityText(before)} → ${quantityText(after)} (${int(before.nutrients.kcal)} → ${kcal(after.nutrients.kcal)})`,
			);
		if (patch.kcal !== undefined || patch.protein !== undefined)
			said.push(
				`${int(before.nutrients.kcal)} → ${kcal(after.nutrients.kcal)}, ${after.proteinUnknown ? "protein unknown" : `${grams(after.nutrients.protein)} protein`}`,
			);
		if (patch.carbs !== undefined || patch.fat !== undefined)
			said.push(
				carbsFatUnknown(after)
					? "carbs and fat unknown"
					: `${grams(after.nutrients.carbs)} carbs, ${grams(after.nutrients.fat)} fat`,
			);
		if (after.meal !== before.meal) said.push(`moved to ${after.meal}`);
		if (after.day !== before.day)
			said.push(`moved to ${dayWord(after.day, today)}`);
		let summary = `Changed ${lineName(before, own)} at ${before.meal}${whenText(before.day, today)}: ${said.join(", ") || "saved"}.`;
		if (note) summary += ` Note: ${note}.`;
		summary += ` ${dayLine(view, today)}`;
		// the arguments that put the line back as it was
		const undo: Record<string, unknown> = { entry_id: id };
		if (patch.quantity !== undefined) {
			undo.quantity = before.quantity;
			undo.unit =
				before.unit === "serving"
					? (before.servingId ?? "serving")
					: before.unit;
		}
		if (patch.kcal !== undefined) undo.kcal = before.nutrients.kcal;
		if (patch.protein !== undefined)
			undo.protein = before.proteinUnknown ? null : before.nutrients.protein;
		if (patch.carbs !== undefined || patch.fat !== undefined) {
			const unknown = carbsFatUnknown(before);
			undo.carbs = unknown ? null : before.nutrients.carbs;
			undo.fat = unknown ? null : before.nutrients.fat;
		}
		if (after.meal !== before.meal) undo.meal = before.meal;
		if (after.day !== before.day) undo.date = before.day;
		return data(summary, {
			status: "changed",
			before: entryJson(before),
			after: entryJson(after),
			undo: { ...undo, confirm: true },
			day: dayAfterJson(view),
		});
	},
});

/** move_meal: every line of a meal to another meal (and day), one service call. */
async function moveWholeMeal(
	svc: FoodService,
	m: z.infer<typeof mealMove>,
	confirm: true | undefined,
	today: Day,
) {
	const day = m.date ?? todayOf();
	const toDay = m.to_date ?? day;
	for (const d of new Set([day, toDay])) {
		const old = confirmOldDay(d, today, confirm, "Nothing was moved.");
		if (old) return old;
	}
	if (m.from === m.to && toDay === day)
		refuse(`The lines are already at ${m.to}: give another meal or to_date.`);
	const source = await svc.day(day);
	const lines = linesOf(source, m.from);
	if (lines.length === 0)
		refuse(
			`Nothing is logged at ${m.from}${onDay(day, today)}: nothing to move.`,
		);
	const target = toDay === day ? source : await svc.day(toDay);
	const alreadyThere = linesOf(target, m.to).map((e) => e.id);
	const moved = await svc.moveMeal({
		day,
		from: m.from,
		to: m.to,
		...(toDay !== day ? { toDay } : {}),
	});
	const view = await svc.day(toDay);
	const total = sumNutrients(moved.map((e) => e.nutrients));
	const where =
		toDay === day
			? `${m.from}${whenText(day, today)} to ${m.to}`
			: `${m.from}${onDay(day, today)} to ${m.to}${onDay(toDay, today)}`;
	// back where they were: the whole meal when the target was empty, else line by line
	const undo = alreadyThere.length
		? moved.map((e) => ({ entry_id: e.id, meal: m.from, date: day }))
		: [{ move_meal: { date: toDay, from: m.to, to: m.from, to_date: day } }];
	return data(
		`Moved ${where}: ${await linesSaid(svc, moved)} (${kcal(total.kcal)}). ${dayLine(view, today)}`,
		{
			status: "moved",
			from: { date: day, meal: m.from },
			to: { date: toDay, meal: m.to },
			moved: moved.map(entryJson),
			undo,
			day: dayAfterJson(view),
		},
	);
}

/** clear_meal: deletes every line of a meal (or of the day, after a confirm); restore_ids undoes it. */
async function clearWholeMeal(
	svc: FoodService,
	c: z.infer<typeof mealClear>,
	confirm: true | undefined,
	today: Day,
) {
	const day = c.date ?? todayOf();
	const old = confirmOldDay(day, today, confirm, "Nothing was cleared.");
	if (old) return old;
	const before = await svc.day(day);
	const lines = linesOf(before, c.meal);
	const what = c.meal ?? "the whole day";
	if (lines.length === 0)
		refuse(
			`Nothing is logged${c.meal ? ` at ${c.meal}` : ""}${onDay(day, today)}: nothing to clear.`,
		);
	const total = sumNutrients(lines.map((e) => e.nutrients));
	if (!c.meal && confirm !== true)
		return data(
			`That clears the whole day${onDay(day, today)}: ${lines.length} ${lines.length === 1 ? "line" : "lines"}, ${kcal(total.kcal)}. Check with them; if they confirm, call again with confirm: true. Nothing was cleared.`,
			{
				status: "needs_confirmation",
				date: day,
				lines: lines.length,
				kcal: Math.round(total.kcal),
				next: "Say it to them. Only if they confirm, call edit_entry again with the same clear_meal and confirm: true.",
			},
		);
	const said = await linesSaid(svc, lines);
	const { ids } = await svc.clearMeal({
		day,
		...(c.meal ? { meal: c.meal } : {}),
	});
	const view = await svc.day(day);
	return data(
		`Cleared ${what}${whenText(day, today)}: ${said} (${kcal(total.kcal)}). It can be undone. ${dayLine(view, today)}`,
		{
			status: "cleared",
			date: day,
			meal: c.meal ?? null,
			cleared: lines.map(entryJson),
			restore_ids: ids,
			undo: { restore_ids: ids },
			day: dayAfterJson(view),
		},
	);
}

/** undo_batches: everything a recipe or a saved meal logged, out in one go. */
async function undoBatches(svc: FoodService, batches: string[], today: Day) {
	const ids: string[] = [];
	for (const b of new Set(batches)) ids.push(...(await svc.deleteBatch(b)).ids);
	const lines = await Promise.all(ids.map((id) => svc.entry(id)));
	const days = [...new Set(lines.map((e) => e.day))].sort();
	const views = await Promise.all(days.map((d) => svc.day(d)));
	const phrases = days.map((day) => {
		const of = lines.filter((e) => e.day === day);
		const meals = [...new Set(of.map((e) => e.meal))];
		return `${of.length} ${of.length === 1 ? "line" : "lines"} from ${listText(meals)}${whenText(day, today)} (${kcal(sumNutrients(of.map((e) => e.nutrients)).kcal)})`;
	});
	return data(
		`Took out ${listText(phrases)}. ${views.map((v) => dayLine(v, today)).join(" ")}`,
		{
			status: "deleted",
			deleted: lines.map(entryJson),
			undo: { restore_ids: ids },
			days: views.map(dayAfterJson),
		},
	);
}

/** restore_ids: the lines of a clear back as they were. */
async function restoreLines(svc: FoodService, ids: string[], today: Day) {
	const back = await svc.restoreEntries(ids);
	if (back.length === 0) refuse("Those lines are gone: nothing to put back.");
	// lines of several days (a clear of a week's lines, restored at once): one phrase per day, in
	// the order they come back, then each day's totals
	const days = [...new Set(back.map((e) => e.day))];
	const views = await Promise.all(days.map((d) => svc.day(d)));
	const phrases: string[] = [];
	for (const day of days) {
		const lines = back.filter((e) => e.day === day);
		const meals = [...new Set(lines.map((e) => e.meal))];
		phrases.push(
			`${await linesSaid(svc, lines)} at ${listText(meals)}${whenText(day, today)}`,
		);
	}
	const first = views[0] as Awaited<ReturnType<FoodService["day"]>>;
	return data(
		`Put back ${phrases.join("; ")}. ${views.map((v) => dayLine(v, today)).join(" ")}`,
		{
			status: "restored",
			restored: back.map(entryJson),
			day: dayAfterJson(first),
			...(views.length > 1 ? { days: views.map(dayAfterJson) } : {}),
		},
	);
}

// ---- create_food ----

const STATES = ["raw", "dry", "cooked", "frozen", "drained"] as const;

const LABEL_ERROR_TEXT: Record<string, string> = {
	negative: "a value is negative",
	kcal_over_900: "more than 900 kcal per 100 g is not possible",
	sum_over_105:
		"protein, carbs, fat and fiber add up to more than 105 g per 100 g",
	macro_over_100: "protein, carbs or fat is above 100 g per 100 g",
};

/** "skyr nature|siggi s": a food's name and brand as compared for duplicates. */
const foodKey = (name: string, brand: string | null) =>
	`${normalise(name)}|${normalise(brand ?? "")}`;

/**
 * Their food that a new one would duplicate: same name and brand (normalised), or same barcode. Read
 * from their own foods; a barcode is looked up (their version of a barcode comes first there).
 */
async function existingFood(
	svc: FoodService,
	name: string,
	brand: string | null,
	barcode: string | null,
): Promise<Food | null> {
	const want = foodKey(name, brand);
	const mine = (await svc.foods()).mine.filter((h) => h.source === "custom");
	const same = mine.find((h) => foodKey(h.name, h.brand) === want);
	if (same) return (await svc.food(same.id)).food;
	if (barcode) {
		const b = await svc.lookupBarcode(barcode).catch(() => null);
		if (
			b &&
			(b.status === "found" || b.status === "incomplete") &&
			b.food.source === "custom"
		)
			return b.food;
	}
	return null;
}

export const createFood = defineTool({
	name: "create_food",
	title: "Create a food",
	description:
		'Creates one of their own foods from a nutrition label (a photo they sent, or values they read out), so it can be logged and found again. Values per 100 g (or 100 ml), or per portion with the portion\'s weight. Optional barcode: scanning it later finds this food first. The answer includes the label check (kcal against 4 kcal/g protein and carbs, 9 kcal/g fat): a mismatch is a warning, never corrected silently; kJ typed as kcal (1,500 "kcal" with macros worth about 360) is saved as kcal and said so. A food they already have (same name and brand, or same barcode) is never created twice: the answer is status exists with that food; call again with update: true only if they want its values replaced by this label. Call it as soon as you have the values (no need to ask first): the answer says them back in one line; a value they correct is fixed by calling again with the right values and update: true.',
	inputSchema: {
		name: z
			.string()
			.trim()
			.min(1)
			.max(160)
			.describe(
				'The product name as on the pack: "Wholemeal wrap", "Plain skyr".',
			),
		brand: z
			.string()
			.trim()
			.min(1)
			.max(120)
			.optional()
			.describe("The brand on the pack."),
		barcode: z
			.string()
			.trim()
			.min(6)
			.max(40)
			.optional()
			.describe("The digits under the bars, if visible."),
		basis: z
			.enum(["g", "ml"])
			.optional()
			.describe('"ml" for drinks labelled per 100 ml. Default g.'),
		values_per: z
			.enum(["100", "portion"])
			.optional()
			.describe(
				'"100": values per 100 g or ml (default). "portion": per portion, with portion_size.',
			),
		portion_size: z
			.number()
			.finite()
			.positive()
			.max(5000)
			.optional()
			.describe(
				"Grams (or ml) in one portion: 61 for a wrap. Required with values_per portion.",
			),
		portion_label: z
			.string()
			.trim()
			.min(1)
			.max(60)
			.optional()
			.describe('What one portion is called: "1 wrap", "1 pot", "1 slice".'),
		kcal: z.number().finite().min(0).max(5000),
		protein: z.number().finite().min(0).max(1000).describe("Grams."),
		carbs: z
			.number()
			.finite()
			.min(0)
			.max(1000)
			.describe('Grams of carbohydrates (the whole, not "of which sugars").'),
		fat: z.number().finite().min(0).max(1000).describe("Grams."),
		fiber: z.number().finite().min(0).max(1000).optional(),
		sugars: z.number().finite().min(0).max(1000).optional(),
		sat_fat: z.number().finite().min(0).max(1000).optional(),
		salt: z.number().finite().min(0).max(1000).optional(),
		state: z
			.enum(STATES)
			.optional()
			.describe(
				"How it is weighed: raw, dry (pasta, rice), cooked, frozen, drained.",
			),
		units: z
			.array(
				z.strictObject({
					label: z.string().trim().min(1).max(60).describe('"1 slice"'),
					amount: z
						.number()
						.finite()
						.positive()
						.max(5000)
						.describe("Grams (or ml)."),
				}),
			)
			.max(10)
			.optional()
			.describe(
				'Other portions to log it by: [{label: "1 slice", amount: 30}].',
			),
		update: z
			.literal(true)
			.optional()
			.describe(
				"true to replace the values of their food with the same name (after an answer status exists, or to correct a food just created).",
			),
	},
	annotations: WRITE,
	run: async (args) => {
		const svc = service();
		const unit = args.basis === "ml" ? "ml" : "g";
		const perPortion = args.values_per === "portion";
		if (perPortion && args.portion_size === undefined)
			refuse(
				"Give portion_size (grams in one portion) with values_per portion.",
			);
		const f = perPortion ? 100 / (args.portion_size as number) : 1;
		const v = (x: number | undefined) =>
			x === undefined ? null : Math.round(x * f * 100) / 100;
		const per100 = {
			kcal: v(args.kcal) as number,
			protein: v(args.protein) as number,
			carbs: v(args.carbs) as number,
			fat: v(args.fat) as number,
			fiber: v(args.fiber),
			sugars: v(args.sugars),
			satFat: v(args.sat_fat),
			salt: v(args.salt),
		};
		// kJ typed as kcal is caught before the blocking checks: 1,500 "kcal" with
		// macros worth 359 kcal is 1,500 kJ, saved as 359 kcal and said so
		let kjNote: string | null = null;
		const typed = per100.kcal;
		const resolved = resolveKcal(per100);
		const asKcal = kcalFromKj(typed);
		if (
			resolved.origin === "kj_as_kcal" ||
			(typed > 900 && energyCheck({ ...per100, kcal: asKcal }) === "ok")
		) {
			per100.kcal = Math.round(asKcal * 10) / 10;
			// the figure they typed, per portion when they gave the portion's values ("880 per bar")
			if (perPortion && args.kcal !== undefined) {
				const portion =
					clean(args.portion_label ?? "portion", 40)
						.replace(/\s*\([^)]*\)\s*$/, "")
						.replace(/^(1|an?|une?)\s+/i, "") || "portion";
				kjNote = `${int(args.kcal)} per ${portion} looks like kJ (${int(typed)} per 100 ${unit}): saved as ${kcal(per100.kcal)} per 100 ${unit}, ${kcal(kcalFromKj(args.kcal))} per ${portion} (÷ ${format().fmtNumber(KJ_PER_KCAL, 3)}).`;
			} else
				kjNote = `${int(typed)} looks like kJ: saved as ${kcal(per100.kcal)} (${int(typed)} ÷ ${format().fmtNumber(KJ_PER_KCAL, 3)}).`;
		}
		const errors = labelErrors(per100);
		if (errors.length)
			refuse(
				`These values cannot be right: ${errors.map((e) => LABEL_ERROR_TEXT[e]).join("; ")}. Check the label (per 100 ${unit}${perPortion ? `, from a portion of ${args.portion_size} ${unit}` : ""}). Nothing was saved.`,
			);
		const servings: Serving[] = [];
		const withAmount = (label: string, amount: number) =>
			/\(/.test(label) ? label : `${label} (${dec1Trim(amount)} ${unit})`;
		if (perPortion)
			servings.push({
				id: "serving",
				label: withAmount(
					args.portion_label ?? "1 portion",
					args.portion_size as number,
				),
				amount: args.portion_size as number,
			});
		else if (args.portion_label && args.portion_size)
			servings.push({
				id: "serving",
				label: withAmount(args.portion_label, args.portion_size),
				amount: args.portion_size,
			});
		for (const [i, u] of (args.units ?? []).entries())
			servings.push({
				id: `custom:${i + 1}`,
				label: withAmount(u.label, u.amount),
				amount: u.amount,
			});
		const existing = await existingFood(
			svc,
			args.name,
			args.brand ?? null,
			args.barcode ?? null,
		);
		const shown = `${clean(args.name, 80)}${args.brand ? ` (${clean(args.brand, 40)})` : ""}`;
		if (existing && args.update !== true) {
			const was = existing.per100;
			const sameValues =
				Math.round(was.kcal) === Math.round(per100.kcal) &&
				Math.round(was.protein * 10) === Math.round(per100.protein * 10) &&
				Math.round(was.carbs * 10) === Math.round(per100.carbs * 10) &&
				Math.round(was.fat * 10) === Math.round(per100.fat * 10);
			const known = spokenName(existing.name, existing.source);
			return data(
				sameValues
					? `${known} is already in your foods, with these values (${kcal(was.kcal)} and ${grams(was.protein)} protein per 100 ${unit}). Nothing was created: log it by its name.`
					: `${known} is already in your foods: ${kcal(was.kcal)} and ${grams(was.protein)} protein per 100 ${unit}, where this label says ${kcal(per100.kcal)} and ${grams(per100.protein)}. Nothing was created. If they want its values replaced, call again with update: true.`,
				{
					status: "exists",
					food: foodJson(existing),
					same_values: sameValues,
					next: sameValues
						? "Log it with log_food by its food_id or its name."
						: "Ask them whether to replace its values with this label; only then call create_food again with update: true.",
				},
			);
		}
		const food = await svc.saveFood({
			...(existing ? { id: existing.id } : {}),
			name: args.name,
			brand: args.brand ?? null,
			barcode: args.barcode ?? null,
			basis: unit === "ml" ? "100ml" : "100g",
			per100,
			state: (args.state ?? null) as FoodState,
			servings,
			defaultServingId: servings[0]?.id ?? null,
		});

		const check = energyCheck(per100);
		const macros = computedKcal(per100);
		const warnings: string[] = kjNote ? [kjNote] : [];
		let checkText = kjNote
			? `${kjNote} Then label and macros agree.`
			: "Label and macros agree.";
		if (check === "mismatch" && macros !== null) {
			checkText = `Label kcal don't match the macros: label ${kcal(per100.kcal)}, macros ${kcal(macros)}. Saved with the label value; check the label.`;
			warnings.push(checkText);
		}
		const portions = servings.length
			? ` ${servings.map((s) => clean(s.label, 60)).join(", ")}.`
			: "";
		return data(
			`${existing ? "Updated" : "Created"} ${shown}: ${kcal(per100.kcal)} and ${grams(per100.protein)} protein per 100 ${unit}.${portions} ${checkText}`,
			{
				status: existing ? "updated" : "created",
				food: foodJson(food),
				label_check: {
					status: check,
					label_kcal: r1(per100.kcal),
					macros_kcal: r1(macros),
					...(kjNote
						? {
								typed_kcal: r1(perPortion ? (args.kcal ?? typed) : typed),
								typed_per: perPortion ? "portion" : `100 ${unit}`,
								typed_kcal_per_100: r1(typed),
								read_as: "kJ",
							}
						: {}),
				},
				warnings,
			},
		);
	},
});

// ---- log_weight ----

/**
 * A weigh-in this far from the trend (or, below 5 weigh-ins, from the last one) waits for confirm:
 * true, in case of a typo (64.2 typed 46.2).
 */
export const FAR_FROM_TREND_KG = 3;
/** What the service stores (src/food/bounds.ts, one bound for app, server and MCP): outside it, a
 * number is never saved, even confirmed. */
export { WEIGHT_KG };
/** Above this, a weigh-in is a typo ("642" said for 64.2): the bound itself. */
export const IMPLAUSIBLE_KG = WEIGHT_KG.max;
/** A number this many times the reference (or a fifth of it) is a slipped decimal point. */
const DECIMAL_SLIP = 5;

/**
 * The weigh-in they probably meant when the number cannot be their weight: the decimal point moved one
 * place ("642" → 64.2, "6.42" → 64.2). null when the number is plausible.
 */
export function meantKg(x: number, ref: number | null): number | null {
	const high =
		x > IMPLAUSIBLE_KG || (ref !== null && ref > 0 && x >= DECIMAL_SLIP * ref);
	const low = x < WEIGHT_KG.min || (ref !== null && x <= ref / DECIMAL_SLIP);
	if (!high && !low) return null;
	let y = x;
	while (y > IMPLAUSIBLE_KG) y /= 10;
	while (y < WEIGHT_KG.min) y *= 10;
	return Math.round(y * 10) / 10;
}

/**
 * The weigh-in a new number is checked against while there is no trend: the last one before its
 * day, else the one this call replaces (46.2 typed over 64.2), else the nearest one after it (a back
 * dated 46.2 for yesterday when 64.2 was logged today). null when they never weighed in.
 */
async function nearestWeighIn(
	svc: FoodService,
	upTo: ProgressView,
	day: Day,
	today: Day,
): Promise<number | null> {
	const weighed = [...upTo.points]
		.reverse()
		.filter((pt) => pt.day <= day && pt.weightKg !== null);
	const before = (weighed.find((pt) => pt.day < day) ?? weighed[0])?.weightKg;
	if (before != null) return before;
	if (day >= today) return null;
	// the weigh-ins after the day, nearest first (a year at most: older ones say little)
	const after = await svc.progress({ days: 365, to: today });
	return (
		after.points.find((pt) => pt.day > day && pt.weightKg !== null)?.weightKg ??
		null
	);
}

const weighed = (max: number) =>
	z.number().finite().positive().max(max).optional();

export const logWeight = defineTool({
	name: "log_weight",
	title: "Log weight",
	description:
		'Records their weight for a day (a morning weigh-in, in kg or in lb as they say it), at once when the number is plausible. One weigh-in per day: a second one replaces it, and the answer gives the number it replaced and how to put it back. A number more than 3 kg (6.6 lb) from their trend (or from their last weigh-in while there are fewer than 5), or one that cannot be a weight ("684": did you mean 68.4?), is not saved: the answer is needs_confirmation, and you call again with the number they confirm (confirm: true only if they say the far number is right). Returns the weight trend and weekly rate over the last 28 days. A single weigh-in says little; the trend is what counts.',
	inputSchema: {
		kg: weighed(1000).describe(
			"Kilograms, one decimal, as they said it: 68.4 (a slipped decimal point is asked back, never saved).",
		),
		lb: weighed(2200).describe(
			"Pounds, instead of kg, when they weigh in pounds: 150.8.",
		),
		date: dayArg
			.optional()
			.describe(
				"YYYY-MM-DD. Default: today. More than 7 days back waits for confirm.",
			),
		confirm: z
			.literal(true)
			.optional()
			.describe(
				"true only after they confirmed what an answer needs_confirmation said (a number far from their trend, or a date more than 7 days back).",
			),
	},
	annotations: WRITE,
	run: async (args) => {
		const svc = service();
		const today = todayOf();
		if ((args.kg === undefined) === (args.lb === undefined))
			refuse("Give the weight in kg or in lb, one of them.");
		const inPounds = args.lb !== undefined;
		const typed = (args.lb ?? args.kg) as number;
		const weightKg = inPounds
			? Math.round(typed * KG_PER_LB * 100) / 100
			: typed;
		/** the number as they said it, in the unit they said it in */
		const asSaid = `${dec1Trim(typed)} ${inPounds ? "lb" : "kg"}`;
		const day = args.date ?? today;
		const old = confirmOldDay(day, today, args.confirm, "Nothing was saved.");
		if (old) return old;
		const before = await svc.progress({ days: 28, to: day });
		// the reference: the trend once it exists (the engine's call: 5 weigh-ins in total), else the
		// nearest weigh-in
		const few = before.weight.trendKg === null;
		const ref = few
			? await nearestWeighIn(svc, before, day, today)
			: before.weight.trendKg;
		// a number that cannot be their weight: the slipped decimal point is asked back
		const meant = meantKg(weightKg, ref);
		const storable = weightInRange(weightKg);
		if (meant !== null && (args.confirm !== true || !storable))
			return data(
				`${asSaid} looks like a typo: did you mean ${kg(meant)}? Check with them, then call again with the number they say. Nothing was saved.`,
				{
					status: "needs_confirmation",
					kg: weightKg,
					did_you_mean_kg: meant,
					date: day,
					reference_kg: r1(ref),
					next: storable
						? `Ask them whether they meant ${kg(meant)}. Call log_weight again with the number they confirm; confirm: true only if they say ${asSaid} is right.`
						: `Ask them whether they meant ${kg(meant)}, then call log_weight again with that number. ${asSaid} cannot be saved.`,
				},
			);
		// the weigh-in of that day this one would replace (one per day), said with the check
		const replaced =
			before.points.find((pt) => pt.day === day)?.weightKg ?? null;
		// below 5 weigh-ins with none before that day, the reference is the one it replaces
		const refIsReplaced =
			few &&
			replaced !== null &&
			!before.points.some((pt) => pt.day < day && pt.weightKg !== null);
		if (
			ref !== null &&
			Math.abs(weightKg - ref) > FAR_FROM_TREND_KG &&
			args.confirm !== true
		) {
			const on = dayWord(day, today);
			const from = refIsReplaced
				? `${on}'s weigh-in (${kg(ref)}), which it would replace`
				: `${few ? "your last weigh-in" : "your trend"} (${kg(ref)})${replaced !== null ? ` and would replace ${on}'s ${kg(replaced)}` : ""}`;
			return data(
				`${kg(weightKg)} is ${kg(Math.abs(weightKg - ref))} from ${from}. Check the number with them; if it is right, call again with confirm: true. Nothing was saved.`,
				{
					status: "needs_confirmation",
					kg: weightKg,
					date: day,
					reference_kg: r1(ref),
					reference: refIsReplaced
						? "replaced_weigh_in"
						: few
							? "last_weigh_in"
							: "trend",
					// the weigh-in of that day it would replace, if any
					replaces_kg: replaced,
					next: "Say the number to them. Only if they confirm it, call log_weight again with the same arguments and confirm: true.",
				},
			);
		}
		const w = await svc.logWeight({ day, kg: weightKg });
		// the trend they have now (a back dated weigh-in changes it), the one get_summary also says
		const p = await svc.progress({ days: 28, to: today });
		const parts = [
			`Logged ${kg(w.kg)} for ${dayWord(day, today)}${replaced === null ? "" : `, in place of ${kg(replaced)}`}.`,
		];
		const trend = p.weight.trendKg;
		if (trend === null) parts.push(`${MESSAGES.fewWeighIns}.`);
		else {
			let t = `Trend ${kg(trend)}`;
			if (p.weight.ratePerWeek !== null)
				t += `, ${rateText(p.weight.ratePerWeek)}`;
			else t += ", not enough weigh-ins for a weekly rate yet";
			parts.push(`${t}.`);
		}
		return data(parts.join(" "), {
			status: "logged",
			weight: { date: w.day, kg: w.kg },
			trend_kg: r1(trend),
			rate_per_week_kg: r1(p.weight.ratePerWeek),
			change_28_days_kg: r1(p.weight.changeKg),
			weigh_ins_28_days: p.weight.weighIns,
			// what it took the place of, null for the first weigh-in of that day
			replaced_kg: replaced,
			undo:
				replaced === null
					? "the right number for the same day replaces it; a weigh-in is removed in the app, on Today"
					: `log_weight with kg: ${replaced}, date: "${w.day}" and confirm: true puts back the weigh-in it replaced`,
		});
	},
});
