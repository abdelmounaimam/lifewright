// Instant navigation, as an app has it: the shell's sections loaded ahead of their tap, the skeleton
// with the tap for a page that is not there yet, and the screen kept when only the search changes.

import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import { BookOpenIcon, UtensilsIcon } from "lucide-react";
import { beforeAll, describe, expect, test, vi } from "vite-plus/test";

import { instantNavigation, routerDefaults } from "./app-router";
import { AppShell } from "./app-shell";

const NAV = [
	{ to: "/", label: "Today", icon: UtensilsIcon, description: "What you ate" },
	{
		to: "/foods",
		label: "Foods",
		icon: BookOpenIcon,
		description: "Your foods",
	},
];

beforeAll(() => {
	Element.prototype.scrollTo = () => {};
	globalThis.IntersectionObserver ??= class {
		readonly root = null;
		readonly rootMargin = "";
		readonly scrollMargin = "";
		readonly thresholds = [];
		observe() {}
		unobserve() {}
		disconnect() {}
		takeRecords() {
			return [];
		}
	};
});

/** A loader that answers when the test says so. */
function held() {
	const waiting: (() => void)[] = [];
	const load = vi.fn(
		() =>
			new Promise<string>((resolve) => {
				waiting.push(() => resolve(`answer ${load.mock.calls.length}`));
			}),
	);
	const answer = () =>
		act(async () => {
			for (const resolve of waiting.splice(0)) resolve();
		});
	return { load, answer };
}

function appRouter({
	prefetch,
	prefetchAfter,
}: { prefetch?: () => void; prefetchAfter?: () => Promise<void> } = {}) {
	const today = vi.fn((day: string) => day);
	const foods = held();
	const otherDay = held();
	const root = createRootRoute({
		component: () => (
			<AppShell
				nav={NAV}
				name="Demo"
				logo={<span>logo</span>}
				label="sam"
				timeZone="Europe/London"
				prefetch={prefetch}
				prefetchAfter={prefetchAfter}
			>
				<Outlet />
			</AppShell>
		),
	});
	const todayRoute = createRoute({
		getParentRoute: () => root,
		path: "/",
		validateSearch: (s: Record<string, unknown>): { day?: string } =>
			typeof s.day === "string" ? { day: s.day } : {},
		loaderDeps: ({ search }) => ({ day: search.day }),
		loader: async ({ deps }) => {
			if (deps.day) await otherDay.load();
			return today(deps.day ?? "today");
		},
		component: function Today() {
			return <p>showing {todayRoute.useLoaderData()}</p>;
		},
	});
	const foodsRoute = createRoute({
		getParentRoute: () => root,
		path: "/foods",
		loader: foods.load,
		component: function Foods() {
			return <p>foods: {foodsRoute.useLoaderData()}</p>;
		},
	});
	const router = instantNavigation(
		createRouter({
			routeTree: root.addChildren([todayRoute, foodsRoute]),
			history: createMemoryHistory({ initialEntries: ["/"] }),
			...routerDefaults,
		}),
	);
	return { router, today, foods, otherDay };
}

const skeleton = () => document.querySelector("[data-page-skeleton]");

describe("instant navigation", () => {
	test("the other sections load after the first page, with the app's own data", async () => {
		const prefetch = vi.fn();
		const { router, foods } = appRouter({ prefetch });
		render(<RouterProvider router={router} />);
		await screen.findByText("showing today");
		expect(foods.load).not.toHaveBeenCalled();

		await waitFor(() => expect(foods.load).toHaveBeenCalledOnce());
		expect(prefetch).toHaveBeenCalledOnce();
	});

	test("nothing is loaded ahead before the app says its first screen is read", async () => {
		let read = () => {};
		const prefetchAfter = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					read = resolve;
				}),
		);
		const { router, foods } = appRouter({ prefetchAfter });
		render(<RouterProvider router={router} />);
		await waitFor(() => expect(prefetchAfter).toHaveBeenCalledOnce());
		expect(foods.load).not.toHaveBeenCalled();

		await act(async () => read());
		await waitFor(() => expect(foods.load).toHaveBeenCalledOnce());
	});

	test("a section already loaded is drawn with the tap, then read again behind it", async () => {
		const { router, foods } = appRouter();
		render(<RouterProvider router={router} />);
		await waitFor(() => expect(foods.load).toHaveBeenCalledOnce());
		await foods.answer();

		await act(() => router.navigate({ to: "/foods" }));
		expect(screen.getByText("foods: answer 1")).toBeDefined();
		expect(skeleton()).toBeNull();

		await foods.answer();
		await screen.findByText("foods: answer 2");
	});

	test("a section still on its way shows its skeleton with the tap", async () => {
		const { router, foods } = appRouter();
		render(<RouterProvider router={router} />);
		await screen.findByText("showing today");

		// tapped before the prefetch ran: the loader does not answer yet
		act(() => {
			void router.navigate({ to: "/foods" });
		});
		await waitFor(() => expect(skeleton()).not.toBeNull());
		// the default skeleton takes the section's name for its title
		expect(screen.getByRole("heading", { name: "Foods" })).toBeDefined();
		// the screen left is hidden (React keeps it aside until the new one is drawn)
		expect(screen.queryByText("showing today")?.style.display).toBe("none");

		await foods.answer();
		await screen.findByText("foods: answer 1");
		expect(skeleton()).toBeNull();
	});

	test("the same page with another search keeps its screen while it loads", async () => {
		const { router, otherDay } = appRouter();
		render(<RouterProvider router={router} />);
		await screen.findByText("showing today");

		act(() => {
			void router.navigate({ to: "/", search: { day: "monday" } });
		});
		await waitFor(() => expect(otherDay.load).toHaveBeenCalledOnce());
		expect(screen.getByText("showing today")).toBeDefined();
		expect(skeleton()).toBeNull();

		await otherDay.answer();
		await screen.findByText("showing monday");
	});
});
