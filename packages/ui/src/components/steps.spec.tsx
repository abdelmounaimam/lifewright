// Steps say everything in words: the name, the count and the part of the step before.

import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import { type Step, stepRate, Steps } from "./steps";

const STEPS: Step[] = [
	{ id: "written", label: "Written to", count: 24 },
	{ id: "answered", label: "Answered", count: 9 },
	{ id: "visited", label: "Visited", count: 3, of: "written", detail: "Soon" },
];

test("each step says its count, and its part of the step before or of the one it names", () => {
	render(<Steps steps={STEPS} label="Homes" locale="en-GB" />);
	const rows = within(screen.getByRole("list", { name: "Homes" })).getAllByRole(
		"listitem",
	);
	const text = rows.map((r) => r.textContent?.replace(/\s+/g, " ").trim());
	expect(text).toEqual([
		"Written to24",
		"Answered38% of written to 9",
		"Visited13% of written to 3Soon",
	]);
});

test("nothing to compare with gives no rate, never a division by zero", () => {
	const none: Step[] = [
		{ id: "a", label: "A", count: 0 },
		{ id: "b", label: "B", count: 0 },
		{ id: "c", label: "C", count: 2, of: "gone" },
	];
	expect(none.map((_, i) => stepRate(none, i))).toEqual([null, null, null]);
	render(<Steps steps={none} label="Empty" />);
	expect(screen.queryByText(/%|NaN/)).toBeNull();
});
