import { APP, errorText, useWrite } from "@lifewright/app/screen";
import { InputBase } from "@lifewright/ui/input";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import {
	type ReactNode,
	type Ref,
	type RefObject,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";

import {
	cardImage,
	hasWebGL,
	loadScene,
	park,
	shareArea,
	stageOf,
} from "#/components/share/envelope-assets";
import type { EnvelopeScene } from "#/components/share/envelope-scene";
import {
	type EnvelopeArea,
	type EnvelopeLayout,
	envelopeLayout,
	envelopeTimes,
	printCountLine,
	REDUCED,
	seg,
} from "#/components/share/envelope-timeline";
import { createVoteLink, removeVoteLink } from "#/friends/friends.functions";
import { defaultVoteTitle, VOTE_LIMITS, type VoteLink } from "#/lib/contract";
import { useFriendsName } from "#/lib/friends-name";
import { type ShareOutcome, shareLink } from "#/lib/share";
import { portalRoot, useDockSlot } from "#/lib/shell";

/*
 * The share envelope. On Share, the chosen photos lift off their cards
 * as thin paper cards, a white envelope rises with its flap open and they slide into the pocket, 60 ms apart. There it
 * waits for "Share link" (the title can be typed under it, "4 outfits" if not). Then the flap folds over them, the
 * seal of the app presses on, the envelope flips to its front where the title, a rule, "4 LOOKS · SWIPE TO VOTE" and the
 * real link print under a moving head, it dips and flies up, and the phone's share sheet opens with the link. The
 * link is created from the "Share link" tap on, while the envelope moves.
 *
 * The scene is three.js (envelope-scene.ts, its own chunk with three, loaded on demand and prefetched when select mode
 * opens), on a transparent canvas laid over the frame; the real header, select bar and dock stay where they are and
 * stay crisp, a veil covers the grid area only. The page's own dock holds the buttons: it calls send() and
 * cancel() through the ref, and passes the Share button's progress line.
 *
 * Cancel, at any point before the share sheet: the cards fly back to their photos (a link already created is
 * removed). Reduced motion: a short fade to the open envelope, then a short fade to the printed one. No WebGL: the
 * same short fades with a plain DOM envelope.
 */

export interface EnvelopeItem {
	id: string;
	/** The card's photo box on screen: where the paper card starts; hidden while it is away. */
	el: HTMLElement | null;
	/** The outfit's picture (same origin, theirs only): the card's texture. */
	src: string | null;
}

/** pack: cards on their way in; hold: waiting for Share link; seal: closing, printing; leave: share sheet; return: cancelled. */
export type EnvelopePhase = "pack" | "hold" | "seal" | "leave" | "return";

export interface EnvelopeHandle {
	send: () => void;
	cancel: () => void;
}

export type EnvelopeResult = {
	link: VoteLink;
	shared: Promise<ShareOutcome>;
} | null;

// ---------- The component ----------

interface Run {
	scene: EnvelopeScene | null;
	/** The sequence clock (envelopeTimes), or the reduced one (REDUCED). */
	t: number;
	/** Reduced motion and the DOM fallback: the short fades. */
	short: boolean;
	raf: number;
	last: number;
	idle: number;
	sending: boolean;
	sendT: number;
	/** The short sequence: when the link came, on its clock. */
	printedAt: number | null;
	created: Promise<VoteLink> | null;
	made: VoteLink | null;
	shared: Promise<ShareOutcome> | null;
	restored: boolean;
	cancelAt: number | null;
	closed: boolean;
	openedAt: number;
}

export function ShareEnvelope({
	items,
	onClose,
	onPhase,
	progress,
	actions,
	ref,
}: {
	items: EnvelopeItem[];
	/** Null on Cancel or a failure; else the new link and the share sheet's outcome, still on its way. */
	onClose: (result: EnvelopeResult) => void;
	onPhase?: (phase: EnvelopePhase) => void;
	/** The Share button's progress line (scaled along x from 0 to 1 while it seals). */
	progress?: RefObject<HTMLElement | null>;
	/**
	 * The page's action bar (Cancel, Share link), drawn inside this dialog exactly over the shell's dock row, so a screen
	 * reader reaches it while the dialog is modal. The page keeps an inert, invisible copy in its dock for the height.
	 */
	actions?: ReactNode;
	ref?: Ref<EnvelopeHandle>;
}) {
	const root = portalRoot();
	const dock = useDockSlot();
	const [dockBox, setDockBox] = useState<{
		top: number;
		left: number;
		width: number;
		height: number;
	} | null>(null);
	const n = items.length;
	const T = useRef(envelopeTimes(n)).current;
	const [phase, setPhaseState] = useState<EnvelopePhase>("pack");
	const [mode, setMode] = useState<"loading" | "gl" | "dom">("loading");
	const [geo, setGeo] = useState<{
		area: EnvelopeArea;
		L: EnvelopeLayout;
		sw: number;
	} | null>(null);
	const [title, setTitle] = useState("");
	const [printed, setPrinted] = useState<{
		title: string;
		link: string;
	} | null>(null);
	const stage = useRef<HTMLDivElement>(null);
	const canvas = useRef<HTMLCanvasElement | null>(null);
	const veil = useRef<HTMLDivElement>(null);
	const caps = useRef<(HTMLSpanElement | null)[]>([]);
	const domEnv = useRef<HTMLDivElement>(null);
	const domPrint = useRef<HTMLDivElement>(null);
	const { run: write } = useWrite();
	const [byName, setByName] = useFriendsName();
	const drop = (link: VoteLink) =>
		void write(() => removeVoteLink({ data: { id: link.id } }));
	const fallback = defaultVoteTitle(n);
	const run = useRef<Run>({
		scene: null,
		t: 0,
		short: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
		raf: 0,
		last: 0,
		idle: 0,
		sending: false,
		sendT: 0,
		printedAt: null,
		created: null,
		made: null,
		shared: null,
		restored: false,
		cancelAt: null,
		closed: false,
		openedAt: performance.now(),
	}).current;
	const phaseRef = useRef<EnvelopePhase>("pack");
	const setPhase = (p: EnvelopePhase) => {
		if (phaseRef.current === p) return;
		phaseRef.current = p;
		setPhaseState(p);
	};
	useEffect(() => onPhase?.(phase), [phase, onPhase]);

	// The measures, before the first paint: the veil and the caption lines are placed with them.
	useLayoutEffect(() => {
		if (!root) return;
		const measure = () => {
			const area = shareArea(root);
			setGeo({
				area,
				L: envelopeLayout(root.clientWidth, area),
				sw: root.clientWidth,
			});
		};
		measure();
		// Where the dock row is, for the action bar drawn over it; it moves with the tab bar.
		const placeActions = () => {
			if (!dock) return setDockBox(null);
			const d = dock.getBoundingClientRect();
			// hidden while the keyboard is up: the bar stays where it was, under it
			if (!d.width) return;
			const r = root.getBoundingClientRect();
			setDockBox({
				top: d.top - r.top,
				left: d.left - r.left,
				width: d.width,
				height: d.height,
			});
		};
		placeActions();
		const watch = new ResizeObserver(placeActions);
		if (dock) watch.observe(dock);
		watch.observe(root);
		const onResize = () => {
			measure();
			run.scene?.resize();
			if (run.scene && !run.raf) {
				run.scene.render();
			}
		};
		window.addEventListener("resize", onResize);
		return () => {
			window.removeEventListener("resize", onResize);
			watch.disconnect();
		};
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- run is one object for the life of the envelope
	}, [root, dock]);

	const setPhoto = (i: number, visible: boolean, fade = false) => {
		const el = items[i]?.el;
		if (!el) return;
		if (fade) {
			el.style.transition = "opacity 280ms ease-out";
			el.style.opacity = visible ? "" : "0";
			el.style.visibility = "";
			return;
		}
		el.style.visibility = visible ? "" : "hidden";
	};
	/** The photos come back on their cards, fading in. */
	const restorePhotos = () => {
		if (run.restored) return;
		run.restored = true;
		items.forEach(({ el }) => {
			if (!el) return;
			el.style.transition = "";
			el.style.opacity = "0";
			el.style.visibility = "";
			// Reading the layout applies the reset before the transition starts.
			el.getBoundingClientRect();
			el.style.transition = "opacity 280ms ease-out";
			el.style.opacity = "";
		});
	};

	const finish = (result: EnvelopeResult) => {
		if (run.closed) return;
		run.closed = true;
		cancelAnimationFrame(run.raf);
		run.raf = 0;
		onClose(result);
	};

	// ---------- Per frame: the scene and the DOM layer (opacity and transform only, no React render) ----------

	const setOpacity = (el: HTMLElement | null | undefined, o: number) => {
		if (el) el.style.opacity = String(o);
	};
	const caption = (i: number, a: number, b: number, t: number) => {
		const el = caps.current[i];
		if (!el) return;
		el.style.opacity = String(
			Math.min(seg(t, a, a + 0.16), 1 - seg(t, b - 0.14, b)),
		);
		el.style.transform = `translateY(${(1 - seg(t, a, a + 0.2)) * 6}px)`;
	};
	const setProgress = (p: number) => {
		const el = progress?.current;
		if (el) el.style.transform = `scaleX(${p})`;
	};

	const frameFull = (now: number, dt: number) => {
		const scene = run.scene!;
		if (run.cancelAt !== null) {
			const r = (now - run.cancelAt) / 1000;
			const done = scene.poseReturn(r);
			scene.render();
			setOpacity(
				veil.current,
				run.t > 0 ? Math.min(seg(run.t, 0, 0.28), 1 - seg(r, 0.2, 0.5)) : 0,
			);
			caps.current.forEach((el) =>
				setOpacity(
					el,
					Math.min(Number(el?.style.opacity || 0), 1 - seg(r, 0, 0.15)),
				),
			);
			setProgress(0);
			if (done && r >= 0.5) return finish(null);
			return true;
		}
		if (!run.sending) {
			run.t = Math.min(T.HOLD, run.t + dt);
			if (run.t >= T.HOLD) setPhase("hold");
		} else {
			const next = run.t + dt;
			// The print waits for the link (a slow float meanwhile).
			if (!run.made && next >= T.PRINT[0]) {
				run.t = T.PRINT[0];
				run.idle += dt;
			} else run.t = next;
		}
		const t = run.t;
		scene.pose(t, run.idle);
		scene.render();
		setOpacity(
			veil.current,
			seg(t, 0, 0.28) * (1 - seg(t, T.FLY[0] + 0.3, T.FLY[1] + 0.25)),
		);
		caption(0, 0.26, T.HOLD - 0.02, t);
		caption(1, T.SEAL[0] + 0.2, T.FLIP[1] - 0.05, t);
		caption(2, T.PRINT[1] - 0.05, T.FLY[0] + 0.22, t);
		if (run.sending) setProgress(seg(t, run.sendT, T.SHEET));
		if (t >= T.FLY[0] + 0.1) restorePhotos();
		if (t >= T.SHEET && run.made && !run.shared) openSheet(run.made);
		if (t >= T.END)
			return finish({
				link: run.made as VoteLink,
				shared: run.shared as Promise<ShareOutcome>,
			});
		// Waiting for Share link: nothing moves, no frames.
		return !(t >= T.HOLD && !run.sending);
	};

	/** Reduced motion and the DOM fallback: short fades on their own clock. */
	const frameShort = (now: number, dt: number) => {
		const scene = run.scene;
		const env = scene ? canvas.current : domEnv.current;
		if (run.cancelAt !== null) {
			const r = (now - run.cancelAt) / 1000;
			setOpacity(
				env,
				Math.min(Number(env?.style.opacity || 0), 1 - seg(r, 0, 0.2)),
			);
			setOpacity(
				veil.current,
				Math.min(
					Number(veil.current?.style.opacity || 0),
					1 - seg(r, 0.05, 0.3),
				),
			);
			caps.current.forEach((el) => setOpacity(el, 0));
			setProgress(0);
			if (r >= 0.1) restorePhotos();
			if (r >= 0.32) return finish(null);
			return true;
		}
		if (!run.sending) {
			run.t = Math.min(REDUCED.IN, run.t + dt);
			const r = run.t;
			setOpacity(veil.current, seg(r, 0, 0.2));
			setOpacity(env, seg(r, 0.1, REDUCED.IN));
			if (scene) {
				scene.pose(T.HOLD);
				scene.render();
			} else items.forEach((_, i) => setPhoto(i, false, true));
			if (r >= REDUCED.IN) {
				setPhase("hold");
				return false;
			}
			return true;
		}
		// Sending: the open envelope fades out, the printed one fades in once the link is here.
		run.t += dt;
		const s = run.t;
		if (run.made && run.printedAt === null && s >= 0.15) {
			run.printedAt = s;
			if (scene) {
				scene.pose(T.PRINT[1] + 0.1);
				scene.render();
			}
		}
		const p = run.printedAt;
		setOpacity(domPrint.current, p === null ? 0 : seg(s, p, p + 0.2));
		if (p === null) setOpacity(env, scene ? 1 - seg(s, 0, 0.15) : 1);
		else {
			const sheet = Math.max(p + 0.45, REDUCED.SHEET);
			setOpacity(
				env,
				Math.min(seg(s, p, p + 0.2), 1 - seg(s, sheet + 0.05, sheet + 0.3)),
			);
			setOpacity(veil.current, 1 - seg(s, sheet + 0.05, sheet + 0.3));
			setOpacity(
				caps.current[2],
				Math.min(seg(s, p, p + 0.2), 1 - seg(s, sheet, sheet + 0.2)),
			);
			setProgress(seg(s, 0, sheet));
			if (s >= sheet && !run.shared) {
				openSheet(run.made!);
				restorePhotos();
			}
			if (s >= sheet + 0.32)
				return finish({
					link: run.made as VoteLink,
					shared: run.shared as Promise<ShareOutcome>,
				});
		}
		if (p === null) setProgress(seg(s, 0, REDUCED.SHEET) * 0.6);
		return true;
	};

	const tick = (now: number) => {
		run.raf = 0;
		if (run.closed) return;
		const dt = Math.min(0.05, (now - run.last) / 1000);
		run.last = now;
		const more =
			run.short || !run.scene ? frameShort(now, dt) : frameFull(now, dt);
		if (more && !run.closed) run.raf = requestAnimationFrame(tick);
	};
	const wake = () => {
		if (run.raf || run.closed) return;
		run.last = performance.now();
		run.raf = requestAnimationFrame(tick);
	};

	const openSheet = (link: VoteLink) => {
		setPhase("leave");
		// The sheet opens now, while the tap on Share link may still count (lib/share: a toast offers a new tap if not).
		run.shared = shareLink(link.path, link.title);
	};

	// ---------- Start: three and the scene (or the DOM envelope), then the clock ----------

	useEffect(() => {
		if (!root || !stage.current) return;
		let disposed = false;
		run.closed = false;
		const host = stage.current;
		// The Share button stays mounted while the envelope is open: its progress line is reset on the way out.
		const bar = progress?.current;
		const start = async () => {
			let scene: EnvelopeScene | null = null;
			if (hasWebGL())
				try {
					const m = await loadScene();
					const taken = m.takeEnvelope(stageOf(root));
					const [warm, imgs] = await Promise.all([
						taken,
						Promise.all(items.map(cardImage)),
					]);
					scene = warm;
					if (disposed) return park(warm);
					scene.begin(stageOf(root), {
						cards: items.map((it, i) => ({ el: it.el, image: imgs[i] })),
						onPhoto: (i, visible) => setPhoto(i, visible),
					});
					const c = scene.canvas;
					c.className = "absolute inset-0 size-full";
					c.setAttribute("aria-hidden", "true");
					c.style.opacity = run.short ? "0" : "1";
					host.appendChild(c);
					canvas.current = c;
				} catch (err) {
					if (!disposed)
						console.warn(
							"share envelope: no WebGL scene, plain fade instead",
							err,
						);
					scene?.dispose();
					scene = null;
				}
			if (disposed) {
				if (scene) park(scene);
				return;
			}
			run.scene = scene;
			setMode(scene ? "gl" : "dom");
			run.t = 0;
			wake();
		};
		void start();
		return () => {
			disposed = true;
			cancelAnimationFrame(run.raf);
			run.raf = 0;
			run.closed = true;
			if (run.scene) park(run.scene);
			run.scene = null;
			canvas.current?.remove();
			canvas.current = null;
			items.forEach(({ el }) => {
				if (!el) return;
				el.style.visibility = "";
				el.style.opacity = "";
				el.style.transition = "";
			});
			if (bar) bar.style.transform = "";
		};
		// Once per envelope.
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- one scene for each place on the page: it reads the rest as it plays
	}, [root]);

	// ---------- Send and Cancel ----------

	const send = () => {
		const p = phaseRef.current;
		if (run.sending || run.closed || (p !== "pack" && p !== "hold")) return;
		// A double tap on Share does not skip the title.
		if (performance.now() - run.openedAt < 350) return;
		run.sending = true;
		run.sendT = run.short ? 0 : run.t;
		if (run.short) run.t = 0;
		setPhase("seal");
		const name = title.trim();
		const created = createVoteLink({
			data: {
				outfitIds: items.map((i) => i.id),
				byName: byName.trim(),
				...(name ? { title: name } : {}),
			},
		});
		run.created = created;
		created.then(
			(link) => {
				// cancelled meanwhile: nobody ever had this link
				if (run.cancelAt !== null || run.closed) return drop(link);
				run.made = link;
				const print = {
					title: link.title ?? fallback,
					link: `${window.location.host}${link.path}`,
				};
				run.scene?.print({ ...print, count: n });
				setPrinted(print);
			},
			(err) => {
				if (run.cancelAt !== null || run.closed) return;
				toast.error("Sharing did not go through", {
					description: errorText(err),
				});
				cancel();
			},
		);
		wake();
	};

	const cancel = () => {
		const p = phaseRef.current;
		if (run.closed || run.cancelAt !== null || p === "leave") return;
		setPhase("return");
		run.cancelAt = performance.now();
		if (run.made) drop(run.made);
		if (!run.scene && mode === "loading") return finish(null);
		if (run.scene && !run.short) run.scene.beginReturn();
		wake();
	};

	useImperativeHandle(ref, () => ({ send, cancel }));

	// Escape closes, like Cancel; Enter in the title sends.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancel();
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});

	if (!root) return null;
	const L = geo?.L;
	const area = geo?.area;
	const holding = phase === "hold";
	const packCaption = n === 1 ? "Packing one outfit" : `Packing ${n} outfits`;

	return createPortal(
		<div
			className="pointer-events-none fixed inset-0 z-[60] overflow-hidden"
			role="dialog"
			aria-modal
			aria-label="Share these outfits"
		>
			{area && (
				<div
					ref={veil}
					className={cn(
						"absolute inset-x-0 bg-background/97",
						(phase === "pack" || holding) && "pointer-events-auto",
					)}
					style={{
						top: area.top,
						height: Math.max(0, area.bottom - area.top),
						opacity: 0,
					}}
					onClick={() => cancel()}
				/>
			)}
			{/* No WebGL: a plain envelope, its back while it waits, its printed front once the link is here. */}
			{mode === "dom" && L && (
				<div
					ref={domEnv}
					aria-hidden
					className="absolute bg-muted shadow-[0_12px_30px_rgba(0,0,0,.12)] ring-1 ring-foreground"
					style={{
						left: (geo.sw - L.EW) / 2,
						top: L.cy - L.EH / 2,
						width: L.EW,
						height: L.EH,
						opacity: 0,
					}}
				>
					<svg
						viewBox="0 0 100 70"
						preserveAspectRatio="none"
						className="absolute inset-0 size-full"
					>
						<path
							d="M0 0 L50 35 L100 0 M0 70 L50 42 L100 70"
							fill="none"
							stroke="#000"
							strokeOpacity=".25"
							strokeWidth="1"
							vectorEffect="non-scaling-stroke"
						/>
					</svg>
					<div
						ref={domPrint}
						className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted px-4 text-center"
						style={{ opacity: 0 }}
					>
						<span className="caps absolute top-3 left-3.5 text-[7px]">
							{APP.name} · Fitting room
						</span>
						<span className="wordmark text-[34px] leading-none">
							{printed?.title ?? fallback}
						</span>
						<span className="h-px w-9 bg-primary" />
						<span className="caps text-[8px]">{printCountLine(n)}</span>
						<span className="absolute bottom-3 left-3.5 text-[7px] font-semibold tracking-[0.15em]">
							{printed?.link}
						</span>
					</div>
				</div>
			)}
			{L && (
				<div
					className="absolute inset-x-0 h-4 text-center"
					style={{ top: L.captionTop }}
				>
					{[packCaption, "Sealed", "Link ready"].map((text, i) => (
						<span
							key={text}
							ref={(el) => {
								caps.current[i] = el;
							}}
							className="caps absolute inset-x-0 text-[10px] tracking-[0.3em] whitespace-nowrap"
							style={{ opacity: 0 }}
						>
							{text}
						</span>
					))}
					{/* The title, while it waits for Share link: what prints on the envelope's front. */}
					<div
						className={cn(
							"absolute inset-x-0 -top-3 mx-auto flex w-[min(300px,calc(100%-64px))] flex-col items-center gap-2 transition-opacity duration-200 motion-reduce:transition-none",
							holding ? "pointer-events-auto opacity-100" : "opacity-0",
						)}
					>
						<InputBase
							value={title}
							onChange={(e) =>
								setTitle(e.target.value.slice(0, VOTE_LIMITS.titleChars))
							}
							onKeyDown={(e) => e.key === "Enter" && send()}
							placeholder={fallback}
							aria-label="Title (optional)"
							disabled={!holding}
							tabIndex={holding ? 0 : -1}
							maxLength={VOTE_LIMITS.titleChars}
							className="wordmark w-full border-b border-foreground bg-transparent pb-1 text-center text-[22px] leading-tight outline-none placeholder:text-foreground/30"
						/>
						<InputBase
							value={byName}
							onChange={(e) =>
								setByName(e.target.value.slice(0, VOTE_LIMITS.nameChars))
							}
							onKeyDown={(e) => e.key === "Enter" && send()}
							placeholder="Your name, or none"
							aria-label="Your name for your friends (optional)"
							disabled={!holding}
							tabIndex={holding ? 0 : -1}
							maxLength={VOTE_LIMITS.nameChars}
							className="caps w-full bg-transparent text-center text-muted-foreground outline-none placeholder:text-muted-foreground"
						/>
					</div>
				</div>
			)}
			{/* The WebGL canvas, over the captions as in the prototype (the cards pass in front of them). */}
			<div ref={stage} className="absolute inset-0" />
			{actions && dockBox && (
				<div className="pointer-events-auto absolute" style={dockBox}>
					{actions}
				</div>
			)}
		</div>,
		root,
	);
}
