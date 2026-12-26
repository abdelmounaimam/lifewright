// The food domain's two notifications, checked by a background job every few minutes (jobs.server.ts).
// Nothing lives in memory between passes: each one reads the database, so a restart picks up where
// things stand. The frame sends at most one a day to a person, and none for a kind they turned off.
//   daily_reminder  at settings.reminders.time (within 2 h), when they turned it on and nothing was
//                   logged today since 15:00: "Nothing logged since lunch. Add dinner?" On Sunday it
//                   steps aside while the weekly summary is still due (it would take the day's one).
//   weekly_review   Sunday 19:00 to 22:00 where they are, when they turned it on: the 7 day summary
//                   sentence of progressView
// A tap opens Today ("/"). Each expires at the push service when it would no longer be true: 2 h for the
// reminder, 3 h for the summary, and never past midnight.

import type { NotificationKind, Notify } from "@lifewright/app/server";
import { and, eq, gte, isNull } from "drizzle-orm";

import { entries } from "#/db/schema";
import type { FoodService } from "#/food/contract";
import { wallClock } from "#/food/engine/meal";

import module from "../../../module.json" with { type: "json" };
import type { Me } from "./me";

export const NOTIFICATIONS = [
	{
		id: "daily_reminder",
		label: "Evening reminder to log",
		detail: "When the day is not logged yet",
		// its switch and its time are in the app's own card (Settings, Alerts)
		ownCard: true,
	},
	{
		id: "weekly_review",
		label: "Sunday summary",
		detail: "The week’s averages, on Sunday evening",
		// nothing is sent that they did not ask for
		defaultOn: false,
	},
] as const satisfies readonly NotificationKind[];
export type FoodNotification = (typeof NOTIFICATIONS)[number]["id"];

export const REMINDER_BODY = "Nothing logged since lunch. Add dinner?";
const AFTERNOON = 15 * 60; // 15:00
const WINDOW_MIN = 120;
const WEEKLY = { from: 19 * 60, to: 22 * 60 };
/** How long each may wait for a device that is off, in minutes. */
const KEEP: Record<FoodNotification, number> = {
	daily_reminder: 2 * 60,
	weekly_review: 3 * 60,
};

export type NotifyDeps = {
	service: FoodService;
	send: Notify;
	/** whether the account allows this kind (Settings, Alerts) */
	wants: (owner: string, kind: FoodNotification) => Promise<boolean>;
	now?: () => Date;
};

type Whose = Pick<Me, "db" | "owner" | "timeZone">;

const minutesOf = (hhmm: string) => {
	const [h, m] = hhmm.split(":").map(Number);
	return (h ?? 0) * 60 + (m ?? 0);
};

/** Sunday, for a "YYYY-MM-DD" day. */
const isSunday = (day: string) =>
	new Date(`${day}T12:00:00Z`).getUTCDay() === 0;

/** Its own cap, and never past midnight where they are (a reminder about today read tomorrow is wrong). */
export const keepMinutes = (kind: FoodNotification, minutesNow: number) =>
	Math.max(1, Math.min(KEEP[kind], 24 * 60 - minutesNow));

/** Whether something was logged today after 15:00 where they are, as instants. */
async function loggedSinceAfternoon({ db, owner, timeZone }: Whose, now: Date) {
	const { day, minutes } = wallClock(now, timeZone);
	const since = new Date(now.getTime() - (minutes - AFTERNOON) * 60_000);
	const [row] = await db
		.select({ id: entries.id })
		.from(entries)
		.where(
			and(
				eq(entries.owner, owner),
				eq(entries.day, day),
				gte(entries.createdAt, since),
				isNull(entries.deletedAt),
			),
		)
		.limit(1);
	return Boolean(row);
}

/** One pass for one person: what was sent, or null. */
export async function notifyPerson(
	me: Whose,
	{ service, send, wants, now: clock }: NotifyDeps,
): Promise<FoodNotification | null> {
	const now = clock?.() ?? new Date();
	const { owner } = me;
	const { day, minutes } = wallClock(now, me.timeZone);
	const tell = async (kind: FoodNotification, title: string, body: string) =>
		(await send(
			owner,
			kind,
			{ title, body, url: "/", tag: kind.replaceAll("_", "-") },
			{ keepMinutes: keepMinutes(kind, minutes) },
		)) > 0
			? kind
			: null;

	// the summary goes on Sunday when they want it and logged something this week
	const weeklyDue = async () => {
		if (!(await wants(owner, "weekly_review"))) return null;
		const p = await service.progress({ days: 7, to: day });
		return p.points.some((x) => x.kcal > 0) ? p : null;
	};
	if (isSunday(day) && minutes >= WEEKLY.from && minutes < WEEKLY.to) {
		const p = await weeklyDue();
		if (p) {
			const sent = await tell("weekly_review", "Your week", p.summary);
			if (sent) return sent;
		}
	}

	const { reminders } = await service.settings();
	const at = minutesOf(reminders.time);
	if (
		reminders.daily &&
		minutes >= at &&
		minutes < at + WINDOW_MIN &&
		minutes >= AFTERNOON &&
		(await wants(owner, "daily_reminder")) &&
		!(await loggedSinceAfternoon(me, now)) &&
		// Sunday before the summary's window ends: the summary keeps the day's one notification
		!(isSunday(day) && minutes < WEEKLY.to && (await weeklyDue()))
	)
		return tell("daily_reminder", module.name, REMINDER_BODY);
	return null;
}
