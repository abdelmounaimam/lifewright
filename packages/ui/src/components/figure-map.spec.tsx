// The figure map: a drawing whose regions are buttons. Each region is found by its role and name,
// pressed by a click, Enter or Space, reports `aria-pressed` once a selection is given, and the
// outline under it is no control.

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { describe, expect, test } from "vite-plus/test";

import { FigureMap } from "./figure-map";

const REGIONS = [
	{ id: "north", label: "North field", paths: ["M0 0h10v10H0Z"] },
	{
		id: "south",
		label: "South fields",
		paths: ["M0 20h10v10H0Z", "M20 20h10v10H20Z"],
		className: "fill-primary",
	},
];

function Map({ selectable }: { selectable?: boolean }) {
	const [picked, setPicked] = React.useState<string[]>([]);
	return (
		<>
			<FigureMap
				label="Farm"
				viewBox="0 0 40 40"
				outline={["M0 0h40v40H0Z"]}
				regions={REGIONS}
				onSelect={(id) => setPicked((p) => [...p, id])}
				selected={selectable ? (picked.at(-1) ?? null) : undefined}
			/>
			<output>{picked.join(",") || "none"}</output>
		</>
	);
}

describe("FigureMap", () => {
	test("each region is a named button inside the named drawing", () => {
		render(<Map />);
		expect(screen.getByRole("group", { name: "Farm" })).toBeTruthy();
		const south = screen.getByRole("button", { name: "South fields" });
		expect(south.tagName.toLowerCase()).toBe("g");
		// its two shapes, then the unseen rim of each, which takes a tap in the gap between them
		const shapes = [...south.querySelectorAll("path")];
		expect(shapes).toHaveLength(4);
		expect(shapes.slice(2).map((p) => p.getAttribute("d"))).toEqual(
			shapes.slice(0, 2).map((p) => p.getAttribute("d")),
		);
		expect(south.getAttribute("class")).toContain("fill-primary");
		expect(screen.getAllByRole("button")).toHaveLength(2);
		// no selection given: no pressed state either
		expect(south.hasAttribute("aria-pressed")).toBe(false);
	});

	test("a click, Enter and Space call onSelect", async () => {
		const user = userEvent.setup();
		render(<Map />);
		await user.tab();
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "North field" }),
		);
		await user.tab();
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "South fields" }),
		);
		await user.keyboard("{Enter}");
		expect(screen.getByRole("status").textContent).toBe("south");
		await user.keyboard(" ");
		expect(screen.getByRole("status").textContent).toBe("south,south");
		await user.click(screen.getByRole("button", { name: "North field" }));
		expect(screen.getByRole("status").textContent).toBe("south,south,north");
	});

	test("aria-pressed follows selected", async () => {
		const user = userEvent.setup();
		render(<Map selectable />);
		const north = screen.getByRole("button", { name: "North field" });
		const south = screen.getByRole("button", { name: "South fields" });
		expect(north.getAttribute("aria-pressed")).toBe("false");
		await user.click(south);
		expect(south.getAttribute("aria-pressed")).toBe("true");
		expect(north.getAttribute("aria-pressed")).toBe("false");
	});

	test("the outline is hidden and not focusable", async () => {
		const user = userEvent.setup();
		const { container } = render(<Map />);
		const outline = container.querySelector("svg > g[aria-hidden='true']");
		expect(outline).toBeTruthy();
		expect(outline?.hasAttribute("tabindex")).toBe(false);
		await user.tab();
		await user.tab();
		await user.tab();
		// past the two regions, focus leaves the drawing
		expect(document.activeElement).toBe(document.body);
	});
});
