// The data table: sort by a header, search every column, filter by a facet, open a row by its named
// button, page through the rows; and the section tabs of a page (NavTabs), current on a sub-page.

import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, test, vi } from "vite-plus/test";

import { DataTable, inSet, SortHeader } from "./data-table";
import { isTabCurrent, NavTabs } from "./nav-tabs";

type Fruit = { name: string; colour: string; weight: number };

const FRUITS: Fruit[] = [
	{ name: "Apple", colour: "red", weight: 150 },
	{ name: "Banana", colour: "yellow", weight: 120 },
	{ name: "Cherry", colour: "red", weight: 8 },
	{ name: "Lemon", colour: "yellow", weight: 90 },
	{ name: "Lime", colour: "green", weight: 60 },
];

const COLUMNS: ColumnDef<Fruit, unknown>[] = [
	{
		accessorKey: "name",
		header: ({ column }) => <SortHeader column={column} title="Name" />,
		meta: { label: "Name" },
	},
	{
		accessorKey: "colour",
		header: "Colour",
		filterFn: inSet,
		meta: { label: "Colour" },
	},
	{
		accessorKey: "weight",
		header: ({ column }) => <SortHeader column={column} title="Weight" />,
		meta: { label: "Weight" },
	},
];

function names() {
	const body = screen.getAllByRole("rowgroup")[1];
	if (!body) throw new Error("no table body");
	return within(body)
		.getAllByRole("row")
		.map((r) => r.querySelector("td")?.textContent);
}

describe("DataTable", () => {
	test("sorts by a header and says so in its name", async () => {
		const user = userEvent.setup();
		render(<DataTable data={FRUITS} columns={COLUMNS} />);
		await user.click(screen.getByRole("button", { name: "Weight, sort" }));
		expect(names()).toEqual(["Cherry", "Lime", "Lemon", "Banana", "Apple"]);
		await user.click(
			screen.getByRole("button", { name: "Weight, sorted ascending" }),
		);
		expect(names()[0]).toBe("Apple");
		expect(
			screen.getByRole("button", { name: "Weight, sorted descending" }),
		).toBeTruthy();
	});

	test("searches every column and resets", async () => {
		const user = userEvent.setup();
		render(<DataTable data={FRUITS} columns={COLUMNS} />);
		await user.type(
			screen.getByRole("searchbox", { name: "Search the table" }),
			"yellow",
		);
		expect(names()).toEqual(["Banana", "Lemon"]);
		await user.click(screen.getByRole("button", { name: "Reset" }));
		expect(names()).toHaveLength(5);
	});

	test("filters by several values of a facet", async () => {
		const user = userEvent.setup();
		render(
			<DataTable
				data={FRUITS}
				columns={COLUMNS}
				facets={[{ column: "colour", title: "Colour" }]}
			/>,
		);
		await user.click(screen.getByRole("button", { name: "Filter by colour" }));
		const menu = await screen.findByRole("menu");
		await user.click(
			within(menu).getByRole("menuitemcheckbox", { name: /red/ }),
		);
		expect(names()).toEqual(["Apple", "Cherry"]);
		await user.click(
			within(menu).getByRole("menuitemcheckbox", { name: /green/ }),
		);
		expect(names()).toEqual(["Apple", "Cherry", "Lime"]);
		expect(
			screen.getByRole("button", { name: "Filter by colour, 2 chosen" }),
		).toBeTruthy();
	});

	test("opens a row by its named button, once", async () => {
		const user = userEvent.setup();
		const open = vi.fn();
		render(
			<DataTable
				data={FRUITS}
				columns={COLUMNS}
				onRowClick={open}
				rowLabel={(f) => `Open ${f.name}`}
			/>,
		);
		await user.click(screen.getByRole("button", { name: "Open Lime" }));
		expect(open).toHaveBeenCalledTimes(1);
		expect(open).toHaveBeenCalledWith(FRUITS[4]);
	});

	test("pages through the rows", async () => {
		const user = userEvent.setup();
		render(<DataTable data={FRUITS} columns={COLUMNS} pageSize={2} />);
		expect(names()).toEqual(["Apple", "Banana"]);
		await user.click(screen.getByRole("button", { name: /next page/i }));
		expect(names()).toEqual(["Cherry", "Lemon"]);
	});

	test("has no page buttons when there is one page", () => {
		render(<DataTable data={FRUITS} columns={COLUMNS} />);
		expect(screen.queryByRole("button", { name: /next page/i })).toBeNull();
	});

	test("says when nothing matches", async () => {
		const user = userEvent.setup();
		render(<DataTable data={FRUITS} columns={COLUMNS} empty="No fruit." />);
		await user.type(screen.getByRole("searchbox"), "kiwi");
		expect(screen.getByText("No fruit.")).toBeTruthy();
	});
});

describe("NavTabs", () => {
	beforeAll(() => {
		// jsdom has no scrolling: the router scrolls to the top on a new page
		window.scrollTo = () => {};
	});

	test("a section's root is current only on itself, a tab stays current on its sub-pages", async () => {
		const rootRoute = createRootRoute({
			component: () => (
				<>
					<NavTabs
						label="Sections"
						items={[
							{ to: "/", label: "Home", exact: true },
							{ to: "/review", label: "Review" },
						]}
					/>
					<Outlet />
				</>
			),
		});
		const page = (path: string) =>
			createRoute({
				getParentRoute: () => rootRoute,
				path,
				component: () => null,
			});
		const router = createRouter({
			routeTree: rootRoute.addChildren([page("/"), page("/review/$id")]),
			history: createMemoryHistory({ initialEntries: ["/review/42"] }),
		});
		render(<RouterProvider router={router} />);
		const nav = await screen.findByRole("navigation", { name: "Sections" });
		expect(
			within(nav)
				.getByRole("link", { name: "Review" })
				.getAttribute("aria-current"),
		).toBe("page");
		expect(
			within(nav)
				.getByRole("link", { name: "Home" })
				.hasAttribute("aria-current"),
		).toBe(false);
	});

	test("a tab's badge is drawn with its own spoken label, and hidden at 0", async () => {
		const rootRoute = createRootRoute({
			component: () => (
				<NavTabs
					label="Sections"
					replace
					items={[
						{
							to: "/",
							label: "Home",
							exact: true,
							badge: { count: 0, label: "none" },
						},
						{
							to: "/review",
							label: "Review",
							badge: { count: 2, label: "2 waiting" },
						},
					]}
				/>
			),
		});
		const router = createRouter({
			routeTree: rootRoute.addChildren([
				createRoute({
					getParentRoute: () => rootRoute,
					path: "/",
					component: () => null,
				}),
			]),
			history: createMemoryHistory({ initialEntries: ["/"] }),
		});
		render(<RouterProvider router={router} />);
		const nav = await screen.findByRole("navigation", { name: "Sections" });
		expect(
			within(nav).getByRole("link", { name: /^Review\s*2 waiting$/ }),
		).toBeTruthy();
		expect(within(nav).getByRole("link", { name: "Home" }).textContent).toBe(
			"Home",
		);
	});

	test("isTabCurrent", () => {
		expect(isTabCurrent({ to: "/a", exact: true }, "/a/")).toBe(true);
		expect(isTabCurrent({ to: "/a", exact: true }, "/a/b")).toBe(false);
		expect(isTabCurrent({ to: "/a" }, "/a/b")).toBe(true);
		expect(isTabCurrent({ to: "/a" }, "/ab")).toBe(false);
	});
});
