// The conversation scroller: the scrolling box is a named, focusable region holding the messages in
// order, and the way back to the end is a Button of this package, named, hidden while there is
// nowhere to go.

import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vite-plus/test";

import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
} from "./message-scroller";

function Thread({ label }: { label?: string }) {
	return (
		<MessageScrollerProvider autoScroll>
			<MessageScroller>
				<MessageScrollerViewport aria-label="Conversation">
					<MessageScrollerContent>
						<MessageScrollerItem messageId="1">Hello</MessageScrollerItem>
						<MessageScrollerItem messageId="2" scrollAnchor>
							What should I wear?
						</MessageScrollerItem>
					</MessageScrollerContent>
				</MessageScrollerViewport>
				<MessageScrollerButton label={label} />
			</MessageScroller>
		</MessageScrollerProvider>
	);
}

describe("MessageScroller", () => {
	test("the viewport is a named region that holds the messages in order", () => {
		render(<Thread />);
		const viewport = screen.getByRole("region", { name: "Conversation" });
		expect(viewport.tabIndex).toBe(0);
		expect(viewport.textContent).toBe("HelloWhat should I wear?");
	});

	test("the way back to the end is a named Button, inactive with nothing to scroll", () => {
		render(<Thread />);
		const button = screen.getByRole("button", {
			name: "Scroll to the end",
			hidden: true,
		});
		expect(button.getAttribute("data-slot")).toBe("button");
		expect(button.getAttribute("data-active")).toBe("false");
	});

	test("label renames the button", () => {
		render(<Thread label="Latest message" />);
		expect(
			screen.getByRole("button", { name: "Latest message", hidden: true }),
		).toBeTruthy();
	});
});
