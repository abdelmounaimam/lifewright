// The thirty lives of lives-kit.ts, four months each, day after day, beside a hand that counts.

import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import { engine } from "./index";
import { LIVES, life } from "./lives-kit";

const DAYS = 120;
/** What a hand rounds: a share of a month's pay. */
const CLOSE = 0.05;

test("thirty lives, day after day: never more than the hand, never short alone", () => {
	for (let seed = 1; seed <= LIVES; seed++) {
		const x = life(seed);
		for (let n = 0; n <= DAYS; n += 2) {
			const today = addDays(x.start, n);
			const s = x.on(today);
			// nobody knows the day of the pay until the lines say it: the hand counts both ways
			const hands =
				x.kind === "unknown"
					? [x.hand(today, false), x.hand(today, true)]
					: [x.hand(today, x.kind !== "none")];
			const most = Math.max(0, ...hands);
			const close = x.month * 100 * CLOSE;
			const t = engine.today(s);
			const at = `life ${seed} (${x.kind}) on ${today}: hand ${hands.join(" or ")}`;
			const { periodCents, short } = t.safeToSpend;
			assert.ok(periodCents <= most + close, `${at}, app ${periodCents}`);
			assert.ok(!short || Math.min(...hands) < 0, `${at}, short`);
			if (n % 6 || x.kind === "none") continue;
			const amountCents = Math.round(most + close + 100);
			const { verdict } = engine.canIAfford(s, { amountCents });
			assert.ok(!verdict.startsWith("yes"), `${at}, yes to ${amountCents}`);
		}
	}
});
