// The app shell: the sections in the sidebar and the tab bar, the section kept highlighted on Settings,
// the app's slots, and the page header's gear and offline time. Rendered in a memory router, as an app
// renders it around its screens.

import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, within } from "@testing-library/react";
import { BookOpenIcon, SettingsIcon, UtensilsIcon } from "lucide-react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, test } from "vite-plus/test";

import { AppShell, isActive, tabBarPath } from "./app-shell";
import { asOfText, PageHeader } from "./page-header";

const NAV = [
	{ to: "/", label: "Today", icon: UtensilsIcon, description: "What you ate" },
	{
		to: "/foods",
		label: "Foods",
		icon: BookOpenIcon,
		description: "Your foods",
	},
];
const SETTINGS = {
	to: "/settings",
	label: "Settings",
	icon: SettingsIcon,
	description: "Targets",
};

beforeAll(() => {
	// jsdom has no scrolling: the shell scrolls a new screen to the top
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

function shellRouter(
	at: string,
	end?: React.ReactNode,
	slots: Partial<
		Pick<
			React.ComponentProps<typeof AppShell>,
			"dock" | "fill" | "onSectionClick" | "account" | "settings" | "nav"
		>
	> = {},
) {
	const root = createRootRoute({
		component: () => (
			<AppShell
				nav={NAV}
				settings={SETTINGS}
				name="Demo"
				logo={<span>logo</span>}
				label="sam"
				timeZone="Europe/London"
				tabBarEnd={end}
				{...slots}
			>
				<Outlet />
			</AppShell>
		),
	});
	const page = (path: string, title: string) =>
		createRoute({
			getParentRoute: () => root,
			path,
			component: () => (
				<PageHeader title={title} settings={path !== "/settings"} />
			),
		});
	return createRouter({
		routeTree: root.addChildren([
			page("/", "Today"),
			page("/foods", "Foods"),
			page("/settings", "Settings"),
			createRoute({
				getParentRoute: () => root,
				path: "/foods/$id",
				component: () => (
					<PageHeader title="Apple" back="always" settings={false} />
				),
			}),
			createRoute({
				getParentRoute: () => root,
				path: "/today/$id",
				component: () => <PageHeader title="Lunch" back />,
			}),
		]),
		history: createMemoryHistory({ initialEntries: [at] }),
	});
}

function renderShell(...args: Parameters<typeof shellRouter>) {
	const router = shellRouter(...args);
	render(<RouterProvider router={router} />);
	return router;
}

/** The two navigations: the sidebar's (first) and the tab bar's. */
async function navs() {
	const [sidebar, tabBar] = await screen.findAllByRole("navigation", {
		name: "Main",
	});
	if (!sidebar || !tabBar) throw new Error("two navigations expected");
	return { sidebar, tabBar };
}

afterEach(() => {
	document.documentElement.style.visibility = "";
});

describe("AppShell", () => {
	test("the sidebar lists the sections and Settings, the tab bar the sections and the app's slot", async () => {
		renderShell("/", <button type="button">Add food</button>);
		const { sidebar, tabBar } = await navs();
		expect(
			within(sidebar)
				.getAllByRole("link")
				.map((a) => a.textContent),
		).toEqual(["Today", "Foods"]);
		expect(screen.getAllByRole("link", { name: "Settings" })).toHaveLength(2);
		expect(
			within(tabBar)
				.getAllByRole("link")
				.map((a) => a.textContent),
		).toEqual(["Today", "Foods"]);
		expect(
			within(tabBar).getByRole("button", { name: "Add food" }),
		).toBeTruthy();
		expect(screen.getByText("Demo")).toBeTruthy();
		expect(screen.getByText("sam")).toBeTruthy();
		expect(screen.getByRole("region", { name: "Page content" }).id).toBe(
			"page-scroll",
		);
	});

	test("the tab bar is a capsule of glyphs: each tab keeps its name, and the app's slot reserves the gutters", async () => {
		renderShell("/", <button type="button">Add food</button>);
		const { tabBar } = await navs();
		const today = within(tabBar).getByRole("link", { name: "Today" });
		// the name is there for a screen reader and the agent bridge, not drawn; a pointer gets a tooltip
		expect(today.querySelector(".sr-only")?.textContent).toBe("Today");
		expect(today.getAttribute("title")).toBe("Today");
		expect(today.querySelector("svg")).toBeTruthy();
		// the current tab sits in a filled pill
		expect(today.className).toContain("bg-[color-mix");
		expect(
			within(tabBar).getByRole("link", { name: "Foods" }).className,
		).not.toContain("bg-[color-mix");
		// the slot is beside the capsule, not a tab of it, and both gutters are kept
		expect(
			within(tabBar).getByRole("button", { name: "Add food" }).closest("ul"),
		).toBeNull();
		expect(tabBar.className).toContain("px-20");
	});

	test("without the app's slot the capsule keeps the screen's margins only", async () => {
		renderShell("/");
		const { tabBar } = await navs();
		expect(tabBar.className).not.toContain("px-20");
		expect(tabBar.className).toContain("px-4");
	});

	test("the current section is the page; on Settings the tab bar keeps the section you came from", async () => {
		const router = renderShell("/foods");
		const { tabBar } = await navs();
		expect(
			within(tabBar)
				.getByRole("link", { name: "Foods" })
				.getAttribute("aria-current"),
		).toBe("page");
		await act(() => router.navigate({ to: "/settings" }));
		await screen.findByRole("heading", { name: "Settings" });
		const foods = within(tabBar).getByRole("link", { name: "Foods" });
		// highlighted, but not the current page
		expect(foods.getAttribute("aria-current")).toBeNull();
		expect(foods.className).toContain("text-primary-strong");
	});

	test("the page header's gear opens Settings, and is off on Settings itself", async () => {
		const router = renderShell("/");
		await screen.findByRole("heading", { name: "Today" });
		const gear = screen
			.getAllByRole("link", { name: "Settings" })
			.find((a) => a.closest("header"));
		expect(gear?.getAttribute("href")).toBe("/settings");
		await act(() => router.navigate({ to: "/settings" }));
		await screen.findByRole("heading", { name: "Settings" });
		expect(
			screen
				.getAllByRole("link", { name: "Settings" })
				.some((a) => a.closest("header")),
		).toBe(false);
	});
});

describe("AppShell slots", () => {
	test("the dock sits outside the page and the navigation, its height on <html>", async () => {
		renderShell("/", undefined, {
			dock: <aside aria-label="Timer">1:30</aside>,
		});
		const dock = await screen.findByRole("complementary", { name: "Timer" });
		expect(dock.closest("main")).toBeNull();
		expect(dock.closest("nav")).toBeNull();
		expect(dock.closest("[data-shell-dock]")).toBeTruthy();
		expect(
			document.documentElement.style.getPropertyValue("--dock-h"),
		).not.toBe("");
	});

	test("fill: the screen gets a column of its own instead of the page scroller", async () => {
		renderShell("/", undefined, { fill: true });
		await screen.findByRole("heading", { name: "Today" });
		expect(screen.queryByRole("region", { name: "Page content" })).toBeNull();
		expect(screen.getByRole("main").closest("[data-shell-fill]")).toBeTruthy();
	});

	test("onSectionClick runs before a section's navigation and can replace it", async () => {
		const seen: string[] = [];
		const router = renderShell("/", undefined, {
			onSectionClick: (to, event) => {
				seen.push(to);
				if (to === "/foods") {
					event.preventDefault();
					void router.navigate({ to: "/settings" });
				}
			},
		});
		const { tabBar } = await navs();
		await act(async () =>
			within(tabBar).getByRole("link", { name: "Foods" }).click(),
		);
		await screen.findByRole("heading", { name: "Settings" });
		expect(seen).toEqual(["/foods"]);
	});

	test("a pushed screen's back button: its own name and its own way back", async () => {
		let backs = 0;
		const root = createRootRoute({
			component: () => (
				<PageHeader
					title="Lunch"
					back
					backLabel="Back to Today"
					onBack={() => backs++}
					settings={false}
				/>
			),
		});
		render(
			<RouterProvider
				router={createRouter({
					routeTree: root,
					history: createMemoryHistory({ initialEntries: ["/"] }),
				})}
			/>,
		);
		await act(async () =>
			(await screen.findByRole("button", { name: "Back to Today" })).click(),
		);
		expect(backs).toBe(1);
	});
});

describe("an app's own pieces", () => {
	test("a section's badge: on its tab's glyph and at its sidebar row, read with its name", async () => {
		renderShell("/", undefined, {
			nav: [NAV[0]!, { ...NAV[1]!, badge: 2 }],
		});
		const { sidebar, tabBar } = await navs();
		for (const bar of [sidebar, tabBar])
			expect(
				within(bar)
					.getByRole("link", { name: /Foods/ })
					.textContent?.includes("2"),
			).toBe(true);
		// no badge on a section without one, nor for a count of 0
		expect(
			within(tabBar).getByRole("link", { name: "Today" }).textContent,
		).toBe("Today");
	});

	test("a section may use an app's own glyph", async () => {
		const Drawn = ({ className }: { className?: string }) => (
			<svg data-testid="drawn" className={className} />
		);
		renderShell("/", undefined, {
			nav: [{ ...NAV[0]!, icon: Drawn }, NAV[1]!],
		});
		await navs();
		expect(screen.getAllByTestId("drawn")).toHaveLength(2);
	});

	test("account: the app's menu in place of Settings, in the sidebar and in every page header", async () => {
		renderShell("/", undefined, {
			settings: undefined,
			account: <button type="button">Account menu</button>,
		});
		const { sidebar } = await navs();
		await screen.findByRole("heading", { name: "Today" });
		const menus = screen.getAllByRole("button", { name: "Account menu" });
		expect(menus).toHaveLength(2);
		expect(
			menus.some((b) => b.closest("aside") === sidebar.closest("aside")),
		).toBe(true);
		expect(menus.some((b) => b.closest("header"))).toBe(true);
		// no Settings anywhere, and the menu replaces "Signed in as"
		expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
		expect(screen.queryByText("sam")).toBeNull();
	});

	test("a pushed screen may keep its back button on a wide screen, and leave out the account for room", async () => {
		const account = <button type="button">Account menu</button>;
		renderShell("/foods/12", undefined, { settings: undefined, account });
		await screen.findByRole("heading", { name: "Apple" });
		const always = within(screen.getByRole("banner")).getByRole("button", {
			name: "Back",
		});
		expect(always.className).not.toContain("lg:hidden");
		// only the sidebar's account menu: the header gives its room to the title
		expect(
			screen.getAllByRole("button", { name: "Account menu" }),
		).toHaveLength(1);
	});

	test("a plain pushed screen's back button is a phone's only", async () => {
		renderShell("/today/1");
		await screen.findByRole("heading", { name: "Lunch" });
		expect(
			within(screen.getByRole("banner")).getByRole("button", { name: "Back" })
				.className,
		).toContain("lg:hidden");
	});
});

describe("helpers", () => {
	test("a section owns its sub paths, the root only itself", () => {
		expect(isActive({ to: "/" }, "/")).toBe(true);
		expect(isActive({ to: "/" }, "/foods")).toBe(false);
		expect(isActive({ to: "/foods" }, "/foods/12")).toBe(true);
		expect(isActive({ to: "/foods" }, "/foodstuff")).toBe(false);
	});

	test("outside the bar, the bar shows where you came from, else the first section", () => {
		expect(tabBarPath(NAV, "/foods", null)).toBe("/foods");
		expect(tabBarPath(NAV, "/settings", "/foods")).toBe("/foods");
		expect(tabBarPath(NAV, "/settings", null)).toBe("/");
	});

	test("the offline note's time: the time alone today, the day and the time another day", () => {
		const saved = Date.parse("2026-06-20T19:57:00Z"); // 20:57 in London (summer time), Saturday
		const london = "Europe/London";
		expect(asOfText(saved, london, Date.parse("2026-06-20T22:00:00Z"))).toBe(
			"20:57",
		);
		expect(asOfText(saved, london, Date.parse("2026-06-21T07:14:00Z"))).toBe(
			"Sat 20 Jun, 20:57",
		);
		// the day is the time zone's: 23:30 UTC on the 20th is already Sunday 00:30 in London
		expect(
			asOfText(
				Date.parse("2026-06-20T23:30:00Z"),
				london,
				Date.parse("2026-06-21T08:00:00Z"),
			),
		).toBe("00:30");
		// their clock and the order of their country, in English words
		expect(
			asOfText(saved, london, Date.parse("2026-06-21T07:14:00Z"), "en-US"),
		).toBe("Sat Jun 20, 08:57 PM");
	});
});

describe("PageHeader, hydrated on an entry that has a way back", () => {
	test("the first render matches the server's HTML, then the back row shows", async () => {
		// the server knows the address only, never the browser's history state
		const server = shellRouter("/settings");
		await server.load();
		const box = document.createElement("div");
		document.body.append(box);
		box.innerHTML = renderToString(<RouterProvider router={server} />);
		expect(box.querySelector("h1")?.textContent).toBe("Settings");

		// Back from another document: the entry still carries the tab it was opened from
		const client = shellRouter("/foods");
		client.history.push("/settings", { from: "Foods" });
		await client.load();
		const errors: unknown[] = [];
		const root = await act(async () =>
			hydrateRoot(box, <RouterProvider router={client} />, {
				onRecoverableError: (e) => errors.push(e),
			}),
		);
		expect(errors).toEqual([]);
		expect(within(box).getByLabelText("Back to Foods")).toBeTruthy();
		act(() => root.unmount());
		box.remove();
	});
});
