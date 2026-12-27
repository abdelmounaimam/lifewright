// What the content of a sheet says to the sheet: its main action, and that something typed is not saved.

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { settle } from "@ui-sdk/core/testing";
import { useState } from "react";
import { expect, test, vi } from "vite-plus/test";

import { ResponsiveSheet, SheetFoot, useUnsaved } from "./responsive-sheet";

function Edit() {
	const [name, setName] = useState("");
	useUnsaved(name !== "");
	return (
		<>
			<input
				aria-label="Name"
				value={name}
				onChange={(e) => setName(e.target.value)}
			/>
			<SheetFoot>
				<button type="button">Save</button>
			</SheetFoot>
		</>
	);
}

function Sheet({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
	const [editing, setEditing] = useState(false);
	return (
		<ResponsiveSheet
			open
			onOpenChange={onOpenChange}
			title={editing ? "Edit" : "Home"}
			onBack={editing ? () => setEditing(false) : undefined}
			bodyKey={editing ? "edit" : "home"}
			footer={
				<button type="button" onClick={() => setEditing(true)}>
					Change
				</button>
			}
		>
			{editing ? <Edit /> : "A home"}
		</ResponsiveSheet>
	);
}

test("a form swapped in brings its button and asks before it is lost", async () => {
	const user = userEvent.setup();
	const onOpenChange = vi.fn();
	render(<Sheet onOpenChange={onOpenChange} />);
	await act(settle);
	await user.click(screen.getByRole("button", { name: "Change" }));
	// its own button, in place of the footer of the sheet
	expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Change" })).toBeNull();

	await user.type(screen.getByLabelText("Name"), "x");
	await user.click(screen.getByRole("button", { name: "Close" }));
	expect(screen.getByRole("alertdialog")).toBeTruthy();
	expect(onOpenChange).not.toHaveBeenCalled();
	await user.click(screen.getByRole("button", { name: "Keep editing" }));
	expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
	expect(screen.getByLabelText("Name")).toHaveProperty("value", "x");

	await user.click(screen.getByRole("button", { name: "Back" }));
	await user.click(screen.getByRole("button", { name: "Discard" }));
	// the form went with what it said: the sheet has its footer again, and closes at once
	expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
	await user.click(screen.getByRole("button", { name: "Close" }));
	expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("a field tapped as the content comes in keeps the focus", async () => {
	const user = userEvent.setup();
	render(<Sheet onOpenChange={() => {}} />);
	await act(settle);
	// a slow phone: the frames after the swap come once the field is tapped
	const frames: FrameRequestCallback[] = [];
	const held = vi
		.spyOn(window, "requestAnimationFrame")
		.mockImplementation((run) => frames.push(run));
	try {
		await user.click(screen.getByRole("button", { name: "Change" }));
		const name = screen.getByLabelText("Name");
		act(() => name.focus());
		act(() => {
			for (let turn = 0; turn < 4; turn++)
				for (const run of frames.splice(0)) run(performance.now());
		});
		expect(document.activeElement).toBe(name);
	} finally {
		held.mockRestore();
	}
});
