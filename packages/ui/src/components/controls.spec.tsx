// The styled controls (segmented control, switch, alert, responsive sheet): each forms the WAI-ARIA pattern it stands for (ui-sdk's checkPattern), and the
// sheet keeps its guard against losing an edit.

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { checkPattern, settle } from "@ui-sdk/core/testing";
import { useState } from "react";
import { describe, expect, test, vi } from "vite-plus/test";

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogActions,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogHeader,
	AlertDialogTitle,
} from "./alert-dialog";
import { Button } from "./button";
import { ResponsiveSheet } from "./responsive-sheet";
import { Segmented } from "./segmented";
import { SwitchControl } from "./switch";

describe("segmented", () => {
	test("forms the radio group pattern and reports the chosen value", async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();
		function Metric() {
			const [value, setValue] = useState<"kcal" | "protein">("kcal");
			return (
				<Segmented
					label="Metric"
					value={value}
					options={[
						{ value: "kcal", label: "Calories" },
						{ value: "protein", label: "Protein" },
					]}
					onChange={(v) => {
						onChange(v);
						setValue(v);
					}}
				/>
			);
		}
		render(<Metric />);
		await user.click(screen.getByRole("radio", { name: "Protein" }));
		await act(settle);
		expect(onChange).toHaveBeenCalledWith("protein");
		expect(screen.getByRole("radio", { name: "Protein" })).toHaveProperty(
			"ariaChecked",
			"true",
		);
		await checkPattern(
			screen.getByRole("radiogroup", { name: "Metric" }),
			"radio-group",
		);
	});
});

describe("switch control", () => {
	test("forms the switch pattern", async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();
		render(
			<SwitchControl
				aria-label="Count today in averages"
				onCheckedChange={onChange}
			/>,
		);
		const sw = screen.getByRole("switch", { name: "Count today in averages" });
		await user.click(sw);
		await act(settle);
		expect(onChange).toHaveBeenCalled();
		await checkPattern(sw, "switch");
	});
});

describe("alert dialog", () => {
	test("forms the alertdialog pattern and an action closes it", async () => {
		const user = userEvent.setup();
		function Leave() {
			const [open, setOpen] = useState(false);
			return (
				<>
					<Button onClick={() => setOpen(true)}>Leave</Button>
					<AlertDialog open={open} onOpenChange={setOpen}>
						<AlertDialogContent>
							<AlertDialogHeader>
								<AlertDialogTitle>Discard changes?</AlertDialogTitle>
								<AlertDialogDescription>
									Your edit is not saved.
								</AlertDialogDescription>
							</AlertDialogHeader>
							<AlertDialogActions>
								<AlertDialogAction>Keep editing</AlertDialogAction>
								<AlertDialogAction variant="destructive">
									Discard
								</AlertDialogAction>
							</AlertDialogActions>
						</AlertDialogContent>
					</AlertDialog>
				</>
			);
		}
		render(<Leave />);
		await user.click(screen.getByRole("button", { name: "Leave" }));
		await act(settle);
		await user.click(screen.getByRole("button", { name: "Keep editing" }));
		await act(settle);
		expect(screen.queryByRole("alertdialog")).toBeNull();
		await user.click(screen.getByRole("button", { name: "Leave" }));
		await act(settle);
		await checkPattern(
			screen.getByRole("alertdialog", { name: "Discard changes?" }),
			"alertdialog",
		);
	});
});

describe("responsive sheet", () => {
	function Sheet({
		dirty,
		closeLabel,
		returnFocus,
	}: {
		dirty: boolean;
		closeLabel?: string;
		returnFocus?: boolean;
	}) {
		const [open, setOpen] = useState(false);
		return (
			<>
				<Button onClick={() => setOpen(true)}>Edit</Button>
				<ResponsiveSheet
					open={open}
					onOpenChange={setOpen}
					title="Edit entry"
					dirty={dirty}
					closeLabel={closeLabel}
					returnFocus={returnFocus}
				>
					<p>Body</p>
				</ResponsiveSheet>
			</>
		);
	}

	test("forms the dialog pattern", async () => {
		const user = userEvent.setup();
		render(<Sheet dirty={false} />);
		await user.click(screen.getByRole("button", { name: "Edit" }));
		await act(settle);
		await checkPattern(
			screen.getByRole("dialog", { name: "Edit entry" }),
			"dialog",
		);
	});

	test("with an edit, closing asks first, and Discard closes", async () => {
		const user = userEvent.setup();
		render(<Sheet dirty />);
		await user.click(screen.getByRole("button", { name: "Edit" }));
		await act(settle);
		await user.click(screen.getByRole("button", { name: "Close" }));
		await act(settle);
		expect(screen.getByRole("dialog", { name: "Edit entry" })).toBeTruthy();
		const discard = screen.getByRole("button", { name: "Discard" });
		expect(discard.getAttribute("data-agent-confirm")).toBeTruthy();
		await user.click(discard);
		await act(settle);
		expect(screen.queryByRole("dialog", { name: "Edit entry" })).toBeNull();
	});

	test("closeLabel names the close button; returnFocus false leaves the opener alone", async () => {
		const user = userEvent.setup();
		render(
			<Sheet dirty={false} closeLabel="Close the player" returnFocus={false} />,
		);
		const opener = screen.getByRole("button", { name: "Edit" });
		await user.click(opener);
		await act(settle);
		await user.click(screen.getByRole("button", { name: "Close the player" }));
		await act(settle);
		expect(screen.queryByRole("dialog", { name: "Edit entry" })).toBeNull();
		expect(document.activeElement).not.toBe(opener);
	});

	test("by default, focus goes back to what opened the sheet", async () => {
		const user = userEvent.setup();
		render(<Sheet dirty={false} />);
		const opener = screen.getByRole("button", { name: "Edit" });
		await user.click(opener);
		await act(settle);
		await user.click(screen.getByRole("button", { name: "Close" }));
		await act(settle);
		expect(document.activeElement).toBe(opener);
	});
});
