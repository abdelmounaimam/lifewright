import { storageKey } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Skeleton } from "@lifewright/ui/skeleton";
import { cn } from "@lifewright/ui/utils";
import {
	AnimatePresence,
	animate,
	type MotionValue,
	motion,
	type PanInfo,
	useMotionValue,
	useReducedMotion,
	useTransform,
} from "motion/react";
import { type Ref, useCallback, useEffect, useRef, useState } from "react";

import { CloseIcon, HeartIcon } from "#/components/icons";
import { PublicShell } from "#/components/public-shell";
import { useConfetti } from "#/components/share/confetti";
import { Podium, STEP_LABEL } from "#/components/share/podium";
import { Loading, SkeletonLine } from "#/components/skeletons";
import {
	defaultVoteTitle,
	type OutfitScore,
	PODIUM_MIN_LIKED,
	PODIUM_STEPS,
	type PodiumStep,
	type PublicOutfit,
	type PublicVote,
	rankScores,
} from "#/lib/contract";
import { blurOf } from "#/lib/images";
import { votePictureUrl } from "#/lib/pictures";
import { useKept } from "#/lib/stored";

/*
 * The page of a link to vote, /s/<token>, for anyone with the link:
 *   1. the outfits as a stack of full-screen cards: swipe right to like (a green heart stamped on the card as it flies
 *      off), left not to (a red cross); the card tilts with the finger and leaves with its speed; ♥ and ✕ buttons and
 *      the arrow keys too; a tap flips the card to its pieces (brand, name, colour, price, the page they come from);
 *   2. the podium: the liked outfits as thumbnails, dragged (or tapped) onto gold, silver and bronze, confetti on gold;
 *      passed with fewer than two liked;
 *   3. thanks, with everyone's answer ("62% liked this one").
 * One vote per visitor (a signed cookie, server side). Transform and opacity only, for 60 fps on a phone.
 */

const LIKE = "#12a150";
const NOPE = "#e5322d";
type Choice = "like" | "nope";

type Answer =
	| { state: "loading" }
	| { state: "ready"; vote: PublicVote }
	| { state: "failed"; message: string; retry: boolean };

/** Reads the link, or sends a part of the vote and reads it again: this page has nothing of the app's own session. */
async function ask(token: string, body?: object): Promise<PublicVote> {
	const url = `/api/s/${encodeURIComponent(token)}`;
	const res = await fetch(
		url,
		body && {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		},
	);
	// 409: this part was given already, from another tab
	if (body && (res.ok || res.status === 409)) return ask(token);
	const answer = (await res.json().catch(() => null)) as
		| (PublicVote & { error?: string })
		| null;
	if (!res.ok || !answer)
		throw Object.assign(
			new Error(answer?.error ?? "This page did not open. Try again."),
			{ status: res.status },
		);
	return answer;
}
const wordsOf = (e: unknown) =>
	e instanceof TypeError
		? "No connection. Try again when you have one."
		: e instanceof Error
			? e.message
			: "Something went wrong.";
/** 404 and 410: there is nothing behind this link, trying again changes nothing. */
const isGone = (e: unknown) =>
	[404, 410].includes((e as { status?: number })?.status ?? 0);

type Send = (body: object) => Promise<string | null>;

export function SharePublic({ token }: { token: string }) {
	const [answer, setAnswer] = useState<Answer>({ state: "loading" });
	const [progress, setProgress] = useState<{
		index: number;
		total: number;
	} | null>(null);

	const load = useCallback(() => {
		setAnswer({ state: "loading" });
		ask(token).then(
			(vote) => setAnswer({ state: "ready", vote }),
			(e) =>
				setAnswer({ state: "failed", message: wordsOf(e), retry: !isGone(e) }),
		);
	}, [token]);
	useEffect(load, [load]);

	/** What went wrong, in words; null: it is in. */
	const send: Send = async (body) => {
		try {
			const vote = await ask(token, body);
			setAnswer({ state: "ready", vote });
			return null;
		} catch (e) {
			if (!isGone(e)) return wordsOf(e);
			setAnswer({ state: "failed", message: wordsOf(e), retry: false });
			return null;
		}
	};

	const vote = answer.state === "ready" ? answer.vote : null;
	const counter = progress && progress.index < progress.total && (
		<span className="caps text-muted-foreground tabular-nums">
			{progress.index + 1} / {progress.total}
		</span>
	);

	return (
		<PublicShell
			title={
				vote ? vote.title || defaultVoteTitle(vote.outfits.length) : "Your vote"
			}
			end={counter}
		>
			{answer.state === "loading" ? (
				<StageSkeleton />
			) : answer.state === "failed" ? (
				<Gone
					message={answer.message}
					retry={answer.retry ? load : undefined}
				/>
			) : (
				<Flow collection={answer.vote} send={send} onProgress={setProgress} />
			)}
		</PublicShell>
	);
}

/** Which screen: decided by the server's answer (the vote given) and, for a skipped podium, by this device. */
function Flow({
	collection,
	send,
	onProgress,
}: {
	collection: PublicVote;
	send: Send;
	onProgress: (p: { index: number; total: number } | null) => void;
}) {
	const skipKey = storageKey(`podium-skipped.${collection.token}`);
	const [skipped, setSkipped] = useKept(() => {
		try {
			return localStorage.getItem(skipKey) === "1";
		} catch {
			return false;
		}
	}, false);
	const vote = collection.vote;
	if (!vote)
		return (
			<SwipeDeck collection={collection} send={send} onProgress={onProgress} />
		);
	const podiumDue =
		vote.liked.length >= PODIUM_MIN_LIKED &&
		vote.podium.length === 0 &&
		!skipped;
	if (podiumDue)
		return (
			<PodiumBuilder
				collection={collection}
				send={send}
				onSkip={() => {
					try {
						localStorage.setItem(skipKey, "1");
					} catch {
						// Private mode: skipped for this visit only.
					}
					setSkipped(true);
				}}
			/>
		);
	return <Thanks collection={collection} />;
}

// ---------- 1. Swipe ----------

function SwipeDeck({
	collection,
	send,
	onProgress,
}: {
	collection: PublicVote;
	send: Send;
	onProgress: (p: { index: number; total: number } | null) => void;
}) {
	const outfits = collection.outfits;
	const [index, setIndex] = useState(0);
	// Read when the last card goes: a ref, so two quick swipes never read an older copy.
	const choices = useRef<Record<string, Choice>>({});
	// The direction the last card left in, read by its exit animation.
	const [exit, setExit] = useState<{ dir: 1 | -1; vy: number }>({
		dir: 1,
		vy: 0,
	});
	// A button or arrow key press, for the card on top when it was pressed (and only that one).
	const [command, setCommand] = useState<{ dir: 1 | -1; id: string } | null>(
		null,
	);
	const [touched, setTouched] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const done = index >= outfits.length;

	// The counter in the top row.
	useEffect(() => {
		onProgress(done ? null : { index, total: outfits.length });
		return () => onProgress(null);
	}, [index, done, outfits.length, onProgress]);

	const press = (dir: 1 | -1) => {
		const id = outfits[index]?.id;
		if (id) setCommand({ dir, id });
	};

	const decide = (id: string, dir: 1 | -1, vy: number) => {
		setTouched(true);
		setExit({ dir, vy });
		const next = {
			...choices.current,
			[id]: dir === 1 ? ("like" as const) : ("nope" as const),
		};
		choices.current = next;
		setIndex(Object.keys(next).length);
		if (Object.keys(next).length >= outfits.length) {
			sendVote();
		}
	};
	const sendVote = () => {
		const chosen = (as: Choice) =>
			outfits.filter((o) => choices.current[o.id] === as).map((o) => o.id);
		setError(null);
		void send({ liked: chosen("like"), disliked: chosen("nope") }).then(
			setError,
		);
	};

	// Arrow keys on a computer: the same as the buttons.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (done || e.target instanceof HTMLInputElement) return;
			if (e.key === "ArrowRight") press(1);
			if (e.key === "ArrowLeft") press(-1);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});

	if (done)
		return error ? (
			<Gone message={error} retry={sendVote} />
		) : (
			<div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
				<span className="caps">Counting your vote…</span>
			</div>
		);

	const visible = outfits.slice(index, index + 3);
	return (
		<div className="flex h-full flex-col">
			<div className="gutter-x flex items-baseline justify-between gap-3 pt-3 pb-2">
				<p className="caps truncate">
					{collection.byName
						? `${collection.byName} wants your take`
						: "Which ones do you like?"}
				</p>
				<p className="caps shrink-0 text-muted-foreground max-sm:hidden">
					Swipe or use the arrows
				</p>
			</div>
			<div className="relative min-h-0 flex-1 [container-type:size]">
				<div className="absolute inset-0 flex items-center justify-center px-4 pb-2">
					<div className="relative aspect-[2/3] w-[min(100cqw-32px,calc((100cqh-8px)*2/3))] [perspective:1400px]">
						<AnimatePresence custom={exit}>
							{visible
								.map((o, i) => (
									<SwipeCard
										key={o.id}
										token={collection.token}
										outfit={o}
										depth={i}
										hint={!touched && i === 0 && index === 0}
										command={command?.id === o.id ? command.dir : null}
										onDecide={(dir, vy) => decide(o.id, dir, vy)}
									/>
								))
								.reverse()}
						</AnimatePresence>
					</div>
				</div>
			</div>
			<div className="flex items-center justify-center gap-6 pt-1 pb-[calc(16px+env(safe-area-inset-bottom))]">
				<RoundButton label="Not for me" onClick={() => press(-1)}>
					<CloseIcon
						className="size-7"
						style={{ color: NOPE }}
						strokeWidth={2}
					/>
				</RoundButton>
				<RoundButton label="I like it" onClick={() => press(1)} dark>
					<HeartIcon
						className="size-7"
						style={{ color: LIKE }}
						strokeWidth={2}
					/>
				</RoundButton>
			</div>
		</div>
	);
}

/** Square, despite the name: the like and dislike buttons under the stack. */
function RoundButton({
	label,
	onClick,
	dark,
	children,
}: {
	label: string;
	onClick: () => void;
	dark?: boolean;
	children: React.ReactNode;
}) {
	return (
		<ButtonBase
			aria-label={label}
			onClick={onClick}
			render={
				<motion.button
					whileTap={{ scale: 0.9 }}
					transition={{ type: "spring", stiffness: 600, damping: 30 }}
				/>
			}
			className={cn(
				"flex size-16 items-center justify-center ring-1 ring-foreground",
				dark ? "bg-primary" : "bg-card",
			)}
		>
			{children}
		</ButtonBase>
	);
}

const exitVariants = {
	gone: ({ dir, vy }: { dir: 1 | -1; vy: number }) => ({
		x: dir * (typeof window === "undefined" ? 600 : window.innerWidth + 320),
		y: Math.max(-240, Math.min(240, vy * 0.18)),
		transition: { duration: 0.42, ease: [0.2, 0.7, 0.3, 1] as const },
	}),
};

function SwipeCard({
	token,
	outfit,
	depth,
	hint,
	command,
	onDecide,
}: {
	token: string;
	outfit: PublicOutfit;
	depth: number;
	hint: boolean;
	/** A ♥ or ✕ press meant for this card. */
	command: 1 | -1 | null;
	onDecide: (dir: 1 | -1, vy: number) => void;
}) {
	const reduced = useReducedMotion();
	const x = useMotionValue(0);
	const y = useMotionValue(0);
	const rotate = useTransform(x, [-260, 0, 260], [-18, 0, 18]);
	const likeOpacity = useTransform(x, [24, 110], [0, 1]);
	const nopeOpacity = useTransform(x, [-110, -24], [1, 0]);
	const [stamp, setStamp] = useState<Choice | null>(null);
	const [flipped, setFlipped] = useState(false);
	const committed = useRef(false);
	// A drag is not a tap: the press that started it does not flip the card.
	const dragged = useRef(false);
	const top = depth === 0;

	const commit = (dir: 1 | -1, vy = 0) => {
		if (committed.current) return;
		committed.current = true;
		setStamp(dir === 1 ? "like" : "nope");
		onDecide(dir, vy);
	};

	// ♥ / ✕ buttons and arrow keys: the card leans the way it goes (the stamp shows), then leaves.
	useEffect(() => {
		if (!command || committed.current) return;
		if (reduced) return commit(command);
		void animate(x, command * 90, { duration: 0.16, ease: "easeOut" }).then(
			() => commit(command),
		);
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- one decision for each command
	}, [command]);

	const onDragEnd = (_: unknown, info: PanInfo) => {
		const far = Math.abs(info.offset.x) > 110;
		const fast =
			Math.abs(info.velocity.x) > 550 &&
			Math.sign(info.velocity.x) === Math.sign(info.offset.x);
		if (far || fast) commit(info.offset.x > 0 ? 1 : -1, info.velocity.y);
		else {
			animate(x, 0, { type: "spring", stiffness: 500, damping: 32 });
			animate(y, 0, { type: "spring", stiffness: 500, damping: 32 });
		}
	};

	return (
		<motion.div
			variants={exitVariants}
			initial={{ scale: 0.9, y: 28, opacity: 0 }}
			animate={{
				scale: 1 - depth * 0.045,
				y: depth * 16,
				opacity: depth > 2 ? 0 : 1,
			}}
			exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : "gone"}
			transition={{ type: "spring", stiffness: 380, damping: 32 }}
			style={{ x, y, rotate, zIndex: 10 - depth, touchAction: "none" }}
			drag={top}
			dragMomentum={false}
			dragElastic={0.9}
			onPointerDown={() => (dragged.current = false)}
			onDragStart={() => (dragged.current = true)}
			onDragEnd={onDragEnd}
			onTap={() => top && !dragged.current && setFlipped((f) => !f)}
			className={cn(
				"absolute inset-0 select-none will-change-transform",
				top ? "cursor-grab active:cursor-grabbing" : "pointer-events-none",
			)}
		>
			<motion.div
				className="relative size-full [transform-style:preserve-3d]"
				animate={{ rotateY: flipped ? 180 : 0 }}
				transition={
					reduced
						? { duration: 0 }
						: { type: "spring", stiffness: 260, damping: 26 }
				}
			>
				<CardFront token={token} outfit={outfit} priority={depth < 2} />
				<CardBack outfit={outfit} shown={flipped} />
			</motion.div>
			{/* The stamps: follow the finger, then land with a thump as the card leaves. */}
			<Stamp kind="like" opacity={likeOpacity} landed={stamp === "like"} />
			<Stamp kind="nope" opacity={nopeOpacity} landed={stamp === "nope"} />
			{hint && !flipped && (
				<motion.span
					initial={{ opacity: 0, y: 6 }}
					animate={{ opacity: 1, y: 0 }}
					transition={{ delay: 0.8 }}
					className="caps pointer-events-none absolute bottom-3 left-3 bg-card px-2 py-1"
				>
					Tap for the pieces
				</motion.span>
			)}
		</motion.div>
	);
}

function Stamp({
	kind,
	opacity,
	landed,
}: {
	kind: Choice;
	opacity: MotionValue<number>;
	landed: boolean;
}) {
	const colour = kind === "like" ? LIKE : NOPE;
	const Icon = kind === "like" ? HeartIcon : CloseIcon;
	return (
		<motion.div
			aria-hidden
			style={{
				opacity: landed ? 1 : opacity,
				color: colour,
				borderColor: colour,
				rotate: kind === "like" ? -12 : 12,
			}}
			animate={landed ? { scale: [1.6, 0.94, 1] } : { scale: 1 }}
			transition={{ duration: 0.28, ease: "easeOut" }}
			className={cn(
				"pointer-events-none absolute top-6 flex items-center gap-1.5 border-[3px] bg-card/85 px-2.5 py-1.5",
				kind === "like" ? "left-5" : "right-5",
			)}
		>
			<Icon className="size-7" strokeWidth={2.25} />
			<span className="text-lg font-bold tracking-[0.12em]">
				{kind === "like" ? "LIKE" : "NOPE"}
			</span>
		</motion.div>
	);
}

/** Photos already drawn once: drawn again at once (a podium move, the thank-you list), no fade from the blur. */
const drawn = new Set<string>();

/** The link the pictures are read through: a visitor opens them by outfit, never by their own address. */
const photo = (token: string, outfit: PublicOutfit) => {
	const at = (w: 320 | 640 | 1280) => votePictureUrl(token, outfit.id, w);
	return {
		src: at(640),
		srcSet: `${at(320)} 320w, ${at(640)} 640w, ${at(1280)} 1280w`,
	};
};

function OutfitImg({
	token,
	outfit,
	sizes,
	priority,
	className,
}: {
	token: string;
	outfit: PublicOutfit;
	sizes: string;
	priority?: boolean;
	className?: string;
}) {
	const [known] = useState(() => drawn.has(outfit.id));
	const [loaded, setLoadedState] = useState(known);
	const setLoaded = (v: boolean) => {
		if (v) drawn.add(outfit.id);
		setLoadedState(v);
	};
	return (
		<span
			className={cn(
				"relative block size-full overflow-hidden bg-tile",
				className,
			)}
		>
			{outfit.picture.blur && !loaded && (
				<img
					src={blurOf(outfit.picture)}
					alt=""
					aria-hidden
					draggable={false}
					className="absolute inset-0 size-full scale-105 object-cover blur-[8px]"
				/>
			)}
			<img
				{...photo(token, outfit)}
				sizes={sizes}
				alt=""
				draggable={false}
				loading={priority ? "eager" : "lazy"}
				decoding="async"
				ref={(el) => {
					if (el?.complete && el.naturalWidth > 0 && !loaded) setLoaded(true);
				}}
				onLoad={() => setLoaded(true)}
				className={cn(
					"absolute inset-0 size-full object-cover",
					!known &&
						"transition-opacity duration-300 motion-reduce:transition-none",
					loaded ? "opacity-100" : "opacity-0",
				)}
			/>
		</span>
	);
}

function CardFront({
	token,
	outfit,
	priority,
}: {
	token: string;
	outfit: PublicOutfit;
	priority: boolean;
}) {
	return (
		<div className="absolute inset-0 ring-1 ring-foreground/10 [backface-visibility:hidden]">
			<OutfitImg
				token={token}
				outfit={outfit}
				sizes="(min-width: 640px) 460px, 92vw"
				priority={priority}
			/>
		</div>
	);
}

/** The back of a card: what the pieces are called. Neither a price nor a shop: they say something of the person. */
function CardBack({ outfit, shown }: { outfit: PublicOutfit; shown: boolean }) {
	return (
		<div
			inert={!shown}
			className="absolute inset-0 flex flex-col bg-card p-4 ring-1 ring-foreground [backface-visibility:hidden] [transform:rotateY(180deg)]"
		>
			<p className="caps mb-2">The pieces</p>
			<ul className="flex min-h-0 flex-1 flex-col divide-y divide-foreground/10 overflow-hidden">
				{outfit.pieces.map((p, i) => (
					// the pieces of an outfit never move
					<li key={i} className="flex items-center gap-3 py-2.5">
						<span
							aria-hidden
							className="size-8 shrink-0 bg-tile ring-1 ring-foreground/20 ring-inset"
							style={p.hex ? { backgroundColor: p.hex } : undefined}
						/>
						<span className="min-w-0 flex-1">
							<span className="caps block truncate text-muted-foreground">
								{[p.label, p.brand].filter(Boolean).join(" · ")}
							</span>
							<span className="block truncate text-sm">{p.name}</span>
							<span className="block truncate text-xs text-muted-foreground">
								{p.colour}
							</span>
						</span>
					</li>
				))}
			</ul>
			<p className="caps mt-2 text-center text-muted-foreground">
				Tap to flip back
			</p>
		</div>
	);
}

// ---------- 2. Podium ----------

function PodiumBuilder({
	collection,
	send,
	onSkip,
}: {
	collection: PublicVote;
	send: Send;
	onSkip: () => void;
}) {
	const liked = collection.outfits.filter((o) =>
		collection.vote?.liked.includes(o.id),
	);
	const steps = PODIUM_STEPS.slice(
		0,
		Math.min(PODIUM_STEPS.length, liked.length),
	) as PodiumStep[];
	const [placed, setPlaced] = useState<Partial<Record<PodiumStep, string>>>({});
	const [over, setOver] = useState<PodiumStep | null>(null);
	const slots = useRef<Partial<Record<PodiumStep, HTMLDivElement | null>>>({});
	const stage = useRef<HTMLDivElement>(null);
	const { canvas, burst } = useConfetti();
	const [error, setError] = useState<string | null>(null);
	const [sending, setSending] = useState(false);
	const onStep = new Set(Object.values(placed));
	const pool = liked.filter((o) => !onStep.has(o.id));
	const complete = steps.every((s) => placed[s]);
	// A drag that ends over the tile clicks it: that click must not also place it.
	const dragged = useRef(false);

	const stepAt = (px: number, py: number): PodiumStep | null => {
		for (const s of steps) {
			const r = slots.current[s]?.getBoundingClientRect();
			// A little extra room around each slot: a thumb is not a mouse pointer.
			if (
				r &&
				px >= r.left - 12 &&
				px <= r.right + 12 &&
				py >= r.top - 16 &&
				py <= r.bottom + 40
			)
				return s;
		}
		return null;
	};

	const place = (id: string, step: PodiumStep) => {
		setPlaced((p) => {
			const next = { ...p };
			for (const s of steps) if (next[s] === id) delete next[s];
			next[step] = id;
			return next;
		});
		if (step === "gold") {
			// Confetti from the gold slot, once the photo has landed.
			const slot = slots.current.gold?.getBoundingClientRect();
			const box = stage.current?.getBoundingClientRect();
			if (slot && box)
				window.setTimeout(
					() =>
						burst(
							slot.left - box.left + slot.width / 2,
							slot.top - box.top + slot.height * 0.3,
						),
					160,
				);
		}
	};
	const tapPlace = (id: string) => {
		const free = steps.find((s) => !placed[s]);
		if (free) place(id, free);
	};
	const unplace = (step: PodiumStep) =>
		setPlaced((p) => {
			const next = { ...p };
			delete next[step];
			return next;
		});

	const submit = () => {
		const order = steps
			.map((s) => placed[s])
			.filter((id): id is string => Boolean(id));
		setSending(true);
		setError(null);
		void send({ podium: order }).then((e) => {
			setError(e);
			setSending(false);
		});
	};

	return (
		<div ref={stage} className="relative min-h-full select-none">
			<canvas
				ref={canvas}
				aria-hidden
				className="pointer-events-none absolute inset-0 z-30 size-full"
			/>
			<div className="gutter-x mx-auto flex max-w-[560px] flex-col gap-5 pt-5 pb-[calc(24px+env(safe-area-inset-bottom))]">
				<div className="flex flex-col gap-1">
					<h1 className="wordmark text-3xl">Your podium</h1>
					<p className="text-sm text-muted-foreground">
						You liked {liked.length}. Drag your favourite
						{steps.length > 2 ? "s" : ""} onto the steps, or tap them in order.
					</p>
				</div>
				<Podium
					steps={steps}
					highlight={over}
					slotRef={(s) =>
						((el: HTMLDivElement | null) =>
							void (slots.current[s] = el)) as Ref<HTMLDivElement>
					}
					places={steps.map((s) => {
						const id = placed[s];
						const o = id ? liked.find((x) => x.id === id) : undefined;
						return {
							step: s,
							content: o ? (
								<ButtonBase
									onClick={() => unplace(s)}
									aria-label={`Take it off ${STEP_LABEL[s].toLowerCase()}`}
									className="absolute inset-0"
									render={
										<motion.button
											layoutId={`podium-${o.id}`}
											transition={{
												type: "spring",
												stiffness: 420,
												damping: 32,
											}}
										/>
									}
								>
									<OutfitImg token={collection.token} outfit={o} sizes="30vw" />
								</ButtonBase>
							) : (
								<span className="caps absolute inset-0 flex items-center justify-center border border-dashed border-foreground/40 text-center text-muted-foreground">
									{STEP_LABEL[s]}
								</span>
							),
						};
					})}
				/>
				<div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
					{pool.map((o) => (
						<motion.div
							key={o.id}
							layoutId={`podium-${o.id}`}
							data-pool
							drag
							dragSnapToOrigin
							dragElastic={1}
							whileDrag={{ scale: 1.12, zIndex: 40, rotate: -3 }}
							transition={{ type: "spring", stiffness: 420, damping: 32 }}
							onDrag={(_, info) =>
								setOver(
									stepAt(
										info.point.x - window.scrollX,
										info.point.y - window.scrollY,
									),
								)
							}
							onDragEnd={(_, info) => {
								const s = stepAt(
									info.point.x - window.scrollX,
									info.point.y - window.scrollY,
								);
								setOver(null);
								if (s) place(o.id, s);
							}}
							onDragStart={() => (dragged.current = true)}
							className="relative aspect-[2/3] cursor-grab touch-none select-none active:cursor-grabbing"
						>
							{/* a real button with a name: a tap (or Enter) places it on the next free step; the click
                  that ends a drag does not. */}
							<ButtonBase
								aria-label={`Liked outfit ${liked.indexOf(o) + 1}: place it on the podium`}
								onPointerDown={() => (dragged.current = false)}
								onClick={() => {
									if (dragged.current) return;
									tapPlace(o.id);
								}}
								className="block size-full outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
							>
								<OutfitImg token={collection.token} outfit={o} sizes="25vw" />
							</ButtonBase>
						</motion.div>
					))}
				</div>
				{error && <p className="text-sm text-destructive">{error}</p>}
				<div className="grid grid-cols-2 gap-2">
					<Button
						variant="outline"
						size="lg"
						onClick={onSkip}
						className="h-12 pointer-coarse:h-12"
					>
						Skip
					</Button>
					<Button
						size="lg"
						disabled={!complete || sending}
						onClick={submit}
						className="h-12 pointer-coarse:h-12"
					>
						{sending ? "Sending…" : "Done"}
					</Button>
				</div>
			</div>
		</div>
	);
}

// ---------- 3. Thanks ----------

function Thanks({ collection }: { collection: PublicVote }) {
	const reduced = useReducedMotion();
	const results = collection.results ?? [];
	const byId = new Map(collection.outfits.map((o) => [o.id, o]));
	const ranked = rankScores(results).filter((r) => byId.has(r.outfitId));
	const mine = collection.vote;
	const top = ranked.slice(0, 3);
	const stepOf = (i: number) => (["gold", "silver", "bronze"] as const)[i];
	return (
		<div className="gutter-x mx-auto flex max-w-[640px] flex-col gap-6 pt-6 pb-[calc(32px+env(safe-area-inset-bottom))]">
			<motion.div
				initial={reduced ? false : { opacity: 0, y: 12 }}
				animate={{ opacity: 1, y: 0 }}
				className="flex flex-col gap-1"
			>
				<p className="caps text-muted-foreground">Your vote is in</p>
				<h1 className="wordmark text-4xl">Thank you</h1>
				<p className="text-sm text-muted-foreground">
					{collection.voters === 1
						? "You are the first to vote."
						: `${collection.voters} people voted so far.`}{" "}
					Here is how the outfits do.
				</p>
			</motion.div>
			{top.length >= 2 && (
				<Podium
					steps={[...PODIUM_STEPS].slice(0, top.length)}
					places={top.map((r, i) => ({
						step: stepOf(i),
						content: (
							<OutfitImg
								token={collection.token}
								outfit={byId.get(r.outfitId)!}
								sizes="30vw"
								className="absolute inset-0"
							/>
						),
						caption: <ScoreLine score={r} />,
					}))}
				/>
			)}
			<ul className="flex flex-col divide-y divide-foreground/10 border-y border-foreground/10">
				{ranked.map((r, i) => {
					const o = byId.get(r.outfitId)!;
					const youLiked = mine?.liked.includes(o.id);
					const yourPlace = mine?.podium.indexOf(o.id) ?? -1;
					return (
						<motion.li
							key={o.id}
							initial={reduced ? false : { opacity: 0, x: -10 }}
							animate={{ opacity: 1, x: 0 }}
							transition={{ delay: 0.15 + i * 0.06 }}
							className="flex items-center gap-4 py-3"
						>
							<span className="relative block aspect-[2/3] w-16 shrink-0">
								<OutfitImg
									token={collection.token}
									outfit={o}
									sizes="64px"
									className="absolute inset-0"
								/>
							</span>
							<div className="flex min-w-0 flex-1 flex-col gap-1.5">
								<p className="text-sm">
									<span className="font-semibold tabular-nums">
										{r.likePct ?? 0}%
									</span>{" "}
									liked this one
								</p>
								<div className="h-1.5 w-full bg-tile">
									<motion.div
										className="h-full origin-left bg-primary"
										initial={reduced ? false : { scaleX: 0 }}
										animate={{ scaleX: (r.likePct ?? 0) / 100 }}
										transition={{
											delay: 0.25 + i * 0.06,
											type: "spring",
											stiffness: 120,
											damping: 22,
										}}
									/>
								</div>
								<p className="caps text-muted-foreground">
									{youLiked ? "You liked it" : "Not for you"}
									{yourPlace >= 0 &&
										` · your ${STEP_LABEL[stepOf(yourPlace)].toLowerCase()}`}
									{r.points > 0 && ` · ${r.points} pts`}
								</p>
							</div>
						</motion.li>
					);
				})}
			</ul>
		</div>
	);
}

function ScoreLine({ score }: { score: OutfitScore }) {
	return (
		<span className="caps tabular-nums">
			{score.likePct ?? 0}% · {score.points} pts
		</span>
	);
}

// ---------- States ----------

function Gone({ message, retry }: { message: string; retry?: () => void }) {
	return (
		<div className="gutter-x mx-auto flex h-full max-w-[520px] flex-col justify-center gap-5 py-10">
			<h1 className="wordmark text-3xl">{message}</h1>
			{retry && (
				<Button size="lg" onClick={retry} className="self-start">
					Try again
				</Button>
			)}
		</div>
	);
}

/** Before the collection arrives: the card frame and the two buttons, where they will be. */
function StageSkeleton() {
	return (
		<Loading label="Loading the outfits" className="flex h-full flex-col">
			<div className="gutter-x pt-3 pb-2">
				<SkeletonLine className="caps" bar="w-40" />
			</div>
			<div className="relative min-h-0 flex-1 [container-type:size]">
				<div className="absolute inset-0 flex items-center justify-center px-4 pb-2">
					<Skeleton className="aspect-[2/3] w-[min(100cqw-32px,calc((100cqh-8px)*2/3))]" />
				</div>
			</div>
			<div className="flex items-center justify-center gap-6 pt-1 pb-[calc(16px+env(safe-area-inset-bottom))]">
				<Skeleton className="size-16" />
				<Skeleton className="size-16" />
			</div>
		</Loading>
	);
}
