// The pay of somebody whose bank is not connected: P0 (a pay day passed and no line says it came), P1 (money in
// that may be their pay), P2 (less came than what they told) and P3 (it comes more often than they said).

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { Cents, Day, Nudge, ToldBalance } from "../../contract";
import { rhythmIn } from "../../find-pay";
import {
	isPayOf,
	lastBalance,
	PAY_IN_DAYS,
	payAround,
	payDayAt,
	startedOn,
} from "../balance";
import type { Ctx } from "../context";
import { isMoneyIn, saysPay } from "../pay";
import { PAY_COMES, PAYS_A_MONTH, payDayUpTo } from "../rhythm";
import { n } from "./make";

/** Smaller than this share of the pay they told, a line is not worth a question. */
const WORTH_ASKING = 0.05;

/** A pay is late, or its line was forgotten, after this many days: then it is asked, once. */
const ASK_AFTER_DAYS = 3;

/** The last pay day that brought no line, and what was told of it: days after it, or as soon as a balance said
 * since may hold it. Not one before they started, nor one they already answered about. */
function payNobodyWrote(c: Ctx): { day: Day; cents: Cents } | null {
	const said = lastBalance(c.s);
	// the balance holds it, as they said or until they say
	const held = said && said.payIn !== false && payDayAt(c.s, said.day);
	const m = c.current;
	const told = c.plan(m.key).expectedNetCents;
	if (!said || c.irregular || told <= 0) return null;
	const { rhythm, settledDay } = c.s.settings.payday;
	// a part of it came: that is said on its own
	if (c.byPay && c.ledger.payOf(m)?.landed) return null;
	const seen = c.cal.landed.filter((p) => p.cents).map((p) => p.day);
	const days = rhythm
		? c.cal.unpaid(c.s, c.s.today).filter((d) => d >= addDays(c.s.today, -20))
		: m.payday?.cents
			? []
			: [m.payday?.day ?? m.start];
	const day = days.at(-1);
	if (!day || day <= startedOn(c.s) || day <= (settledDay ?? "")) return null;
	if (seen.some((d) => Math.abs(daysBetween(d, day)) <= ASK_AFTER_DAYS))
		return null;
	const since = said.payIn === false && said.day > day ? said.day : day;
	if (since >= said.day && daysBetween(since, c.s.today) < ASK_AFTER_DAYS)
		return null;
	if (day === held) return null;
	return {
		day,
		cents:
			rhythm?.eachCents ??
			Math.round(told / PAYS_A_MONTH[rhythm?.every ?? "month"]),
	};
}

/** The pay of these days that a balance said today may hold, and no line says; null: nothing to ask. */
export function payToAsk(c: Ctx): Day | null {
	const last = lastBalance(c.s);
	const day = payDayAt(c.s, c.s.today);
	if (!day || day <= (c.s.settings.payday.settledDay ?? "")) return null;
	const answered =
		last?.payIn && Math.abs(daysBetween(last.day, c.s.today)) <= PAY_IN_DAYS;
	return answered || c.s.transactions.some((t) => isPayOf(c.s, day, t))
		? null
		: day;
}

/** The pay the last balance was said around, while nobody said if it is in it. */
export function payInDoubt(c: Ctx): Day | null {
	const said = lastBalance(c.s);
	if (!said || said.payIn !== undefined) return null;
	const day = payAround(c.s, said);
	if (!day) return null;
	const lines = c.s.transactions.filter((t) => isPayOf(c.s, day, t));
	// written after the balance, that day: it is counted or not by their answer alone
	const open = lines.some(
		(t) => t.bookingDate === said.day && (t.writtenAt ?? "") > said.at,
	);
	if (open) return day;
	// no day of the pay is known: without a line of it there is nothing to ask about
	if (!payDayAt(c.s, said.day)) return null;
	// another day tells, and once the pay after it is due it is an old question
	const since = daysBetween(day, c.s.today) - PAY_IN_DAYS - 1;
	const next = since >= 0 && payDayUpTo(c.s, c.s.today, since, [day]);
	return lines.length || next ? null : day;
}

function payInBalance(c: Ctx, day: Day): Nudge {
	const said = lastBalance(c.s) as ToldBalance;
	return n(
		"P4",
		`P4:${said.at}`,
		"watch",
		`Is your pay of ${c.say.dayAround(day, c.s.today)} in it?`,
		`You said ${c.say.money(said.cents)} was on your account on ${c.say.dayAround(said.day, c.s.today)}. Until you say, your pay counts as in it: the lower figure.`,
		[
			{
				label: "Yes, it is in it",
				mutation: { type: "pay_in_balance", payIn: true },
			},
			{
				label: "No, it came after",
				mutation: { type: "pay_in_balance", payIn: false },
			},
		],
	);
}

export function payRules(c: Ctx): Nudge[] {
	const doubt = c.written && !c.irregular ? payInDoubt(c) : null;
	return [...(doubt ? [payInBalance(c, doubt)] : []), ...payCame(c)];
}

function payCame(c: Ctx): Nudge[] {
	const m = c.current;
	const pay = c.ledger.payOf(m);
	if (!pay || c.irregular) return [];
	const told = c.plan(m.key).expectedNetCents;
	// once the whole pay is there, give or take a few coins, nothing is left to ask
	const short = pay.landed < told * (1 - WORTH_ASKING);
	const [one] = short ? pay.ask : [];
	if (one && one.amountCents >= told * WORTH_ASKING)
		return [
			n(
				"P1",
				`P1:${one.id}`,
				"watch",
				"Is this your pay?",
				`${c.say.exactMoney(one.amountCents)} from ${one.merchant} on ${c.say.dayAround(one.bookingDate, c.s.today)}: ${c.written ? "it is in what you can spend either way. Your answer says how your income reads." : "until you say, it counts as a part of the pay you told, not on top of it."}`,
				[
					{
						label: "Yes, my pay",
						mutation: { type: "is_pay", txId: one.id, isPay: true },
					},
					{
						label: "No, something else",
						mutation: { type: "is_pay", txId: one.id, isPay: false },
					},
				],
				false,
				[one.merchant],
			),
		];
	const habit = c.byPay
		? rhythmIn(
				c.s.transactions
					.filter((t) => isMoneyIn(t) && saysPay(t, c.s.settings) === "pay")
					.map((t) => ({ day: t.bookingDate, cents: t.amountCents })),
			)
		: null;
	if (habit)
		return [
			n(
				"P3",
				`P3:${habit.every}`,
				"watch",
				`Your pay seems to come ${PAY_COMES[habit.every]}`,
				"You told one pay a month: the pay day and the days left are wrong then. Say how it comes, and they follow it.",
				[{ label: "Say how it comes", href: "/settings#plan" }],
			),
		];
	const late = payNobodyWrote(c);
	if (late) {
		const { day, cents: amountCents } = late;
		return [
			n(
				"P0",
				`P0:${day}`,
				"watch",
				"Did your pay come?",
				`You told ${c.say.money(amountCents)} for ${c.say.dayAround(day, c.s.today)}, and no line says it. Another amount came? Write that one instead.`,
				[
					{
						label: "Yes, it came",
						mutation: { type: "pay_came", day, amountCents, came: true },
					},
					{
						label: "No, not this time",
						mutation: { type: "pay_came", day, amountCents, came: false },
					},
				],
			),
		];
	}
	if (pay.landed > 0 && pay.expected > 0 && (c.byPay || !c.written))
		return [
			n(
				"P2",
				`P2:${m.key}:${pay.landed}`,
				"info",
				`${c.say.money(pay.landed)} of your pay came`,
				`You told ${c.say.money(told)} a month: the other ${c.say.money(pay.expected)} still counts as coming. If it is not, say what lands each month now.`,
				[{ label: "Change the pay", href: "/settings#plan" }],
			),
		];
	if (pay.landed > 0 && pay.came && short)
		return [
			n(
				"P2",
				`P2:${m.key}:${pay.landed}`,
				"watch",
				`${c.say.money(pay.landed)} came, you told ${c.say.money(told)}`,
				"Only what came can be spent. The rest counts when it lands. If this is what you earn now, change the pay.",
				[{ label: "Change the pay", href: "/settings#plan" }],
			),
		];
	return [];
}
