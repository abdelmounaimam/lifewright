// Often beats long (WHY.md): what they ate yesterday is logged again in three taps at most, on the real screen
// and the real log. The count is a limit: a change of the screen that needs a fourth tap fails here.

import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterAll, beforeAll, expect, test, vi } from "vite-plus/test";

import type { FoodService, Meal } from "#/food/contract";
import { offeredKcal } from "#/food/engine/start";
import type { Db, Me } from "#/server/food/me";
import { ROBIN } from "#/server/food/robin";
import { closeDb, openDb, serviceFor, TODAY } from "#/server/food/test-kit";

import { TodayScreen } from "./today-screen";

const live = vi.hoisted(() => ({ svc: {} as FoodService }));
vi.mock("#/lib/food-live", () => ({
	liveFood: new Proxy(
		{},
		{ get: (_, name) => live.svc[name as keyof FoodService] },
	),
}));

const MOST = 3;
const YESTERDAY = "2026-11-20";

let db: Db;
beforeAll(async () => {
	db = await openDb();
}, 60_000);
afterAll(closeDb);

/** Today as it opens, for someone who ate lunch and dinner yesterday, and what they logged today. */
async function today(owner: string, logged: Meal[]) {
	const svc = serviceFor(db, owner);
	live.svc = svc;
	const eat = (day: string, meal: Meal, foodId: string, quantity: number) =>
		svc.logFood({ day, meal, foodId, quantity, unit: "g" });
	await eat(YESTERDAY, "lunch", "ciqual:9100", 80);
	await eat(YESTERDAY, "lunch", "ciqual:26043", 160);
	await eat(YESTERDAY, "dinner", "ciqual:13005", 110);
	for (const meal of logged) await eat(TODAY, meal, "ciqual:13005", 90);
	const [now, before] = [await svc.day(TODAY), await svc.day(YESTERDAY)];
	/** the route of Today: the day it shows is the one they went to */
	function Screen() {
		const [day, setDay] = useState(TODAY);
		return (
			<TodayScreen
				view={day === TODAY ? now : before}
				week={[]}
				today={TODAY}
				onDay={setDay}
			/>
		);
	}
	const root = createRootRoute();
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: "/",
				component: Screen,
			}),
		]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	await act(async () => {
		render(<RouterProvider router={router} />);
	});
	const user = userEvent.setup();
	let taps = 0;
	return {
		tap: async (name: string | RegExp) => {
			taps++;
			await user.click(await screen.findByRole("button", { name }));
		},
		taps: () => taps,
		eaten: async (meal: Meal) =>
			(await svc.day(TODAY)).meals
				.find((m) => m.meal === meal)
				?.entries.map((e) => [e.foodId, e.quantity]),
	};
}

const LUNCH = [
	["ciqual:9100", 80],
	["ciqual:26043", 160],
];

test("a day not started: all of yesterday at once", async () => {
	const s = await today("taps-empty", []);
	await s.tap("Copy yesterday");
	await waitFor(async () => expect(await s.eaten("lunch")).toEqual(LUNCH));
	expect(await s.eaten("dinner")).toHaveLength(1);
	expect(s.taps()).toBeLessThanOrEqual(MOST);
});

test("a day already started: yesterday's lunch, on its own card", async () => {
	const s = await today("taps-started", ["breakfast"]);
	await s.tap(/^Copy yesterday’s lunch$/);
	await waitFor(async () => expect(await s.eaten("lunch")).toEqual(LUNCH));
	expect(s.taps()).toBeLessThanOrEqual(MOST);
});

test("a lunch already started: yesterday's is added from the day before", async () => {
	const s = await today("taps-menu", ["lunch"]);
	await s.tap("Previous day");
	await s.tap("Lunch menu");
	await s.tap(/^Copy to today/);
	await waitFor(async () => expect(await s.eaten("lunch")).toHaveLength(3));
	expect(s.taps()).toBeLessThanOrEqual(MOST);
});

test("a first target is one tap, and is not offered again", async () => {
	const svc = serviceFor(db, "taps-target", {
		me: { ...ROBIN, answers: {} } as Me,
	});
	live.svc = svc;
	const view = await svc.day(TODAY);
	const root = createRootRoute({
		component: () => (
			<TodayScreen view={view} week={[]} today={TODAY} offer={1850} />
		),
	});
	await act(async () => {
		render(
			<RouterProvider
				router={createRouter({
					routeTree: root,
					history: createMemoryHistory({ initialEntries: ["/"] }),
				})}
			/>,
		);
	});
	expect(await screen.findByText(/An estimate, from your weight/)).toBeTruthy();
	await userEvent.setup().click(screen.getByRole("button", { name: "Use it" }));
	await waitFor(async () =>
		expect((await svc.settings()).targets.kcal).toBe(1850),
	);
	expect(offeredKcal(await svc.settings(), 1850)).toBeNull();
});
