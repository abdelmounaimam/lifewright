// The estimate offered to someone without a target: "Use it" writes the figure they just read, in their
// own unit, and what the estimate is not made for is said beside it.

import type * as Screen from "@lifewright/app/screen";
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { DEFAULT_SETTINGS } from "#/food/contract";
import { NOT_COVERED } from "#/food/engine/start";
import { ROBIN } from "#/server/food/robin";

import { TargetsCard } from "./food-cards";

const viewer = vi.hoisted(() => ({ energy: "kcal" }));
vi.mock("#/lib/food-live", () => ({ liveFood: {} }));
vi.mock("@lifewright/app/screen", async (original) => ({
	...(await original<typeof Screen>()),
	useViewer: () => ({
		...ROBIN.subject,
		units: { ...ROBIN.subject.units, energy: viewer.energy },
	}),
}));

afterEach(() => {
	document.body.innerHTML = "";
});

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

for (const [unit, shown] of [
	["kcal", "2350"],
	["kJ", "9800"],
] as const)
	test(`"Use it" fills the figure it shows, in ${unit}`, async () => {
		viewer.energy = unit;
		const router = createRouter({
			routeTree: createRootRoute({
				component: () => (
					<TargetsCard settings={DEFAULT_SETTINGS} startingKcal={2350} />
				),
			}),
			history: createMemoryHistory({ initialEntries: ["/"] }),
		});
		await act(async () => {
			render(<RouterProvider router={router} />);
		});
		const line = await screen.findByText(/An estimate to start from/);
		expect(digits(line.querySelector(".amount")?.textContent)).toBe(shown);
		expect(line.textContent).toContain(NOT_COVERED);
		await userEvent.click(screen.getByRole("button", { name: "Use it" }));
		const field = screen.getByLabelText<HTMLInputElement>("Energy");
		expect(digits(field.value)).toBe(shown);
	});
