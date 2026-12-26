// The small choice and display pieces: a toggle group (one pressed at most, pressed again to let go),
// tabs (manual activation, a disabled tab skipped), a progress bar, a meter, a card and an empty state.

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { checkPattern } from "@ui-sdk/core/testing";
import { InboxIcon } from "lucide-react";
import * as React from "react";
import { describe, expect, test } from "vite-plus/test";

import { Card } from "./card";
import { EmptyState } from "./empty-state";
import { Meter } from "./meter";
import { Progress } from "./progress";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./tabs";
import {
	ToggleGroup,
	ToggleGroupItem,
	ToggleGroupMultiple,
} from "./toggle-group";

function Toggles({ deselectable }: { deselectable?: boolean }) {
	const [value, setValue] = React.useState<"a" | "b" | null>("a");
	return (
		<>
			<ToggleGroup
				label="Rater"
				value={value}
				onChange={(v) => setValue(v === "a" || v === "b" ? v : null)}
				deselectable={deselectable}
			>
				<ToggleGroupItem value="a">Alpha</ToggleGroupItem>
				<ToggleGroupItem value="b">Beta</ToggleGroupItem>
			</ToggleGroup>
			<output>{value ?? "none"}</output>
		</>
	);
}

describe("ToggleGroup", () => {
	test("presses one button at a time and lets go when pressed again", async () => {
		const user = userEvent.setup();
		render(<Toggles />);
		const group = screen.getByRole("group", { name: "Rater" });
		expect(group).toBeTruthy();
		const alpha = screen.getByRole("button", { name: "Alpha" });
		const beta = screen.getByRole("button", { name: "Beta" });
		expect(alpha.getAttribute("aria-pressed")).toBe("true");
		expect(alpha.hasAttribute("data-pressed")).toBe(true);
		await user.click(beta);
		expect(beta.getAttribute("aria-pressed")).toBe("true");
		expect(alpha.getAttribute("aria-pressed")).toBe("false");
		await user.click(beta);
		expect(screen.getByRole("status").textContent).toBe("none");
	});

	test("not deselectable: the pressed button stays pressed", async () => {
		const user = userEvent.setup();
		render(<Toggles deselectable={false} />);
		await user.click(screen.getByRole("button", { name: "Alpha" }));
		expect(screen.getByRole("status").textContent).toBe("a");
	});
});

function Several({ disabled }: { disabled?: boolean }) {
	const [value, setValue] = React.useState<string[]>([]);
	return (
		<>
			<ToggleGroupMultiple
				label="Colours"
				value={value}
				onChange={setValue}
				disabled={disabled}
			>
				<ToggleGroupItem value="navy">Navy</ToggleGroupItem>
				<ToggleGroupItem value="olive">Olive</ToggleGroupItem>
			</ToggleGroupMultiple>
			<output>{value.join(",") || "none"}</output>
		</>
	);
}

describe("ToggleGroupMultiple", () => {
	test("keeps several buttons pressed and lets each one go", async () => {
		const user = userEvent.setup();
		render(<Several />);
		expect(screen.getByRole("group", { name: "Colours" })).toBeTruthy();
		await user.click(screen.getByRole("button", { name: "Navy" }));
		await user.click(screen.getByRole("button", { name: "Olive" }));
		expect(screen.getByRole("status").textContent).toBe("navy,olive");
		expect(
			screen.getByRole("button", { name: "Navy" }).getAttribute("aria-pressed"),
		).toBe("true");
		await user.click(screen.getByRole("button", { name: "Navy" }));
		expect(screen.getByRole("status").textContent).toBe("olive");
	});

	test("disabled: no button can be pressed", async () => {
		const user = userEvent.setup();
		render(<Several disabled />);
		await user.click(screen.getByRole("button", { name: "Navy" }));
		expect(screen.getByRole("status").textContent).toBe("none");
	});
});

function ThreeTabs() {
	const [tab, setTab] = React.useState("one");
	return (
		<Tabs value={tab} onChange={setTab}>
			<TabsList label="Views">
				<TabsTab value="one">One</TabsTab>
				<TabsTab value="two">Two</TabsTab>
				<TabsTab value="three" disabled>
					Three
				</TabsTab>
			</TabsList>
			<TabsPanel value="one">First panel</TabsPanel>
			<TabsPanel value="two">Second panel</TabsPanel>
			<TabsPanel value="three">Third panel</TabsPanel>
		</Tabs>
	);
}

describe("Tabs", () => {
	test("follows the tabs pattern and shows the chosen panel", async () => {
		const user = userEvent.setup();
		render(<ThreeTabs />);
		const list = screen.getByRole("tablist", { name: "Views" });
		await checkPattern(list, "tabs");
		expect(screen.getByRole("tabpanel").textContent).toBe("First panel");
		await user.click(screen.getByRole("tab", { name: "Two" }));
		expect(screen.getByRole("tabpanel").textContent).toBe("Second panel");
		expect(
			screen.getByRole("tab", { name: "Three" }).getAttribute("aria-disabled"),
		).toBe("true");
	});
});

describe("Progress", () => {
	test("is a named progressbar, its value kept within the range", () => {
		render(<Progress value={140} label="Done" />);
		const bar = screen.getByRole("progressbar", { name: "Done" });
		expect(bar.getAttribute("aria-valuenow")).toBe("100");
	});
});

describe("Meter", () => {
	test("is a named meter, its value kept within the range and said in the format given", () => {
		render(
			<Meter
				value={60}
				max={50}
				label="Spent of the budget"
				format={{ style: "currency", currency: "USD" }}
			/>,
		);
		const meter = screen.getByRole("meter", { name: "Spent of the budget" });
		expect(meter.getAttribute("aria-valuenow")).toBe("50");
		expect(meter.getAttribute("aria-valuemax")).toBe("50");
		expect(meter.getAttribute("aria-valuetext")).toContain("60");
	});
});

describe("Card and EmptyState", () => {
	test("a card shows its title, description, action and footer", () => {
		render(
			<Card
				title="Sources"
				description="Where the entries came from"
				action={<span>Action</span>}
				footer="Updated today"
			>
				Body
			</Card>,
		);
		expect(screen.getByRole("heading", { name: "Sources" })).toBeTruthy();
		expect(screen.getByText("Where the entries came from")).toBeTruthy();
		expect(screen.getByText("Action")).toBeTruthy();
		expect(screen.getByText("Body")).toBeTruthy();
		expect(screen.getByText("Updated today")).toBeTruthy();
	});

	test("an empty state shows its title, description and action", () => {
		render(
			<EmptyState
				icon={InboxIcon}
				title="Nothing here"
				description="Add a first one"
				action={<span>Add</span>}
			/>,
		);
		expect(screen.getByText("Nothing here")).toBeTruthy();
		expect(screen.getByText("Add a first one")).toBeTruthy();
		expect(screen.getByText("Add")).toBeTruthy();
	});
});
