import { storageKey } from "@lifewright/app/screen";
import { ButtonBase } from "@lifewright/ui/button";
import { Anchor } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type ReactNode,
} from "react";

import type { Hotspot, OutfitPiece } from "#/lib/contract";
import { useFormat } from "#/lib/format";
import { useKept } from "#/lib/stored";

interface Props {
	hotspots: Hotspot[];
	pieces: OutfitPiece[];
	editable: boolean;
	onChange: (next: Hotspot[]) => void;
	/** Markers and labels on top of the photo (the viewer's choice, see useTagsShown). */
	tags?: boolean;
	/** Makes the photo itself a button (full-screen viewer); markers and labels stay clickable above it. */
	onOpen?: () => void;
	/** The page photo carries data-outfit-photo; the viewer's does not. */
	page?: boolean;
	className?: string;
	/** Controls drawn over the photo (tag toggle, expand). */
	children?: ReactNode;
	/** The picture itself (OutfitPhoto, with its blurred copy first). */
	photo: ReactNode;
}

/**
 * Labels that overlap (two pieces close together) move apart: from the top down, a label that hits one
 * already placed slides just below it. Applied with `translate`, so the centring transform stays.
 */
function spreadLabels(labels: Iterable<HTMLElement>) {
	const els = [...labels];
	for (const el of els) el.style.translate = "";
	const boxes = els
		.map((el) => ({ el, r: el.getBoundingClientRect() }))
		.sort((a, b) => a.r.top - b.r.top);
	const placed: { left: number; right: number; top: number; bottom: number }[] =
		[];
	for (const { el, r } of boxes) {
		let dy = 0;
		for (let pass = 0; pass < 3; pass++) {
			let moved = false;
			for (const p of placed) {
				const top = r.top + dy;
				if (
					r.left < p.right &&
					r.right > p.left &&
					top < p.bottom + 2 &&
					top + r.height > p.top - 2
				) {
					dy = p.bottom + 2 - r.top;
					moved = true;
				}
			}
			if (!moved) break;
		}
		if (dy) el.style.translate = `0 ${Math.round(dy)}px`;
		placed.push({
			left: r.left,
			right: r.right,
			top: r.top + dy,
			bottom: r.bottom + dy,
		});
	}
}

type Price = ReturnType<typeof useFormat>["price"];
/** "£89 · Charcoal", or the colour alone. */
const priced = (p: OutfitPiece, price: Price) =>
	[price(p.price, p.currency, p.owned), p.colour.name]
		.filter(Boolean)
		.join(" · ");

const TAGS_KEY = storageKey("tags");

/** Whether the names of the pieces show on the picture, remembered on this device. */
export function useTagsShown() {
	const [shown, setShown] = useKept(() => {
		try {
			return localStorage.getItem(TAGS_KEY) !== "hidden";
		} catch {
			return true;
		}
	}, true);
	const set = (next: boolean) => {
		setShown(next);
		try {
			localStorage.setItem(TAGS_KEY, next ? "shown" : "hidden");
		} catch {
			// Private mode or blocked storage: the choice lasts until the page is left.
		}
	};
	return [shown, set] as const;
}

/** The generated photo with square markers and labels on top. Markers can be dragged to the right spot. */
export function OutfitCanvas({
	hotspots,
	pieces,
	editable,
	onChange,
	tags = true,
	onOpen,
	page = true,
	className,
	children,
	photo,
}: Props) {
	const { price } = useFormat();
	const box = useRef<HTMLDivElement>(null);
	const [drag, setDrag] = useState<{
		pieceId: string;
		x: number;
		y: number;
	} | null>(null);
	const labels = useRef(new Map<string, HTMLElement>());

	// After every render (markers dragged, tags shown, another view) and whenever the photo changes size.
	useLayoutEffect(() => spreadLabels(labels.current.values()));
	useEffect(() => {
		const el = box.current;
		if (!el) return;
		const observer = new ResizeObserver(() =>
			spreadLabels(labels.current.values()),
		);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	const position = (e: React.PointerEvent) => {
		const r = box.current!.getBoundingClientRect();
		return {
			x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
			y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
		};
	};

	const shown = tags
		? hotspots.map((h) =>
				drag && drag.pieceId === h.pieceId ? { ...h, x: drag.x, y: drag.y } : h,
			)
		: [];

	return (
		<div
			ref={box}
			data-outfit-photo={page ? "" : undefined}
			className={cn(
				"relative aspect-[2/3] w-full overflow-hidden bg-tile select-none",
				className,
			)}
		>
			{photo}
			{onOpen && (
				<ButtonBase
					aria-label="Open the photo full screen"
					onClick={onOpen}
					className="absolute inset-0 cursor-zoom-in outline-none focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-foreground"
				/>
			)}
			{shown.map((h) => {
				const piece = pieces.find((p) => p.pieceId === h.pieceId);
				if (!piece) return null;
				const left = h.x > 0.5;
				const room = left ? h.x : 1 - h.x;
				return (
					<div key={h.pieceId}>
						<div
							ref={(el) => {
								if (el) labels.current.set(h.pieceId, el);
								else labels.current.delete(h.pieceId);
							}}
							className={cn(
								"pointer-events-none absolute flex -translate-y-1/2 items-center",
								left && "flex-row-reverse",
							)}
							style={{
								top: `${h.y * 100}%`,
								...(left
									? { right: `calc(${(1 - h.x) * 100}% + 6px)` }
									: { left: `calc(${h.x * 100}% + 6px)` }),
								maxWidth: `calc(${room * 100}% - 10px)`,
							}}
						>
							<span className="h-px w-3 shrink-0 bg-white shadow-[0_0_1px_rgba(0,0,0,0.6)] sm:w-5" />
							<Label url={piece.url}>
								<span className="caps block truncate leading-tight">
									{piece.brand}
								</span>
								<span className="block truncate text-[10px] leading-tight sm:max-w-56 sm:text-[11px]">
									{piece.name}
								</span>
								<span className="block truncate text-[10px] leading-tight text-muted-foreground tabular-nums sm:max-w-56 sm:text-[11px]">
									{priced(piece, price)}
								</span>
							</Label>
						</div>
						<ButtonBase
							aria-label={`Move the ${piece.name} marker`}
							className={cn(
								// The visible square is 14 px; the transparent ring makes a ~36 px touch target.
								// Only the marker blocks scrolling, so the page still scrolls over the photo.
								// Above every label, so a label never hides another piece's marker.
								"absolute z-10 size-3.5 -translate-x-1/2 -translate-y-1/2 border-2 border-white bg-black bg-clip-padding",
								"before:absolute before:-inset-3 before:content-['']",
								editable && "cursor-grab touch-none active:cursor-grabbing",
							)}
							style={{ left: `${h.x * 100}%`, top: `${h.y * 100}%` }}
							onPointerDown={(e) => {
								if (!editable) return;
								e.currentTarget.setPointerCapture(e.pointerId);
								setDrag({ pieceId: h.pieceId, ...position(e) });
							}}
							onPointerMove={(e) =>
								drag?.pieceId === h.pieceId &&
								setDrag({ pieceId: h.pieceId, ...position(e) })
							}
							onPointerUp={(e) => {
								if (drag?.pieceId !== h.pieceId) return;
								const p = position(e);
								setDrag(null);
								onChange(
									hotspots.map((x) =>
										x.pieceId === h.pieceId ? { ...x, ...p, manual: true } : x,
									),
								);
							}}
						/>
					</div>
				);
			})}
			{children}
		</div>
	);
}

/** The name of a piece on the picture; a tap opens its page when it has one. */
function Label({ url, children }: { url: string | null; children: ReactNode }) {
	const look =
		"pointer-events-auto min-w-0 bg-card px-1.5 py-1 text-card-foreground sm:px-2";
	return url ? (
		<Anchor href={url} target="_blank" rel="noreferrer" className={look}>
			{children}
		</Anchor>
	) : (
		<span className={look}>{children}</span>
	);
}

/** The picture with its markers and names drawn into one image, to send outside the app. */
export async function exportOutfitPng(
	imageUrl: string,
	hotspots: Hotspot[],
	pieces: OutfitPiece[],
	price: Price,
	fileName: string,
) {
	const img = new Image();
	img.src = imageUrl;
	await img.decode();
	const canvas = document.createElement("canvas");
	canvas.width = img.naturalWidth;
	canvas.height = img.naturalHeight;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("This browser cannot draw the image.");
	const face = getComputedStyle(document.body).fontFamily;
	const short = (t: string) => (t.length > 34 ? `${t.slice(0, 33)}…` : t);
	ctx.drawImage(img, 0, 0);
	const s = canvas.width / 600;
	for (const h of hotspots) {
		const piece = pieces.find((p) => p.pieceId === h.pieceId);
		if (!piece) continue;
		const x = h.x * canvas.width;
		const y = h.y * canvas.height;
		const left = h.x > 0.5;
		const lines = [
			{
				text: piece.brand.toUpperCase(),
				font: `600 ${11 * s}px ${face}`,
				color: "#000",
			},
			{
				text: short(piece.name),
				font: `${11 * s}px ${face}`,
				color: "#000",
			},
			{
				text: short(priced(piece, price)),
				font: `${11 * s}px ${face}`,
				color: "#666",
			},
		].filter((l) => l.text);
		const width =
			Math.max(
				...lines.map(
					(l) => ((ctx.font = l.font), ctx.measureText(l.text).width),
				),
			) +
			16 * s;
		const height = lines.length * 14 * s + 10 * s;
		const lineLen = 20 * s;
		const bx = left ? x - 6 * s - lineLen - width : x + 6 * s + lineLen;
		const by = y - height / 2;
		ctx.strokeStyle = "#fff";
		ctx.lineWidth = 1.5 * s;
		ctx.beginPath();
		ctx.moveTo(left ? x - 6 * s : x + 6 * s, y);
		ctx.lineTo(left ? x - 6 * s - lineLen : x + 6 * s + lineLen, y);
		ctx.stroke();
		ctx.fillStyle = "#fff";
		ctx.fillRect(bx, by, width, height);
		lines.forEach((l, i) => {
			ctx.font = l.font;
			ctx.fillStyle = l.color;
			ctx.textBaseline = "top";
			ctx.fillText(l.text, bx + 8 * s, by + 5 * s + i * 14 * s);
		});
		ctx.fillStyle = "#fff";
		ctx.fillRect(x - 7 * s, y - 7 * s, 14 * s, 14 * s);
		ctx.fillStyle = "#000";
		ctx.fillRect(x - 5 * s, y - 5 * s, 10 * s, 10 * s);
	}
	const blob = await new Promise<Blob>((resolve, reject) =>
		canvas.toBlob(
			(b) => (b ? resolve(b) : reject(new Error("The image is empty."))),
			"image/png",
		),
	);
	const a = document.createElement("a");
	a.href = URL.createObjectURL(blob);
	a.download = fileName;
	a.click();
	URL.revokeObjectURL(a.href);
}
