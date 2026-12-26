// Screen tabs: the tabs pattern, and the "grid" mode where a desktop shows every panel side by side
// (without the tabs) while a phone shows one at a time.

import { act, render, screen } from "@testing-library/react";
import { checkPattern, settle } from "@ui-sdk/core/testing";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { ScreenTabPanel, ScreenTabs } from "./screen-tabs";

const TABS = [
	{ value: "envelopes", label: "Envelopes" },
	{ value: "flow", label: "Flow" },
] as const;

/** The viewport: a desktop (1024 px and wider) or a phone. */
function viewport(desktop: boolean) {
	vi.spyOn(window, "matchMedia").mockImplementation(
		(query: string) =>
			({
				matches: desktop && query === "(min-width: 64rem)",
				media: query,
				addEventListener() {},
				removeEventListener() {},
				addListener() {},
				removeListener() {},
				onchange: null,
				dispatchEvent: () => false,
			}) as MediaQueryList,
	);
}

function Month({ desktop }: { desktop?: "tabs" | "grid" }) {
	const [tab, setTab] = useState<"envelopes" | "flow">("envelopes");
	return (
		<ScreenTabs
			tabs={TABS}
			value={tab}
			onChange={setTab}
			label="Month views"
			desktop={desktop}
		>
			<ScreenTabPanel value="envelopes">Spent 1,241</ScreenTabPanel>
			<ScreenTabPanel value="flow">Money in</ScreenTabPanel>
		</ScreenTabs>
	);
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("screen tabs", () => {
	test("form the tabs pattern and show the selected panel only", async () => {
		viewport(false);
		render(<Month />);
		await act(settle);
		expect(screen.getByRole("tabpanel").textContent).toBe("Spent 1,241");
		expect(screen.queryByText("Money in")).toBeNull();
		await checkPattern(
			screen.getByRole("tablist", { name: "Month views" }),
			"tabs",
		);
	});

	test("grid mode, phone: one panel at a time, as tabs", async () => {
		viewport(false);
		render(<Month desktop="grid" />);
		await act(settle);
		expect(screen.getByRole("tabpanel").textContent).toBe("Spent 1,241");
		expect(screen.queryByText("Money in")).toBeNull();
	});

	test("grid mode, desktop: every panel, as plain content, and the tabs hidden", async () => {
		viewport(true);
		render(<Month desktop="grid" />);
		await act(settle);
		expect(screen.getByText("Spent 1,241")).toBeTruthy();
		expect(screen.getByText("Money in")).toBeTruthy();
		expect(screen.queryByRole("tabpanel")).toBeNull();
		expect(
			screen.getByRole("tablist", { name: "Month views" }).className,
		).toContain("lg:hidden");
	});

	test("tabs mode, desktop: still tabs", async () => {
		viewport(true);
		render(<Month />);
		await act(settle);
		expect(screen.getByRole("tabpanel").textContent).toBe("Spent 1,241");
		expect(screen.queryByText("Money in")).toBeNull();
	});
});
