// Without a bank, what is on the account is what they say is on it (src/finance/engine/balance.ts). It is
// kept in the settings, one a day: said twice the same day, the last one corrects the first.

import { dayIn } from "@lifewright/app/dates";

import type { SayBalanceInput, ToldBalance } from "#/finance/contract";
import { balancesOf, lastBalance, payDayAt } from "#/finance/engine/balance";
import { ctxOf } from "#/finance/engine/context";
import { stillToLeave } from "#/finance/engine/written";

import { FinanceError } from "./errors";
import type { Me } from "./me";
import { saveSettings } from "./seed.server";
import { loadSettings, loadSnapshot } from "./snapshot.server";

export async function sayBalance(
	me: Me,
	input: SayBalanceInput,
	now: Date,
): Promise<ToldBalance> {
	const today = dayIn(me.timeZone, now);
	const s = await loadSnapshot(me, { now });
	const last = lastBalance(s);
	const more = input.cents === undefined;
	const day = input.day ?? (more ? last?.day : null) ?? today;
	if (s.provider !== "none")
		throw new FinanceError(
			"invalid",
			"Your bank is connected: it says what is on the account.",
		);
	if (day > today)
		throw new FinanceError(
			"invalid",
			"A balance of a day still to come cannot be known.",
		);
	if (more && last?.day !== day)
		throw new FinanceError("invalid", "Say what is on the account first.");
	if (last && day < last.day)
		throw new FinanceError(
			"invalid",
			`A later balance is already here, of ${last.day}: say the one of today.`,
		);
	// a pay that was in it stays in it, for the days that can be asked of the same one
	const pay = payDayAt(s, day);
	const samePay =
		last?.day === day ||
		(pay !== null && last && payDayAt(s, last.day) === pay);
	const payIn =
		input.payIn ?? (more || (last?.payIn && samePay) ? last?.payIn : undefined);
	const notLeft = [
		// a new balance holds what left and what did not: what they said of a day still to come goes on
		...(last?.notLeft ?? []).filter((n) => more || n.day > day),
		...(input.notLeft ? [input.notLeft] : []),
		...(input.leftAlready ?? []),
	];
	const told: ToldBalance = {
		// more is said of the last one: it stays what it was, when it was
		cents: input.cents ?? last?.cents ?? 0,
		day,
		// the lines written the same day are told apart by the clock that dates them
		at: more && last ? last.at : new Date().toISOString(),
		toLeaveCents:
			input.toLeaveCents === undefined
				? more && last
					? last.toLeaveCents
					: stillToLeave(ctxOf(s))
				: input.toLeaveCents,
		...(payIn !== undefined && { payIn }),
		...(notLeft.length > 0 && { notLeft }),
	};
	const settings = await loadSettings(me);
	await saveSettings(me, {
		...settings,
		balances: [...balancesOf(s).filter((b) => b.day !== day), told],
		...(input.homeDay && {
			home: { ...settings.home, day: input.homeDay },
		}),
	});
	return told;
}
