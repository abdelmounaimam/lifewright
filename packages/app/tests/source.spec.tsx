// Whose advice it is, one tap away: the line, what it opens, and nothing when the statement is gone.

import type { Cited } from "@lifewright/core/knowledge/search";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vite-plus/test";

import { Source } from "../src/client/source";

const said = (more: Partial<Cited> = {}): Cited => ({
	id: "new#1",
	title: "Balcony",
	voice: "Ana Verde",
	guest: false,
	date: "2024-05",
	kind: "advice",
	says: "Pots are watered when the soil is dry.",
	place: "1:30",
	quote: "water only if it is dry",
	link: "https://example.com/watch?t=90s",
	language: "en",
	latest: null,
	...more,
});

test("the line says who and when, and opens the words and the link with the keyboard", async () => {
	render(<Source source={said()} />);
	const line = screen.getByRole("button", {
		name: "Source: Ana Verde, May 2024",
	});
	expect(line.getAttribute("aria-expanded")).toBe("false");
	expect(screen.queryByText(/only if it is dry/)).toBeNull();
	await userEvent.tab();
	await userEvent.keyboard("{Enter}");
	expect(line.getAttribute("aria-expanded")).toBe("true");
	expect(screen.getByText("“water only if it is dry”")).toBeTruthy();
	const link = screen.getByRole("link", { name: "Balcony, 1:30" });
	expect(link.getAttribute("href")).toBe("https://example.com/watch?t=90s");
});

test("a guest and a position that changed are said before it is opened, in the words of the app", async () => {
	render(
		<Source
			source={said({
				voice: "Tom",
				guest: true,
				date: "unknown",
				link: "",
				replacedBy: "new#2",
				latest: { ...said(), says: "Never on fixed days." },
			})}
			words={{ guest: "invité", noDate: "sans date" }}
		/>,
	);
	const line = screen.getByText("Tom, invité, sans date, changed since", {
		exact: false,
	});
	await userEvent.click(line);
	expect(screen.getByText("Said later, May 2024")).toBeTruthy();
	expect(screen.getByText("Never on fixed days.")).toBeTruthy();
	expect(screen.getAllByRole("link")).toHaveLength(1);
});

test("nothing when the statement is gone", () => {
	const { container } = render(<Source source={null} />);
	expect(container.innerHTML).toBe("");
});
