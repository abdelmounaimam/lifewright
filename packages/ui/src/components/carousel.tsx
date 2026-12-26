"use client";

import {
	CarouselContent as CarouselContentPrimitive,
	type CarouselController,
	CarouselItem as CarouselItemPrimitive,
	CarouselNext as CarouselNextPrimitive,
	CarouselPrevious as CarouselPreviousPrimitive,
	Carousel as CarouselPrimitive,
	CarouselViewport,
	createCarouselController,
} from "@ui-sdk/react/carousel";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";

// ui-sdk's carousel scrolls natively. This is a small imperative api on top of its controller, with the
// names of Embla's (pages, previous, next, the select event), for an app that drives it from outside.
type CarouselApi = {
	scrollPrev: () => void;
	scrollNext: () => void;
	canScrollPrev: () => boolean;
	canScrollNext: () => boolean;
	selectedScrollSnap: () => number;
	scrollSnapList: () => number[];
	scrollTo: (index: number) => void;
	on: (
		event: "select" | "reInit",
		listener: (api: CarouselApi) => void,
	) => CarouselApi;
	off: (
		event: "select" | "reInit",
		listener: (api: CarouselApi) => void,
	) => CarouselApi;
};

type CarouselOptions = {
	loop?: boolean;
	align?: "start" | "center" | "end";
	dragFree?: boolean;
	skipSnaps?: boolean;
	axis?: "x" | "y";
};

type CarouselProps = {
	opts?: CarouselOptions;
	plugins?: unknown;
	orientation?: "horizontal" | "vertical";
	setApi?: (api: CarouselApi) => void;
	/** The current page, from 1: pass it with `onPageChange` to control the carousel. */
	page?: number;
	/** The page it starts on, from 1, when uncontrolled. */
	defaultPage?: number;
	/** Runs when the page wants to change (a swipe, a key, Previous or Next). */
	onPageChange?: (page: number) => void;
	/** Runs once the slides come to rest on a page. */
	onPageChangeComplete?: (page: number) => void;
	/**
	 * Runs while a finger, a wheel or the mouse slides the pages, each time another page becomes the
	 * nearest to the middle (from 1). `onPageChange` only runs once the pages rest: a title or a marker
	 * that names the page follows this one, so it turns with the gesture and not after it.
	 */
	onPageNear?: (page: number) => void;
};

function emblaApi(controller: CarouselController): CarouselApi {
	const listeners = new Map<(api: CarouselApi) => void, () => void>();
	const api: CarouselApi = {
		scrollPrev: () => void controller.previous(),
		scrollNext: () => void controller.next(),
		canScrollPrev: () => controller.canPrevious(),
		canScrollNext: () => controller.canNext(),
		selectedScrollSnap: () => controller.getPage() - 1,
		scrollSnapList: () =>
			Array.from({ length: controller.getPageCount() ?? 0 }, (_, i) => i),
		scrollTo: (index) => void controller.setPage(index + 1),
		on: (_event, listener) => {
			if (!listeners.has(listener))
				listeners.set(
					listener,
					controller.subscribe(() => listener(api)),
				);
			return api;
		},
		off: (_event, listener) => {
			listeners.get(listener)?.();
			listeners.delete(listener);
			return api;
		},
	};
	return api;
}

type CarouselContextProps = {
	api: CarouselApi;
	scrollPrev: () => void;
	scrollNext: () => void;
	canScrollPrev: boolean;
	canScrollNext: boolean;
	/** the pages are moved by the person, not by a button or the app */
	byHand: React.RefObject<boolean>;
} & CarouselProps;

const CarouselContext = React.createContext<CarouselContextProps | null>(null);

function useCarousel() {
	const context = React.useContext(CarouselContext);
	if (!context) {
		throw new Error("useCarousel must be used within a <Carousel />");
	}
	return context;
}

function Carousel({
	orientation = "horizontal",
	opts,
	setApi,
	plugins: _plugins,
	page,
	defaultPage,
	onPageChange,
	onPageNear,
	className,
	children,
	...props
}: React.ComponentProps<"div"> & CarouselProps) {
	const [controller] = React.useState(() => createCarouselController());
	// `page` is not handed to ui-sdk as a controlled page. A swipe rests on the new page before React
	// has answered `onPageChange` with the new prop; ui-sdk reads that as a refusal and springs back
	// toward the old page, then forward again once the prop arrives: every swipe would end on a wobble.
	// The carousel keeps its own page here, and is put on `page` after React has rendered, which also
	// takes it back when the parent does refuse a change.
	const [startPage] = React.useState(page ?? defaultPage);
	const [asked, ask] = React.useReducer((n: number) => n + 1, 0);
	const byHand = React.useRef(false);
	React.useEffect(() => {
		if (page === undefined || controller.getPage() === page) return;
		byHand.current = false;
		controller.setPage(page);
	}, [controller, page, asked]);
	const [api] = React.useState(() => emblaApi(controller));
	const state = React.useSyncExternalStore(
		controller.subscribe,
		() => `${controller.canPrevious()}:${controller.canNext()}`,
		() => "false:false",
	);
	const [canScrollPrev, canScrollNext] = state
		.split(":")
		.map((v) => v === "true");

	React.useEffect(() => {
		setApi?.(api);
	}, [api, setApi]);

	const axis = orientation || (opts?.axis === "y" ? "vertical" : "horizontal");
	return (
		<CarouselContext.Provider
			value={{
				api,
				opts,
				orientation: axis,
				scrollPrev: api.scrollPrev,
				scrollNext: api.scrollNext,
				canScrollPrev,
				canScrollNext,
				onPageNear,
				byHand,
			}}
		>
			<CarouselPrimitive
				controller={controller}
				defaultPage={startPage}
				onPageChange={(next) => {
					if (next !== page) onPageChange?.(next);
					ask();
				}}
				orientation={axis}
				loop={opts?.loop}
				align={opts?.align}
				dragFree={opts?.dragFree}
				skipSnaps={opts?.skipSnaps}
				className={cn("relative", className)}
				{...(props as Omit<
					React.ComponentProps<typeof CarouselPrimitive>,
					"className"
				>)}
			>
				{children}
			</CarouselPrimitive>
		</CarouselContext.Provider>
	);
}

/**
 * What the slides on screen ask of their frame, read as they move: the page nearest the middle
 * (`onPageNear`) and, in a box given, its height. The box is as tall as the tallest slide on screen:
 * it makes room as a taller one comes in, and closes on the slide left once the pages rest, so no
 * slide is ever cut at its foot. The box is around the scroller, which keeps one size: resizing the
 * scroller itself would disturb the browser's own swipe.
 */
function useSlidesOnScreen(
	viewport: React.RefObject<HTMLDivElement | null>,
	box: React.RefObject<HTMLDivElement | null>,
) {
	const { orientation, onPageNear, byHand } = useCarousel();
	const near = React.useRef<number | null>(null);
	const tellNear = React.useRef(onPageNear);
	const sizes = React.useRef<ResizeObserver | null>(null);
	React.useLayoutEffect(() => {
		tellNear.current = onPageNear;
	});
	React.useLayoutEffect(() => {
		const view = viewport.current;
		if (!view || orientation !== "horizontal") return;
		const read = () => {
			const frame = view.getBoundingClientRect();
			const middle = frame.left + frame.width / 2;
			let tallest = 0;
			let nearest = 0;
			let distance = Number.POSITIVE_INFINITY;
			slidesOf(view).forEach((slide, i) => {
				const r = slide.getBoundingClientRect();
				// a hair of the next slide at rest (a fraction of a pixel) is not a slide on screen
				if (Math.min(r.right, frame.right) - Math.max(r.left, frame.left) > 1)
					tallest = Math.max(tallest, Math.ceil(r.height));
				const away = Math.abs(r.left + r.width / 2 - middle);
				if (away < distance) {
					distance = away;
					nearest = i + 1;
				}
			});
			// nothing is laid out while the carousel is hidden
			if (!frame.width || !nearest) return;
			const el = box.current;
			if (el && tallest) {
				const height = `${tallest}px`;
				if (el.style.height !== height) {
					// room for a taller slide is made at once, while only its edge shows
					const grows = tallest > Number.parseFloat(el.style.height || "0");
					el.style.transitionDuration = grows ? "100ms" : "";
					el.style.height = height;
				}
			}
			if (near.current === nearest) return;
			near.current = nearest;
			if (byHand.current) tellNear.current?.(nearest);
		};
		const hand = () => {
			byHand.current = true;
		};
		read();
		const watch = new ResizeObserver(read);
		sizes.current = watch;
		watch.observe(view);
		const passive = { passive: true };
		view.addEventListener("scroll", read, passive);
		view.addEventListener("touchstart", hand, passive);
		view.addEventListener("wheel", hand, passive);
		view.addEventListener("pointerdown", hand, passive);
		return () => {
			sizes.current = null;
			watch.disconnect();
			view.removeEventListener("scroll", read);
			view.removeEventListener("touchstart", hand);
			view.removeEventListener("wheel", hand);
			view.removeEventListener("pointerdown", hand);
		};
	}, [viewport, box, orientation, byHand]);
	// a slide added since is followed too (observing one twice changes nothing)
	React.useLayoutEffect(() => {
		const view = viewport.current;
		if (view) for (const slide of slidesOf(view)) sizes.current?.observe(slide);
	});
}

const slidesOf = (viewport: HTMLElement) => [
	...viewport.querySelectorAll<HTMLElement>(
		':scope > * > [aria-roledescription="slide"]',
	),
];

function CarouselContent({
	className,
	viewportClassName,
	autoHeight = false,
	...props
}: React.ComponentProps<"div"> & {
	/**
	 * The window the slides are seen through. Slides that are cards bleed to the edge of the screen
	 * (a negative margin here, the same padding on each slide): a card leaves by the edge of the
	 * screen, not cut at the edge of the column.
	 */
	viewportClassName?: string;
	/** As tall as the slides on screen, not as the tallest of all. Horizontal only. */
	autoHeight?: boolean;
}) {
	const { orientation } = useCarousel();
	const viewport = React.useRef<HTMLDivElement>(null);
	const box = React.useRef<HTMLDivElement>(null);
	useSlidesOnScreen(viewport, box);
	const pages = (
		<CarouselViewport
			ref={viewport}
			className={cn(
				// the pages are turned by hand or by buttons: no scrollbar under them
				"overflow-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
				!autoHeight && viewportClassName,
			)}
		>
			<CarouselContentPrimitive
				className={cn(
					"flex",
					orientation === "horizontal" ? "-ml-4" : "-mt-4 flex-col",
					autoHeight && "items-start",
					className,
				)}
				{...(props as Omit<
					React.ComponentProps<typeof CarouselContentPrimitive>,
					"className"
				>)}
			/>
		</CarouselViewport>
	);
	if (!autoHeight) return pages;
	// clipped, not scrollable: a focus inside can never scroll it
	return (
		<div
			ref={box}
			className={cn(
				"overflow-clip transition-[height] duration-200 motion-reduce:transition-none",
				viewportClassName,
			)}
		>
			{pages}
		</div>
	);
}

function CarouselItem({ className, ...props }: React.ComponentProps<"div">) {
	const { orientation } = useCarousel();
	return (
		<CarouselItemPrimitive
			className={cn(
				"min-w-0 shrink-0 grow-0 basis-full",
				orientation === "horizontal" ? "pl-4" : "pt-4",
				className,
			)}
			{...(props as Omit<
				React.ComponentProps<typeof CarouselItemPrimitive>,
				"className"
			>)}
		/>
	);
}

function CarouselPrevious({
	className,
	variant = "outline",
	size = "icon-sm",
	...props
}: React.ComponentProps<typeof Button>) {
	const { orientation } = useCarousel();
	return (
		<CarouselPreviousPrimitive
			render={
				<Button
					data-name="carousel-previous"
					variant={variant}
					size={size}
					className={cn(
						"absolute touch-manipulation",
						orientation === "horizontal"
							? "inset-y-0 -left-12 my-auto"
							: "-top-12 left-1/2 -translate-x-1/2 rotate-90",
						className,
					)}
					{...props}
				/>
			}
		>
			<ChevronLeftIcon />
			<span className="sr-only">Previous slide</span>
		</CarouselPreviousPrimitive>
	);
}

function CarouselNext({
	className,
	variant = "outline",
	size = "icon-sm",
	...props
}: React.ComponentProps<typeof Button>) {
	const { orientation } = useCarousel();
	return (
		<CarouselNextPrimitive
			render={
				<Button
					data-name="carousel-next"
					variant={variant}
					size={size}
					className={cn(
						"absolute touch-manipulation",
						orientation === "horizontal"
							? "inset-y-0 -right-12 my-auto"
							: "-bottom-12 left-1/2 -translate-x-1/2 rotate-90",
						className,
					)}
					{...props}
				/>
			}
		>
			<ChevronRightIcon />
			<span className="sr-only">Next slide</span>
		</CarouselNextPrimitive>
	);
}

/**
 * The pages of a swiped view, from 1: `page` is the one it rests on, `near` the one a title or a marker
 * names (it turns with the gesture), `show` turns to a page, and `carousel` goes on the Carousel.
 */
function useCarouselPages(start: number) {
	const [page, setPage] = React.useState(start);
	const [near, setNear] = React.useState(start);
	const show = React.useCallback((next: number) => {
		setPage(next);
		setNear(next);
	}, []);
	return {
		page,
		near,
		show,
		carousel: { page, onPageChange: show, onPageNear: setNear },
	};
}

export {
	type CarouselApi,
	Carousel,
	CarouselContent,
	CarouselItem,
	CarouselPrevious,
	CarouselNext,
	useCarousel,
	useCarouselPages,
};
