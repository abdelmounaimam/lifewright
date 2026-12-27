// The message box: what sends, what waits, and what a press of Escape stops.

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vite-plus/test";

import { Composer, ComposerProvider, useComposer } from "./composer";

function Suggestion() {
	const { setText } = useComposer();
	return (
		<button type="button" onClick={() => setText("What goes with this?")}>
			Suggest
		</button>
	);
}

function show(props: Partial<React.ComponentProps<typeof Composer>> = {}) {
	const onSend = vi.fn();
	const onStop = vi.fn();
	render(
		<ComposerProvider>
			<Suggestion />
			<Composer
				label="Your question"
				busy={false}
				onSend={onSend}
				onStop={onStop}
				{...props}
			/>
		</ComposerProvider>,
	);
	return {
		onSend,
		onStop,
		box: screen.getByLabelText<HTMLTextAreaElement>("Your question"),
	};
}

describe("composer", () => {
	test("Enter sends the trimmed text once and empties the box", async () => {
		const { onSend, box } = show();
		await userEvent.type(box, "  A coat for winter  {Enter}");
		expect(onSend).toHaveBeenCalledExactlyOnceWith("A coat for winter");
		expect(box.value).toBe("");
	});

	test("Shift and Enter start a new line", async () => {
		const { onSend, box } = show();
		await userEvent.type(box, "One{Shift>}{Enter}{/Shift}two");
		expect(onSend).not.toHaveBeenCalled();
		expect(box.value).toBe("One\ntwo");
	});

	test("a limit reached keeps what is typed", async () => {
		const { onSend, box } = show({ blocked: true });
		await userEvent.type(box, "Later{Enter}");
		expect(onSend).not.toHaveBeenCalled();
		expect(box.value).toBe("Later");
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled,
		).toBe(true);
	});

	test("too long is said and waits", async () => {
		const { onSend, box } = show({ max: 3 });
		await userEvent.type(box, "Four{Enter}");
		expect(onSend).not.toHaveBeenCalled();
		screen.getByText("4 / 3 characters");
	});

	test("while an answer is written the button stops it and Enter sends nothing", async () => {
		const { onSend, onStop, box } = show({ busy: true });
		await userEvent.type(box, "And shoes?{Enter}");
		expect(onSend).not.toHaveBeenCalled();
		await userEvent.click(
			screen.getByRole("button", { name: "Stop generating" }),
		);
		expect(onStop).toHaveBeenCalledOnce();
	});

	test("a card of the conversation can write in it", async () => {
		const { box } = show();
		await userEvent.click(screen.getByRole("button", { name: "Suggest" }));
		expect(box.value).toBe("What goes with this?");
	});
});
