// The carousel driven from outside: `page` goes in, `onPageChange` comes out, once per change. How it
// moves under a finger is checked in a real browser (`swipes` of tools/interactions/harness.mjs):
// there is no layout here, only slides 100 px wide side by side in a window of 100.

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from "vite-plus/test";

import {
	Carousel,
	CarouselContent,
	CarouselItem,
	CarouselNext,
	useCarouselPages,
} from "./carousel";

const NAMES = ["One", "Two", "Three"];

function Slides() {
	return (
		<>
			<CarouselContent autoHeight>
				{NAMES.map((n) => (
					<CarouselItem key={n} aria-label={n}>
						{n}
					</CarouselItem>
				))}
			</CarouselContent>
			<CarouselNext aria-label="Next" />
		</>
	);
}

const slideIndex = (el: Element) =>
	NAMES.indexOf(el.getAttribute("aria-label") ?? "");
beforeEach(() => {
	const proto = HTMLElement.prototype;
	vi.spyOn(proto, "clientWidth", "get").mockReturnValue(100);
	vi.spyOn(proto, "offsetWidth", "get").mockReturnValue(100);
	vi.spyOn(proto, "scrollWidth", "get").mockReturnValue(300);
	vi.spyOn(proto, "offsetLeft", "get").mockImplementation(function (
		this: HTMLElement,
	) {
		return Math.max(0, slideIndex(this)) * 100;
	});
});
afterEach(() => vi.restoreAllMocks());

const active = () =>
	document.querySelector("[data-active]")?.getAttribute("aria-label");

describe("Carousel with a page given", () => {
	test("a change is asked once, and the page follows the answer", async () => {
		const asked = vi.fn();
		function Screen() {
			const [page, setPage] = React.useState(1);
			return (
				<Carousel
					aria-label="Pages"
					page={page}
					onPageChange={(p) => {
						asked(p);
						setPage(p);
					}}
				>
					<Slides />
				</Carousel>
			);
		}
		render(<Screen />);
		expect(active()).toBe("One");
		await userEvent.click(screen.getByRole("button", { name: "Next" }));
		expect(asked.mock.calls).toEqual([[2]]);
		expect(active()).toBe("Two");
	});

	test("a change the parent refuses is taken back", async () => {
		const asked = vi.fn();
		render(
			<Carousel aria-label="Pages" page={2} onPageChange={asked}>
				<Slides />
			</Carousel>,
		);
		expect(active()).toBe("Two");
		await userEvent.click(screen.getByRole("button", { name: "Next" }));
		expect(asked.mock.calls).toEqual([[3]]);
		expect(active()).toBe("Two");
	});

	test("show turns to a page, and the name follows at once", () => {
		let pages: ReturnType<typeof useCarouselPages> | undefined;
		function Screen() {
			pages = useCarouselPages(1);
			return (
				<Carousel aria-label="Pages" {...pages.carousel}>
					<Slides />
				</Carousel>
			);
		}
		render(<Screen />);
		act(() => pages?.show(3));
		expect(pages?.page).toBe(3);
		expect(pages?.near).toBe(3);
		expect(active()).toBe("Three");
	});
});
