import { APP } from "@lifewright/app/screen";
import { cn } from "@lifewright/ui/utils";
import { CheckIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { Collection } from "#/lib/contract";
import { portalRoot } from "#/lib/shell";

export interface CollectionPackingItem {
	id: string;
	el: HTMLElement | null;
	src: string | null;
}

/** The photos of the outfits gather onto the cover of a bound album while the collection is written. */
export function CollectionPacking({
	items,
	name,
	saved,
	onClose,
}: {
	items: CollectionPackingItem[];
	name: string;
	/** undefined: it was refused, and a toast said why */
	saved: Promise<Collection | undefined>;
	onClose: (collection: Collection | null) => void;
}) {
	const root = portalRoot();
	const overlay = useRef<HTMLDivElement>(null);
	const album = useRef<HTMLDivElement>(null);
	const slots = useRef<(HTMLDivElement | null)[]>([]);
	const flights = useRef<(HTMLDivElement | null)[]>([]);
	const [complete, setComplete] = useState(false);
	const [title, setTitle] = useState(name);
	const close = useRef(onClose);
	const photos = items.slice(0, 4);
	const cards = items.slice(0, 12);
	useLayoutEffect(() => {
		close.current = onClose;
	}, [onClose]);

	useEffect(() => {
		if (!root || !overlay.current || !album.current) return;
		const controller = new AbortController();
		const { signal } = controller;
		const animations: Animation[] = [];
		const cards = items.slice(0, 12);
		const photoCount = Math.min(items.length, 4);
		const reduced = window.matchMedia(
			"(prefers-reduced-motion: reduce)",
		).matches;
		const behind = [...root.children].filter(
			(element): element is HTMLElement =>
				element instanceof HTMLElement && element !== overlay.current,
		);
		const wasInert = behind.map((element) => element.inert);
		const visibility = new Map<HTMLElement, string>();
		behind.forEach((element) => {
			element.inert = true;
		});
		const restore = () =>
			visibility.forEach((value, element) => {
				element.style.visibility = value;
			});
		const result = saved.then((collection) => {
			if (!collection && !signal.aborted) {
				restore();
				close.current(null);
			}
			return collection;
		});
		const pause = (ms: number) =>
			new Promise<void>((resolve) => {
				if (signal.aborted) return resolve();
				const done = () => {
					window.clearTimeout(timer);
					signal.removeEventListener("abort", done);
					resolve();
				};
				const timer = window.setTimeout(done, ms);
				signal.addEventListener("abort", done, { once: true });
			});
		const animate = async (
			element: HTMLElement,
			frames: Keyframe[],
			options: KeyframeAnimationOptions,
		) => {
			if (signal.aborted) return;
			const animation = element.animate(frames, { fill: "both", ...options });
			animations.push(animation);
			await animation.finished.catch(() => {});
			return animation;
		};
		const run = async () => {
			const book = album.current;
			const area = overlay.current?.getBoundingClientRect();
			if (!book || !area) return;
			// Measure the final photo positions before the album's introductory tilt transforms its contents.
			const targets = slots.current.map((slot) =>
				slot?.getBoundingClientRect(),
			);
			const sources = cards.map(({ el }) => el?.getBoundingClientRect());
			if (reduced) {
				book.style.opacity = "1";
				slots.current.forEach((slot) => {
					if (slot) slot.style.opacity = "1";
				});
			} else {
				void animate(
					book,
					[
						{
							opacity: 0,
							transform:
								"perspective(1000px) translateY(32px) rotateX(16deg) rotateZ(-7deg) scale(.92)",
						},
						{
							opacity: 1,
							transform:
								"perspective(1000px) translateY(0) rotateX(0deg) rotateZ(0deg) scale(1)",
						},
					],
					{ duration: 420, easing: "cubic-bezier(.16,1,.3,1)" },
				);
				await Promise.all(
					cards.map(async (item, index) => {
						const card = flights.current[index];
						const target = targets[index % photoCount];
						if (!card || !target) return;
						const source = sources[index];
						const visible =
							source &&
							source.bottom > area.top &&
							source.top < area.bottom &&
							source.width > 0;
						const x = visible
							? source.left - target.left
							: area.left + area.width / 2 - target.left;
						const y = visible
							? source.top - target.top
							: area.bottom - target.top;
						const sx = visible ? source.width / target.width : 1.2;
						const sy = visible ? source.height / target.height : 1.2;
						card.style.left = `${target.left - area.left}px`;
						card.style.top = `${target.top - area.top}px`;
						card.style.width = `${target.width}px`;
						card.style.height = `${target.height}px`;
						if (item.el && !visibility.has(item.el)) {
							visibility.set(item.el, item.el.style.visibility);
							item.el.style.visibility = "hidden";
						}
						const movement = await animate(
							card,
							[
								{
									opacity: 1,
									transform: `translate(${x}px, ${y}px) scale(${sx}, ${sy}) rotate(0deg)`,
								},
								{
									offset: 0.46,
									opacity: 1,
									transform: `translate(${x * 0.32}px, ${Math.min(y * 0.3, -55)}px) scale(1.12) rotate(${index % 2 ? 9 : -9}deg)`,
								},
								{
									opacity: 1,
									transform: "translate(0, 0) scale(1) rotate(0deg)",
								},
							],
							{
								duration: 820,
								delay: 130 + Math.min(index * 85, 460),
								easing: "cubic-bezier(.22,.7,.2,1)",
							},
						);
						if (signal.aborted) return;
						const slot = slots.current[index % photoCount];
						if (slot) slot.style.opacity = "1";
						// The first four photos form the cover; the other selected looks are filed behind them.
						movement?.cancel();
						card.style.opacity = "0";
					}),
				);
			}
			if (signal.aborted) return;
			const collection = await result;
			if (signal.aborted || !collection) return;
			setTitle(collection.name);
			setComplete(true);
			if (!reduced) {
				await animate(
					book,
					[
						{ transform: "perspective(1000px) rotateY(0deg) scale(1)" },
						{
							offset: 0.45,
							transform: "perspective(1000px) rotateY(-9deg) scale(1.035)",
						},
						{
							transform:
								"perspective(1000px) rotateY(-4deg) rotateZ(-2deg) scale(1)",
						},
					],
					{ duration: 440, easing: "cubic-bezier(.16,1,.3,1)" },
				);
			}
			await pause(reduced ? 450 : 650);
			if (signal.aborted) return;
			restore();
			if (!reduced && overlay.current)
				await animate(overlay.current, [{ opacity: 1 }, { opacity: 0 }], {
					duration: 200,
				});
			if (!signal.aborted) close.current(collection);
		};
		void run();
		return () => {
			controller.abort();
			animations.forEach((animation) => animation.cancel());
			restore();
			behind.forEach((element, index) => {
				element.inert = wasInert[index] ?? false;
			});
		};
	}, [root, items, saved]);

	if (!root) return null;
	return createPortal(
		<div
			ref={overlay}
			data-collection-album
			className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-5 overflow-hidden bg-background/97 px-8 py-6 sm:gap-8 sm:py-8 [@media(max-height:500px)]:gap-3 [@media(max-height:500px)]:py-3"
			role="status"
			aria-live="polite"
			aria-busy={!complete}
		>
			<p className="caps text-muted-foreground">Your private collection</p>
			<div
				ref={album}
				aria-hidden="true"
				className="relative flex min-h-0 w-[min(62vw,260px,32dvh)] shrink-0 flex-col border border-foreground bg-neutral-950 text-white opacity-0 shadow-[8px_12px_0_-3px_#dedbd5,9px_13px_0_-3px_#aaa69e,18px_28px_40px_-16px_#0005]"
				style={{
					height: "min(82.666vw, 346.667px, 42.666dvh)",
					padding: "clamp(8px, 2.4dvh, 20px)",
					paddingLeft: "clamp(16px, 3dvh, 30px)",
				}}
			>
				<div className="absolute inset-y-0 left-0 w-3 border-r border-white/15 bg-white/5 shadow-[inset_-2px_0_4px_#000]" />
				<div className="mb-3 flex shrink-0 items-baseline justify-between gap-2 border-b border-white/25 pb-2 [@media(max-height:500px)]:hidden">
					<span className="wordmark text-lg">{APP.name}</span>
					<span className="text-[8px] tracking-[.2em] uppercase">
						Collected looks
					</span>
				</div>
				<div
					className={cn(
						"grid min-h-0 flex-1 gap-2",
						photos.length > 1 ? "grid-cols-2" : "grid-cols-1",
					)}
				>
					{photos.map((item, index) => (
						<div
							key={item.id}
							className="relative min-h-0 overflow-hidden border border-white/20 bg-white/10"
						>
							<div
								ref={(element) => {
									slots.current[index] = element;
								}}
								className="size-full opacity-0"
							>
								{item.src ? (
									<img
										src={item.src}
										alt=""
										className="size-full object-contain"
									/>
								) : (
									<div className="size-full bg-neutral-300" />
								)}
							</div>
						</div>
					))}
				</div>
				<div className="mt-3 flex flex-col gap-1 border-t border-white/25 pt-3">
					<span className="wordmark line-clamp-2 text-xl leading-tight break-words">
						{title}
					</span>
					<span className="text-[8px] tracking-[.16em] uppercase">
						{items.length} {items.length === 1 ? "outfit" : "outfits"}
						{complete ? " added" : ""}
						{items.length > 4 ? ` · +${items.length - 4} inside` : ""}
					</span>
				</div>
				<div
					className={cn(
						"absolute -right-3 -bottom-3 flex size-10 items-center justify-center border-4 border-background bg-foreground text-background transition-[opacity,transform] duration-300 motion-reduce:transition-none",
						complete ? "scale-100 opacity-100" : "scale-75 opacity-0",
					)}
				>
					<CheckIcon className="size-5" strokeWidth={1.5} />
				</div>
			</div>
			<div className="flex max-w-full flex-col items-center gap-2 text-center">
				<p className="caps">
					{complete
						? "Added to your collection"
						: `Adding ${items.length === 1 ? "your outfit" : `${items.length} outfits`}…`}
				</p>
				<p className="wordmark max-w-full text-3xl leading-tight break-words sm:text-4xl">
					{title}
				</p>
			</div>
			{cards.map((item, index) => (
				<div
					key={item.id}
					ref={(element) => {
						flights.current[index] = element;
					}}
					aria-hidden="true"
					className="pointer-events-none absolute overflow-hidden border-[3px] border-white bg-neutral-200 opacity-0 shadow-lg"
					style={{ transformOrigin: "top left" }}
				>
					{item.src ? (
						<img src={item.src} alt="" className="size-full object-cover" />
					) : null}
				</div>
			))}
		</div>,
		root,
	);
}
