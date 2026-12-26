// The person's own rules and the bank link: F1 (interest received) and F2 (split payment or credit) for
// someone who refuses interest, F3 and F4 for someone who follows zakat, F5 (the bank link expiring) for
// everyone.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { merchantKey } from "#/bank/merchant";

import type { Nudge, ZakatReading } from "../../contract";
import type { Ctx } from "../context";
import { NBSP } from "../text";
import { norm } from "../util";
import { zakatView } from "../zakat";
import { n } from "./make";

const BNPL =
	/\b[234] ?x\b|\b[234] fois\b|\balma\b|klarna|\boney\b|\bfloa\b|cofidis|cetelem|younited|scalapay|paypal (4x|en 4)|\bagios\b|interets debiteurs|commission d intervention|credit conso/;

export function faithRules(c: Ctx): Nudge[] {
	return [
		...(c.shown.interestFree ? interestRules(c) : []),
		...(c.shown.zakat ? zakatRules(c) : []),
		...bankLinkRule(c),
	];
}

function interestRules(c: Ctx): Nudge[] {
	const out: Nudge[] = [];
	const today = c.s.today;
	for (const e of c.ledger.entries) {
		if (!e.tx || !e.interest || e.day < addDays(today, -60)) continue;
		out.push(
			n(
				"F1",
				`F1:${e.tx.id}`,
				"alert",
				"Interest received",
				`${c.say.money(e.exceptionalIn)} of interest paid by ${e.tx.merchant}: ${c.shown.zakat ? "that is riba" : "you refuse interest"}. Give it away in full (filed under Giving), then switch off the pocket's interest today.`,
				[
					{
						label: "File under Giving",
						mutation: {
							type: "categorize",
							txId: e.tx.id,
							category: "DONATIONS",
						},
					},
				],
				false,
				[e.tx.merchant],
			),
		);
	}
	const seen = new Set<string>();
	for (const t of c.s.transactions) {
		if (
			t.amountCents >= 0 ||
			t.internalTransfer ||
			t.bookingDate < addDays(today, -35)
		)
			continue;
		if (!BNPL.test(norm(`${t.description} ${t.merchant}`))) continue;
		const key = `F2:${merchantKey(t.merchant)}:${c.cal.of(t.bookingDate).key}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(
			n(
				"F2",
				key,
				"alert",
				"Split payment or credit",
				`Split payment or credit detected at ${t.merchant} (${c.say.money(-t.amountCents)}). Splitting is rarely free and clashes with the no interest rule. If you keep the purchase, plan the rest in Personal before the next payday.`,
				[{ label: "See it", href: `/transactions?tx=${t.id}` }],
				false,
				[t.merchant],
			),
		);
	}
	return out;
}

function zakatRules(c: Ctx): Nudge[] {
	const out: Nudge[] = [];
	const today = c.s.today;
	const z = zakatView(c);
	const zs = c.s.settings.zakat;
	const prices = zs.pricesAsOf
		? `prices set on ${c.say.dayAround(zs.pricesAsOf, today)}`
		: "prices not dated";
	if (!zs.paidThisHawl) {
		// nothing is recorded until they confirm a start: a suggestion, once per basis (a stable key, so a
		// start that moves does not refire it every month)
		const crossed = zs.hawlStart
			? undefined
			: z.readings
					.filter(
						(r) =>
							r.aboveNisab &&
							r.hawlStart &&
							daysBetween(r.hawlStart, today) <= 30 &&
							r.hawlStart <= today,
					)
					.sort((a, b) => a.nisabCents - b.nisabCents)[0];
		if (crossed?.hawlStart && crossed.dueDay)
			out.push(
				n(
					"F3",
					`F3:${crossed.basis}`,
					"info",
					"Above the nisab",
					`Your wealth is above the ${crossed.basis} nisab (~${c.say.whole(crossed.nisabCents)}, ${prices}) since ${c.say.dayAround(crossed.hawlStart, today)}. Suggested hawl start: ${c.say.dayAround(crossed.hawlStart, today)}, due around ${c.say.dayAround(crossed.dueDay, today)}. Nothing is recorded until you confirm it with your reference.`,
					[{ label: "See zakat", href: "/goals#zakat" }],
				),
			);
		const soon = (r: ZakatReading) =>
			r.aboveNisab &&
			r.dueDay !== null &&
			r.dueDay >= today &&
			daysBetween(today, r.dueDay) <= 30;
		const due = z.decided ? z.readings.find(soon) : undefined;
		if (due?.dueDay)
			out.push(
				n(
					"F4",
					`F4:${due.basis}:${due.dueDay}`,
					"watch",
					"Zakat soon",
					`Zakat in ${daysBetween(today, due.dueDay)} days (${c.say.dayAround(due.dueDay, today)}): about ${c.say.money(due.estimatedDueCents)} (${c.say.dec1(2.5)}${NBSP}% of ${c.say.money(due.zakatableCents)}, ${prices}). Put it in the Zakat pocket this week.`,
					[{ label: "See zakat", href: "/goals#zakat" }],
				),
			);
		// undecided: never one reading picked for them, every reading side by side and a date to settle by
		const all = z.decided
			? []
			: [
					...z.readings.map((r) => ({ r, debt: false })),
					...(z.withDebtsDeducted ?? []).map((r) => ({ r, debt: true })),
				];
		const near = all.filter((x) => soon(x.r));
		const first = near.map((x) => x.r.dueDay as string).sort()[0];
		if (first) {
			const name = (x: { r: ZakatReading; debt: boolean }) =>
				`${x.r.basis} nisab${x.debt ? ` with the debt to ${c.loan} deducted` : ""}`;
			const lines = all.map((x) =>
				x.r.aboveNisab && x.r.dueDay
					? `${name(x)}: due ${c.say.dayAround(x.r.dueDay, today)}, about ${c.say.money(x.r.estimatedDueCents)}`
					: `${name(x)}: below it, nothing due`,
			);
			out.push(
				n(
					"F4",
					`F4:undecided:${first}`,
					"watch",
					"Zakat: settle the reading",
					`Zakat may fall due in ${daysBetween(today, first)} days, and the readings differ until you settle them with your reference${zs.continuity === null ? " (start and end continuity used meanwhile)" : ""}: ${lines.join("; ")} (${prices}). Settle it with your reference before ${c.say.dayAround(first, today)}, then this tells you what to set aside.`,
					[{ label: "See zakat", href: "/goals#zakat" }],
				),
			);
		}
	}
	return out;
}

function bankLinkRule(c: Ctx): Nudge[] {
	const out: Nudge[] = [];
	const today = c.s.today;
	const consent = c.s.consent;
	if (consent.validUntil && consent.status !== "none") {
		const until = consent.validUntil.slice(0, 10);
		const left = daysBetween(today, until);
		const bank = consent.aspsp?.name ?? "the bank";
		if (left < 0 || consent.status === "expired")
			out.push(
				n(
					"F5",
					`F5:${until}`,
					"alert",
					"Bank link expired",
					`The link with ${bank} expired on ${c.say.dayAround(until, today)}: nothing new comes in since then. Reconnect in 1 minute today.`,
					[{ label: "Reconnect", href: "/settings#bank" }],
				),
			);
		else if (left <= 14)
			out.push(
				n(
					"F5",
					`F5:${until}`,
					"watch",
					"Bank link expires soon",
					`The link with ${bank} expires on ${c.say.dayAround(until, today)}. Renew it in 1 minute before then, or nothing new comes in.`,
					[{ label: "Renew", href: "/settings#bank" }],
				),
			);
	}
	return out;
}
