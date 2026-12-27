import { addDays, isDay } from "@lifewright/app/dates";
import {
	cachedAt,
	networkFailure,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { weekStart } from "#/components/food/bits";
import { TodayOffline, TodayScreen } from "#/components/food/today-screen";
import { lastLogDay } from "#/food/bounds";
import type { DayPoint } from "#/food/contract";
import { diaryDay } from "#/food/engine";
import { liveFood } from "#/lib/food-live";
import { getTargetOffer } from "#/server/food/api.functions";

// Today (/?day=2026-11-20 for another day): the day's view, and the statuses of its week for the strip.
// ?add=1 (the tab bar's + from another screen) opens the add flow on arrival, then leaves the URL.
// A day after tomorrow is shown as tomorrow: the diary stops there (the server refuses later writes).
// A day over a year back opens read only (TodayScreen, ops readOnlyDay): reads take any valid date.
// Reads go through the device's read cache (food-live.ts): offline, a day seen before opens as it was;
// a day never seen keeps the header and the strip, with an offline note in place of the meals.
export const Route = createFileRoute("/_app/")({
	validateSearch: (s: Record<string, unknown>): { day?: string; add?: 1 } => ({
		...(typeof s.day === "string" && isDay(s.day) ? { day: s.day } : {}),
		...(s.add === 1 || s.add === "1" ? { add: 1 as const } : {}),
	}),
	loaderDeps: ({ search }) => ({ day: search.day }),
	loader: async ({ context, deps }) => {
		const today = diaryDay(new Date(), context.viewer.timeZone);
		const last = lastLogDay(today);
		const asked = deps.day ?? today;
		const day = asked > last ? last : asked;
		// the strip's week, read up to today at most
		const first = weekStart(day, context.viewer.weekStartsOn);
		const end = addDays(first, 6);
		const to = end < today ? end : today;
		const [view, strip, ideas, offer] = await Promise.all([
			liveFood.day(day).catch((e: unknown) => {
				if (networkFailure(e)) return null;
				throw e;
			}),
			to >= first
				? liveFood.progress({ days: 7, to }).catch(() => null)
				: Promise.resolve(null),
			// a help under the next empty meal: Today never waits on its failure
			day === today
				? liveFood.suggestRecipes({ day }).catch(() => null)
				: Promise.resolve(null),
			day === today
				? getTargetOffer().catch(() => null)
				: Promise.resolve(null),
		]);
		const week: DayPoint[] = strip?.points ?? [];
		// the offline note's "as of": when the device copy was kept (the day's, else the strip's), else now
		const kept = cachedAt(view) ?? (view ? undefined : cachedAt(strip));
		const asOf = kept ?? Date.now();
		// answered from the copy on this device: the note shows even when the phone says it is online
		const fromCache = kept !== undefined;
		return { view, week, ideas, offer, today, day, asOf, fromCache };
	},
	head: pageHead("Today"),
	pendingComponent: () => <PageSkeleton title="Today" kind="hero" />,
	errorComponent: (p) => <ScreenError title="Today" {...p} />,
	component: Today,
});

function Today() {
	const { view, week, ideas, offer, today, day } = Route.useLoaderData();
	const { add } = Route.useSearch();
	const navigate = useNavigate();
	// the add flow opened from the tab bar elsewhere: open it once, and take ?add off the URL (a reload
	// or a back must not open it again)
	useEffect(() => {
		if (!add) return;
		void navigate({
			to: "/",
			search: (s) => ({ ...s, add: undefined }),
			replace: true,
		});
	}, [add, navigate]);
	return view ? (
		<TodayScreen
			view={view}
			week={week}
			today={today}
			ideas={ideas}
			offer={offer}
			addOnArrival={Boolean(add)}
		/>
	) : (
		<TodayOffline day={day} week={week} today={today} />
	);
}
