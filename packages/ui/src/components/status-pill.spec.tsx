import { render, screen } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import { StatusDot, StatusPill } from "./status-pill";

test("a state is a word and an icon, never a colour alone", () => {
	render(<StatusPill status="watch">Waits for you</StatusPill>);
	const pill = screen
		.getByText("Waits for you")
		.closest("[data-slot=status-pill]");
	expect(pill?.getAttribute("data-status")).toBe("watch");
	expect(pill?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
});

test("a word that says it all goes without an icon", () => {
	const { container } = render(
		<StatusPill status="neutral" icon={null}>
			Refused
		</StatusPill>,
	);
	expect(container.querySelector("svg")).toBeNull();
});

test("a dot is for the eye: the word beside it says the state", () => {
	const { container } = render(<StatusDot status="alert" />);
	expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
});
