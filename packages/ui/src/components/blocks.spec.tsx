// The blocks of a sheet or a card: what each is for a screen reader.

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HouseIcon } from "lucide-react";
import { expect, test, vi } from "vite-plus/test";

import { Alert } from "./alert";
import { Disclosure } from "./disclosure";
import { Figure } from "./figure";
import { PaceMeter } from "./pace-meter";
import { OpenRow, RowsCard, RowTile } from "./rows";
import { Line, Part, Well } from "./well";

test("a part is named by its title, and its lines are a list of terms", () => {
	render(
		<Part title="Costs">
			<Well as="dl">
				<Line label="Rent">850</Line>
				<Line label="In all" strong>
					930
				</Line>
			</Well>
		</Part>,
	);
	const part = screen.getByRole("region", { name: "Costs" });
	expect(
		within(part)
			.getAllByRole("definition")
			.map((d) => d.textContent),
	).toEqual(["850", "930"]);
});

test("a row is one button, and says which one is shown", async () => {
	const user = userEvent.setup();
	const onOpen = vi.fn();
	render(
		<RowsCard title="Homes">
			<OpenRow
				lead={<RowTile icon={HouseIcon} />}
				title="By the lake"
				detail="Two rooms"
				onOpen={onOpen}
				current
			/>
			<OpenRow title="In town" onOpen={onOpen} />
		</RowsCard>,
	);
	expect(screen.getAllByRole("listitem")).toHaveLength(2);
	const row = screen.getByRole("button", { name: /By the lake/ });
	expect(row.getAttribute("aria-current")).toBe("true");
	await user.click(row);
	expect(onOpen).toHaveBeenCalledTimes(1);
});

test("details stay out of the page until they are asked for", async () => {
	const user = userEvent.setup();
	render(<Disclosure label="How it is counted">Each night</Disclosure>);
	expect(screen.queryByText("Each night")).toBeNull();
	await user.click(screen.getByRole("button", { name: "How it is counted" }));
	expect(screen.getByText("Each night")).toBeTruthy();
	expect(
		screen
			.getByRole("button", { name: "Hide how it is counted" })
			.getAttribute("aria-expanded"),
	).toBe("true");
});

test("a pace says its share, and draws a projection only past the fill", () => {
	const { rerender, container } = render(
		<PaceMeter value={1.2} marker={0.5} projected={1.2} label="Books" />,
	);
	const meter = screen.getByRole("meter", { name: "Books" });
	expect(meter.getAttribute("aria-valuenow")).toBe("120");
	expect(container.querySelector("[title^=Projected]")).toBeNull();
	rerender(<PaceMeter value={0.6} projected={1.1} label="Books" />);
	expect(container.querySelector("[title^=Projected]")).toBeTruthy();
	expect(container.querySelector("[title^=Where]")).toBeNull();
});

test("a figure reads as a line, under its label", () => {
	render(<Figure label="Left today" value="1,234" unit="kcal" suffix="left" />);
	expect(screen.getByText("Left today").nextSibling?.textContent).toBe(
		"1,234kcalleft",
	);
});

test("a note is read in its turn, an alert at once", () => {
	render(
		<>
			<Alert variant="caution">Look first</Alert>
			<Alert>It failed</Alert>
		</>,
	);
	expect(screen.getByRole("note").textContent).toBe("Look first");
	expect(screen.getByRole("alert").textContent).toBe("It failed");
});
