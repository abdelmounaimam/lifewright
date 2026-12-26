// The main scenarios of the tools on the real service, at a fixed instant (Sat 21 Nov 2026, 12:30 in
// Berlin). The fake service of mcp-tools.test.ts has no date bounds, no restore window and no owner: these
// run through all three, with the service's own messages.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { as, close, open, TODAY } from "./real-kit.ts";
import { NOON, sp } from "./test-kit.ts";

const NOW = new Date(NOON);
const NIGHT = "2026-11-21T21:00:00+01:00";

before(open);
after(close);

test("log by query, then edit, delete and restore, on the real service", async () => {
	const c = await as("real-log");
	try {
		const r = await c.call("log_food", {
			items: [{ query: "blanc de poulet", quantity: 200, unit: "g" }],
			meal: "lunch",
		});
		assert.equal(r.error, false, r.out[0]);
		assert.equal(c.json(r).status, "logged", r.out[0]);
		assert.match(
			sp(r.out[0]),
			/^Logged 200 g .*oulet.* at lunch: \d+ kcal, \d+ g protein\. Today: /,
		);
		const id = c.json(r).logged[0].id as string;

		const q = await c.call("edit_entry", { entry_id: id, quantity: 150 });
		assert.equal(c.json(q).status, "changed", q.out[0]);
		assert.equal(c.json(q).after.quantity, 150);
		assert.match(sp(q.out[0]), /200 g → 150 g/);

		const d = await c.call("edit_entry", { entry_id: id, delete: true });
		assert.equal(c.json(d).status, "deleted", d.out[0]);
		assert.equal((await c.svc.day()).entryCount, 0);
		const again = await c.call("edit_entry", { entry_id: id, delete: true });
		assert.equal(again.error, true);
		assert.match(again.out[0] ?? "", /already deleted/);

		const back = await c.call("edit_entry", { entry_id: id, restore: true });
		assert.equal(c.json(back).status, "restored", back.out[0]);
		assert.equal((await c.svc.day()).entryCount, 1);
	} finally {
		await c.close();
	}
});

test("a saved meal and a quick add marked estimated", async () => {
	const c = await as("real-meals");
	try {
		const m = await c.call("log_food", { items: [{ saved_meal: "E1" }] });
		assert.equal(c.json(m).status, "logged", m.out[0]);
		assert.match(m.out[0] ?? "", /^Logged E1 /);
		assert.ok(
			c.json(m).logged.every((e: { meal: string }) => e.meal === "dinner"),
		);
		const k = await c.call("log_food", {
			items: [{ quick_add: { label: "Kebab", kcal: 900, estimated: true } }],
			meal: "dinner",
		});
		assert.equal(c.json(k).status, "logged");
		assert.match(
			sp(k.out[0]),
			/^Logged Kebab \(estimate\) at dinner: about 900 kcal\./,
		);
		assert.match(sp(k.out[0]), /1 item without protein/);
	} finally {
		await c.close();
	}
});

test("move a meal and clear a meal in one call each, undone in one call", async () => {
	let clock = () => NOW;
	const c = await as("real-move", { at: () => clock() });
	try {
		const add = await c.call("log_food", {
			items: [
				{ query: "banane", quantity: 1 },
				{ query: "huile d'olive", quantity: 10, unit: "g" },
			],
			meal: "snack",
		});
		assert.equal(c.json(add).status, "logged", add.out[0]);
		const mv = await c.call("edit_entry", {
			move_meal: { from: "snack", to: "dinner" },
		});
		assert.equal(mv.error, false, mv.out[0]);
		assert.match(
			sp(mv.out[0]),
			/^Moved snack to dinner: .+ \(\d+ kcal\)\. Today: /,
		);
		let day = await c.svc.day();
		assert.equal(day.meals.find((m) => m.meal === "dinner")?.entries.length, 2);
		assert.equal(day.meals.find((m) => m.meal === "snack")?.entries.length, 0);
		// back in one call (dinner was empty)
		const undo = await c.call("edit_entry", c.json(mv).undo[0]);
		assert.equal(c.json(undo).status, "moved", undo.out[0]);
		day = await c.svc.day();
		assert.equal(day.meals.find((m) => m.meal === "snack")?.entries.length, 2);

		const cl = await c.call("edit_entry", { clear_meal: { meal: "snack" } });
		assert.equal(c.json(cl).status, "cleared", cl.out[0]);
		assert.equal((await c.svc.day()).entryCount, 0);
		const ids = c.json(cl).restore_ids as string[];
		assert.equal(ids.length, 2);
		const back = await c.call("edit_entry", { restore_ids: ids });
		assert.equal(c.json(back).status, "restored", back.out[0]);
		assert.equal((await c.svc.day()).entryCount, 2);

		// past the restore window (24 h), the service refuses, said as is
		await c.call("edit_entry", { clear_meal: { meal: "snack" } });
		const ids2 = (await c.svc.day()).entryCount === 0 ? ids : [];
		clock = () => new Date(NOW.getTime() + 25 * 3600 * 1000);
		try {
			const late = await c.call("edit_entry", { restore_ids: ids2 });
			assert.equal(late.error, true);
			assert.match(late.out[0] ?? "", /too old to undo/);
		} finally {
			clock = () => NOW;
		}
		// nothing at breakfast: said, nothing written
		const none = await c.call("edit_entry", {
			move_meal: { from: "breakfast", to: "lunch" },
		});
		assert.equal(none.error, true);
	} finally {
		await c.close();
	}
});

test("owner scope: another owner's line is not found", async () => {
	const mine = await as("real-owner-a");
	let id: string;
	try {
		const r = await mine.call("log_food", {
			items: [{ query: "banane", quantity: 1 }],
		});
		id = mine.json(r).logged[0].id;
	} finally {
		await mine.close();
	}
	const other = await as("real-owner-b");
	try {
		for (const args of [
			{ entry_id: id, quantity: 2 },
			{ entry_id: id, delete: true },
			{ restore_ids: [id] },
		]) {
			const r = await other.call("edit_entry", args);
			assert.equal(r.error, true, JSON.stringify(args));
			assert.equal(r.out[0], "That entry is gone.");
		}
	} finally {
		await other.close();
	}
});

test("create_food twice gives the food they have; log_weight asks back a typo and '642'", async () => {
	const c = await as("real-create", { fresh: true });
	try {
		const label = {
			name: "Skyr nature test",
			brand: "Test",
			kcal: 63,
			protein: 11,
			carbs: 4,
			fat: 0.2,
		};
		const made = await c.call("create_food", label);
		assert.equal(c.json(made).status, "created", made.out[0]);
		const twice = await c.call("create_food", label);
		assert.equal(c.json(twice).status, "exists", twice.out[0]);
		const log = await c.call("log_food", {
			items: [{ query: "skyr nature test", quantity: 150, unit: "g" }],
		});
		assert.equal(c.json(log).status, "logged", log.out[0]);

		await c.call("log_weight", { kg: 64.2, date: "2026-11-20" });
		const typo = await c.call("log_weight", { kg: 46.2 });
		assert.equal(c.json(typo).status, "needs_confirmation");
		const slip = await c.call("log_weight", { kg: 642 });
		assert.equal(c.json(slip).status, "needs_confirmation");
		assert.equal(c.json(slip).did_you_mean_kg, 64.2);
		const forced = await c.call("log_weight", { kg: 642, confirm: true });
		assert.equal(c.json(forced).status, "needs_confirmation");
	} finally {
		await c.close();
	}
});

test("dates: never after tomorrow, never over a year back; more than 7 days back waits for confirm", async () => {
	const c = await as("real-dates", { fresh: true });
	try {
		const item = { quick_add: { label: "Test", kcal: 100 } };
		const future = await c.call("log_food", {
			items: [item],
			date: "2026-11-23",
		});
		assert.equal(future.error, true);
		const old = await c.call("log_food", { items: [item], date: "2025-11-01" });
		assert.equal(old.error, true);
		const far = await c.call("log_food", { items: [item], date: "2026-11-10" });
		assert.equal(c.json(far).status, "needs_confirmation");
		assert.equal((await c.svc.day("2026-11-10")).entryCount, 0);
		const sure = await c.call("log_food", {
			items: [item],
			date: "2026-11-10",
			confirm: true,
		});
		assert.equal(c.json(sure).status, "logged");
		const tomorrow = await c.call("log_food", {
			items: [item],
			date: "2026-11-22",
		});
		assert.equal(c.json(tomorrow).status, "logged");
	} finally {
		await c.close();
	}
});

test("rice said 'dry' as stored; kJ typed per bar quoted per bar", async () => {
	const c = await as("state");
	try {
		const r = await c.log(
			{ query: "riz basmati", quantity: 70, unit: "g" },
			"lunch",
		);
		const said = sp(r.out[0] ?? "");
		assert.match(
			said,
			/^Logged 70 g Riz thaï ou basmati, cru \(dry\) at lunch/,
		);
		assert.match(said, /Note: dry, as they weigh raw/);
		assert.equal(c.json(r).recognised[0].state, "dry");

		const bar = await c.call("create_food", {
			name: "Barre protéinée",
			values_per: "portion",
			portion_size: 60,
			portion_label: "1 barre",
			kcal: 880,
			protein: 15,
			carbs: 20,
			fat: 7,
		});
		assert.equal(bar.error, false, bar.out[0]);
		assert.match(
			sp(bar.out[0] ?? ""),
			/880 per barre looks like kJ \(1,467 per 100 g\): saved as 351 kcal per 100 g, 210 kcal per barre \(÷ 4\.184\)\./,
		);
		assert.equal(c.json(bar).label_check.typed_kcal, 880);
	} finally {
		await c.close();
	}
});

test("restore_ids over two days says each day", async () => {
	const c = await as("restore");
	try {
		const item = { query: "banane", quantity: 1 };
		await c.call("log_food", { items: [item], meal: "lunch" });
		await c.call("log_food", {
			items: [item],
			meal: "lunch",
			date: "2026-11-20",
		});
		const a = c.json(
			await c.call("edit_entry", { clear_meal: { meal: "lunch" } }),
		).restore_ids;
		const b = c.json(
			await c.call("edit_entry", {
				clear_meal: { meal: "lunch", date: "2026-11-20" },
			}),
		).restore_ids;
		const back = await c.call("edit_entry", { restore_ids: [...a, ...b] });
		assert.match(
			sp(back.out[0] ?? ""),
			/^Put back .* at lunch; .* at lunch yesterday\. Today: .* Yesterday: /,
		);
	} finally {
		await c.close();
	}
});

test("'mon petit déj habituel et E1' at 21 h: A1 at breakfast, E1 at dinner", async () => {
	const c = await as("split", { at: NIGHT });
	try {
		const r = await c.call("log_food", {
			items: [{ saved_meal: "mon petit déj habituel" }, { saved_meal: "E1" }],
		});
		const j = c.json(r);
		assert.equal(j.status, "logged", r.out[0]);
		assert.equal(j.meals_split, true);
		const meals = new Set<string>(
			j.logged.map((e: { meal: string }) => e.meal),
		);
		assert.deepEqual(
			[...meals].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
			["breakfast", "dinner"],
		);
		assert.match(
			sp(r.out[0] ?? ""),
			/^Logged A1 [^)]+\) at breakfast and E1 [^)]+\) at dinner: /,
		);
		const day = await c.svc.day(TODAY);
		const filled = day.meals.filter((m) => m.entries.length).map((m) => m.meal);
		assert.deepEqual(filled, ["breakfast", "dinner"]);
	} finally {
		await c.close();
	}
});

test("the kebab quick add answers carbs and fat as null", async () => {
	const c = await as("kebab");
	try {
		const r = await c.call("log_food", {
			items: [{ quick_add: { label: "Kebab", kcal: 900, estimated: true } }],
			meal: "dinner",
		});
		const e = c.json(r).logged[0];
		assert.equal(e.kcal, 900);
		assert.equal(e.protein_g, null);
		assert.equal(e.carbs_g, null);
		assert.equal(e.fat_g, null);
		assert.equal(e.carbs_fat_unknown, true);
	} finally {
		await c.close();
	}
});
