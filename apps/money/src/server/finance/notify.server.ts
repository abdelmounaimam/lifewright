// What follows a sync, and the timed notifications. Safe with two instances: every push is claimed in the
// database first (nudge log row, fin_jobs row), and only the instance whose claim wins sends. A push that
// reached no device gives its claim back: the next pass tries again while it still makes sense.
//   alerts (engine nudge.push): once per nudge key, right after the sync that found them
//   weekly check-in, monthly review: the frame sends at most one of them a day to a person
// Whether a person wants a kind is asked by the frame (Settings, Notifications).

import { addDays, weekOf } from "@lifewright/app/dates";
import type { NotificationKind, Notify } from "@lifewright/app/server";
import { and, eq, isNotNull, isNull, like, sql } from "drizzle-orm";

import { finJobs, finMonthCloses, finNudgeLog } from "#/db/schema";
import type { Engine, MonthClose, Nudge, Snapshot } from "#/finance/contract";
import { lastBalance } from "#/finance/engine/balance";
import { textsFor } from "#/finance/engine/text";

import { type Me, styleOf } from "./me";
import { clockIn } from "./util";

export const NOTIFICATIONS = [
	{
		id: "alerts",
		label: "Right away",
		detail: "Pay not set aside, and more",
	},
	{
		id: "weekly_checkin",
		label: "Weekly check-in",
		detail: "The last evening of your week, the next one ahead",
	},
	{
		id: "monthly_review",
		label: "Monthly review",
		detail: "The day after payday",
	},
] as const satisfies readonly NotificationKind[];

/** An alert is still true the next morning: it waits a day for a phone that is off. */
const ALERT_KEEP_MINUTES = 24 * 60;

export type NotifyDeps = { engine: Engine; send: Notify };

type Whose = Pick<Me, "db" | "owner">;

/** True when this call inserted the job row (the job is ours to run). */
export async function claimJob({ db, owner }: Whose, key: string) {
	const rows = await db
		.insert(finJobs)
		.values({ owner, key })
		.onConflictDoNothing()
		.returning({ key: finJobs.key });
	return rows.length > 0;
}

export async function jobDone({ db, owner }: Whose, key: string) {
	const [row] = await db
		.select({ key: finJobs.key })
		.from(finJobs)
		.where(and(eq(finJobs.owner, owner), eq(finJobs.key, key)));
	return Boolean(row);
}

/** The job did not happen after all: the next pass may take it. */
async function releaseJob({ db, owner }: Whose, key: string) {
	await db
		.delete(finJobs)
		.where(and(eq(finJobs.owner, owner), eq(finJobs.key, key)));
}

/** Records every active nudge, pushes the urgent ones not pushed yet. Returns the keys pushed. */
export async function pushNudges(
	me: Me,
	s: Snapshot,
	deps: NotifyDeps,
): Promise<string[]> {
	const { db, owner } = me;
	let nudges: Nudge[];
	try {
		nudges = deps.engine.nudges(s);
	} catch (err) {
		console.error(`[notify] ${owner}: nudges failed`, err);
		return [];
	}
	if (nudges.length)
		await db
			.insert(finNudgeLog)
			.values(nudges.map((n) => ({ owner, key: n.key })))
			.onConflictDoNothing();
	const pushed: string[] = [];
	for (const n of nudges.filter((x) => x.push)) {
		// the shortfall card's key carries the gap rounded so a dismissed card comes back when the
		// gap moves; the push stays once a month: a later band of the same month is logged, never pushed
		if (n.rule === "R3") {
			const month = n.key.split(":").slice(0, 2).join(":");
			const [earlier] = await db
				.select({ key: finNudgeLog.key })
				.from(finNudgeLog)
				.where(
					and(
						eq(finNudgeLog.owner, owner),
						like(finNudgeLog.key, `${month}:%`),
						isNotNull(finNudgeLog.pushedAt),
					),
				)
				.limit(1);
			if (earlier) continue;
		}
		const claimed = await db
			.update(finNudgeLog)
			.set({ pushedAt: new Date() })
			.where(
				and(
					eq(finNudgeLog.owner, owner),
					eq(finNudgeLog.key, n.key),
					isNull(finNudgeLog.pushedAt),
					isNull(finNudgeLog.dismissedAt),
				),
			)
			.returning({ key: finNudgeLog.key });
		if (!claimed.length) continue;
		const url = n.actions.find((a) => a.href)?.href ?? "/";
		const devices = await deps.send(
			owner,
			"alerts",
			{ title: n.title, body: n.message, url, tag: n.key },
			{ urgent: true, keepMinutes: ALERT_KEEP_MINUTES },
		);
		if (devices) pushed.push(n.key);
		else
			await db
				.update(finNudgeLog)
				.set({ pushedAt: null })
				.where(and(eq(finNudgeLog.owner, owner), eq(finNudgeLog.key, n.key)));
	}
	return pushed;
}

/**
 * Closes every finished month not closed yet, oldest first (the previous month as soon as the day
 * after payday; on a first sync, the history too). Returns the months closed now.
 */
export async function closeMonths(
	me: Me,
	s: Snapshot,
	deps: Pick<NotifyDeps, "engine">,
): Promise<string[]> {
	const { db, owner } = me;
	const { engine } = deps;
	// a month is judged and kept on a bank's lines: without one it holds what was written of it
	if (s.provider === "none") return [];
	const cur = engine.monthOf(s, s.today);
	if (s.today <= cur.start) return [];
	const firstDay = s.transactions.at(-1)?.bookingDate;
	if (!firstDay) return [];
	const done = new Set(s.closedMonths.map((c) => c.month));
	const todo: string[] = [];
	let start = cur.start;
	for (let i = 0; i < 36; i++) {
		const m = engine.monthOf(s, addDays(start, -1));
		// the month the history starts in is partial: nothing to close
		if (m.start < firstDay) break;
		if (!done.has(m.month)) todo.unshift(m.month);
		start = m.start;
	}
	const closed: string[] = [];
	const snap: Snapshot = { ...s, closedMonths: [...s.closedMonths] };
	for (const month of todo) {
		let close: MonthClose;
		try {
			close = engine.closeMonth(snap, month);
		} catch (err) {
			console.error(`[notify] ${owner}: closeMonth ${month} failed`, err);
			continue;
		}
		const rows = await db
			.insert(finMonthCloses)
			.values({ owner, month, data: close })
			.onConflictDoNothing()
			.returning({ month: finMonthCloses.month });
		snap.closedMonths.push(close);
		if (rows.length) closed.push(month);
	}
	return closed;
}

/** Sends one of the timed notifications once: claimed first, given back when no device got it. */
async function once(
	me: Me,
	key: string,
	send: () => Promise<number>,
): Promise<boolean> {
	if ((await jobDone(me, key)) || !(await claimJob(me, key))) return false;
	if (await send()) return true;
	await releaseJob(me, key);
	return false;
}

/** The monthly review push, within 3 days of the day after payday, once per month. */
export async function maybeMonthlyReview(
	me: Me,
	s: Snapshot,
	deps: NotifyDeps,
): Promise<boolean> {
	const cur = deps.engine.monthOf(s, s.today);
	if (s.today <= cur.start || s.today > addDays(cur.start, 3)) return false;
	const last = deps.engine.monthOf(s, addDays(cur.start, -1));
	// without a bank, a month nobody wrote in has nothing to look back on
	if (
		s.provider === "none" &&
		!s.transactions.some(
			(t) => t.bookingDate >= last.start && t.bookingDate < cur.start,
		)
	)
		return false;
	const prev = last.month;
	const tag = `review:${prev}`;
	return once(me, tag, () => {
		let body = "Five minutes to look back on the month and set the next one.";
		try {
			body = deps.engine.review(s, prev).verdict.sentence || body;
		} catch {}
		return deps.send(me.owner, "monthly_review", {
			title: "Your month is ready to review",
			body,
			url: "/review",
			tag,
		});
	});
}

/** The weekly check-in: the last day of their week, 19:00 to 22:00 where they are, once. */
export async function maybeWeeklyCheckin(
	me: Me,
	s: Snapshot,
	deps: NotifyDeps,
	now: Date,
): Promise<boolean> {
	// no bank and no balance told: there is no figure to give
	if (s.provider === "none" && !lastBalance(s)) return false;
	const c = clockIn(me.timeZone, now);
	// the evening before their week starts
	if (weekOf(addDays(c.day, 1), s.weekStartsOn) !== addDays(c.day, 1))
		return false;
	if (c.hour < 19 || c.hour >= 22) return false;
	const tag = `weekly:${c.day}`;
	return once(me, tag, () => {
		const w = deps.engine.weekly(s);
		const { whole } = textsFor(styleOf(me));
		const parts = [`${whole(w.safePerDayCents)} a day this week`];
		if (w.upcoming.length)
			parts.push(
				`${w.upcoming.length} charge${w.upcoming.length > 1 ? "s" : ""} coming`,
			);
		if (w.toReview) parts.push(`${w.toReview} to sort`);
		return deps.send(me.owner, "weekly_checkin", {
			title: "Your week ahead",
			body: `${parts.join(" · ")}.`,
			url: "/review",
			tag,
		});
	});
}

/** Jobs older than 120 days are forgotten (their keys never come back). */
export async function pruneJobs({ db, owner }: Whose) {
	await db
		.delete(finJobs)
		.where(
			and(
				eq(finJobs.owner, owner),
				sql`${finJobs.ranAt} < now() - interval '120 days'`,
			),
		);
}
