// The wrappers of this folder render ui-sdk parts: these check that each one forms the
// WAI-ARIA pattern it stands for (ui-sdk's checkPattern), that the app's own props reach the parts,
// and that the agent bridge can find and use the controls the app builds from them.

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { checkPattern, settle } from "@ui-sdk/core/testing";
import { createAgent } from "@ui-sdk/react/agent";
import { useState } from "react";
import { describe, expect, test, vi } from "vite-plus/test";

import { Button } from "./button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "./collapsible";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "./dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "./dropdown-menu";
import { Input } from "./input";
import { ScreenTabPanel, ScreenTabs } from "./screen-tabs";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "./select";
import { Toaster, toast } from "./sonner";

// one bridge per file: it has no destroy, and remembers what earlier tests removed
let approve = false;
const agent = createAgent({ allow: (step) => !step.confirm || approve });

const live = () =>
	agent
		.snapshot()
		.filter(
			(e) =>
				!e.offPage &&
				e.component !== "more" &&
				e.component !== "closed" &&
				e.component !== "scroll-area",
		);

describe("dialog", () => {
	test("forms the dialog pattern, and Close and Escape return focus to the trigger", async () => {
		const user = userEvent.setup();
		function Finish() {
			const [open, setOpen] = useState(false);
			return (
				<>
					<Button onClick={() => setOpen(true)}>Finish</Button>
					<Dialog open={open} onOpenChange={setOpen}>
						<DialogContent>
							<DialogHeader>
								<DialogTitle>Close the month?</DialogTitle>
								<DialogDescription>2 lines have no category.</DialogDescription>
							</DialogHeader>
							<DialogClose render={<Button variant="outline" />}>
								Keep editing
							</DialogClose>
						</DialogContent>
					</Dialog>
				</>
			);
		}
		render(<Finish />);
		const finish = screen.getByRole("button", { name: "Finish" });
		await user.click(finish);
		await act(settle);
		await user.click(screen.getByRole("button", { name: "Keep editing" }));
		await act(settle);
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(finish);
		// checkPattern presses Escape among its checks, so it runs last
		await user.click(finish);
		await act(settle);
		await checkPattern(
			screen.getByRole("dialog", { name: "Close the month?" }),
			"dialog",
		);
	});
});

describe("dropdown menu", () => {
	test("forms the menu pattern, and an item's onClick runs for a keyboard choice", async () => {
		const user = userEvent.setup();
		const onRename = vi.fn();
		render(
			<DropdownMenu>
				<DropdownMenuTrigger aria-label="Options for Groceries">
					…
				</DropdownMenuTrigger>
				<DropdownMenuContent>
					<DropdownMenuGroup>
						<DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>
						<DropdownMenuItem>Share</DropdownMenuItem>
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>,
		);
		const trigger = screen.getByRole("button", {
			name: "Options for Groceries",
		});
		trigger.focus();
		await user.keyboard("{ArrowDown}");
		await act(settle);
		expect(screen.getByRole("menu")).toBeTruthy();
		await user.keyboard("{Enter}");
		await act(settle);
		expect(onRename).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("menu")).toBeNull();
		expect(document.activeElement).toBe(trigger);
		// checkPattern runs an item and closes the menu, so it runs last
		await user.click(trigger);
		await act(settle);
		await checkPattern(screen.getByRole("menu"), "menu");
	});
});

describe("select", () => {
	test("forms the listbox pattern once open", async () => {
		const user = userEvent.setup();
		render(
			<Select
				items={[
					{ value: "kg", label: "Kilograms" },
					{ value: "lb", label: "Pounds" },
				]}
				defaultValue="kg"
			>
				<SelectTrigger aria-label="Unit">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value="kg">Kilograms</SelectItem>
					<SelectItem value="lb">Pounds</SelectItem>
				</SelectContent>
			</Select>,
		);
		expect(
			screen.getByRole("combobox", { name: "Unit" }).textContent,
		).toContain("Kilograms");
		await user.click(screen.getByRole("combobox", { name: "Unit" }));
		await act(settle);
		await checkPattern(screen.getByRole("listbox"), "listbox");
	});
});

describe("screen tabs", () => {
	test("form the tabs pattern with manual activation", async () => {
		const user = userEvent.setup();
		function Progress() {
			const [tab, setTab] = useState<"week" | "trend" | "notes">("week");
			return (
				<ScreenTabs
					label="Progress views"
					value={tab}
					onChange={setTab}
					tabs={[
						{ value: "week", label: "Week" },
						{ value: "trend", label: "Trend" },
						{ value: "notes", label: "Notes" },
					]}
				>
					<ScreenTabPanel value="week">Spent per week</ScreenTabPanel>
					<ScreenTabPanel value="trend">Six weeks</ScreenTabPanel>
					<ScreenTabPanel value="notes">Notes list</ScreenTabPanel>
				</ScreenTabs>
			);
		}
		const { container } = render(<Progress />);
		await checkPattern(container, "tabs");
		screen.getByRole("tab", { name: "Week" }).focus();
		await user.keyboard("{ArrowRight}");
		// arrows move focus, Enter selects
		expect(document.activeElement?.textContent).toBe("Trend");
		expect(screen.getByRole("tab", { selected: true }).textContent).toBe(
			"Week",
		);
		await user.keyboard("{Enter}");
		expect(screen.getByRole("tab", { selected: true }).textContent).toBe(
			"Trend",
		);
		expect(screen.getByRole("tabpanel").textContent).toBe("Six weeks");
	});
});

describe("collapsible", () => {
	test("forms the disclosure pattern", async () => {
		const { container } = render(
			<Collapsible>
				<CollapsibleTrigger>Sources (3)</CollapsibleTrigger>
				<CollapsibleContent>The list of sources</CollapsibleContent>
			</Collapsible>,
		);
		await checkPattern(container, "disclosure");
	});
});

describe("toasts", () => {
	test("have sonner's API and markup, and an action runs once then dismisses", async () => {
		const user = userEvent.setup();
		const undo = vi.fn();
		render(<Toaster />);
		act(() => {
			toast("Set removed", {
				description: "Lunch, line 3",
				action: { label: "Undo", onClick: undo },
			});
		});
		await act(settle);
		const region = screen.getByRole("region", { name: "Notifications alt+T" });
		const item = region.querySelector("[data-sonner-toast]");
		expect(item?.getAttribute("data-front")).toBe("true");
		expect(item?.querySelector("[data-title]")?.textContent).toBe(
			"Set removed",
		);
		expect(item?.querySelector("[data-description]")?.textContent).toBe(
			"Lunch, line 3",
		);
		await user.click(screen.getByRole("button", { name: "Undo" }));
		await act(settle);
		expect(undo).toHaveBeenCalledTimes(1);
	});

	test("onAutoClose runs when the time runs out, onDismiss when the person closes it", async () => {
		vi.useFakeTimers();
		try {
			const autoClose = vi.fn();
			const dismiss = vi.fn();
			render(<Toaster />);
			act(() => {
				toast("Your collection is ready", {
					id: "timed",
					duration: 1000,
					onAutoClose: autoClose,
					onDismiss: dismiss,
				});
				toast("Link copied", {
					id: "closed",
					onAutoClose: autoClose,
					onDismiss: dismiss,
				});
			});
			act(() => {
				toast.dismiss("closed");
			});
			expect(dismiss).toHaveBeenCalledWith({ id: "closed" });
			expect(autoClose).not.toHaveBeenCalled();
			await act(async () => {
				await vi.advanceTimersByTimeAsync(1500);
			});
			expect(autoClose).toHaveBeenCalledWith({ id: "timed" });
			expect(dismiss).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("agent bridge", () => {
	test("an agent finds the controls by name and changes them through their parts", async () => {
		const onDelete = vi.fn();
		render(
			<form>
				<Input aria-label="Amount in kg" defaultValue="" />
				<Select
					items={[
						{ value: "kg", label: "Kilograms" },
						{ value: "lb", label: "Pounds" },
					]}
					defaultValue="kg"
				>
					<SelectTrigger aria-label="Unit">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="kg">Kilograms</SelectItem>
						<SelectItem value="lb">Pounds</SelectItem>
					</SelectContent>
				</Select>
				<Button
					variant="destructive"
					data-agent-confirm="Deletes the note of 5 Dec"
					onClick={onDelete}
				>
					Delete the note
				</Button>
			</form>,
		);
		await act(settle);
		const components = live();
		for (const entry of components)
			expect(
				entry.label,
				`${entry.component} ${entry.ref} has no name`,
			).toBeTruthy();
		const labels = components.map((e) => e.label);
		for (const label of ["Amount in kg", "Unit", "Delete the note"])
			expect(labels, `${label} is missing from the snapshot`).toContain(label);

		const result = await agent.act({
			steps: [
				{ ref: "Amount in kg", action: "setValue", args: ["87.4"] },
				{ ref: "Unit", action: "setValue", args: ["Pounds"] },
			],
		});
		expect(result.ok, result.error?.message).toBe(true);
		expect(
			screen.getByRole<HTMLInputElement>("textbox", {
				name: "Amount in kg",
			}).value,
		).toBe("87.4");
		expect(
			screen.getByRole("combobox", { name: "Unit" }).textContent,
		).toContain("Pounds");

		const remove = {
			steps: [{ ref: "Delete the note", action: "press" }],
		};
		approve = false;
		expect((await agent.act(remove)).ok).toBe(false);
		expect(onDelete).not.toHaveBeenCalled();
		approve = true;
		expect((await agent.act(remove)).ok).toBe(true);
		expect(onDelete).toHaveBeenCalledTimes(1);
	});
});
