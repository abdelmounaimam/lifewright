// The Board tab of Progress: the leaderboards between the people who joined them (src/gym/board.ts has
// the rules, /api/board answers what this person may see). Discipline: sessions done out of planned,
// one page per week. Strength: DOTS points, Overall then one page per lift. Pages are swiped sideways or
// turned with the arrows. Only the top places and the person's own row are shown: no count of who is
// ranked and no last place, here or in the answer's rows.

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogActions,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@lifewright/ui/alert-dialog";
import { Button } from "@lifewright/ui/button";
import {
	Carousel,
	CarouselContent,
	CarouselItem,
	useCarouselPages,
} from "@lifewright/ui/carousel";
import { FieldDescription, FieldError, FieldLabel } from "@lifewright/ui/field";
import { Input } from "@lifewright/ui/input";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { Skeleton } from "@lifewright/ui/skeleton";
import { cn } from "@lifewright/ui/utils";
import { ChevronLeftIcon, ChevronRightIcon, TrophyIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import {
	type BoardMember,
	type BoardView,
	type DisciplineRow,
	NAME_MAX,
	type Sex,
	type StrengthPage,
	type StrengthRow,
} from "#/gym/board";
import { addDays, weekStart } from "#/gym/logic";
import { useBodySource } from "#/gym/store";

import { short } from "./dates";
import { CARD } from "./group";

// ---- the server ----

type Answer =
	| { ok: true; view: BoardView }
	| { ok: false; status: number; error: string };

/** The answer of our own server: `member` is there, null before joining. */
const isBoardView = (data: unknown): data is BoardView =>
	typeof data === "object" && data !== null && "member" in data;

/** One request to /api/board. Status 0: no answer (offline). */
async function ask(
	method: "GET" | "PUT" | "DELETE",
	body?: BoardMember,
): Promise<Answer> {
	try {
		const res = await fetch("/api/board", {
			method,
			cache: "no-store",
			credentials: "same-origin",
			headers: body ? { "content-type": "application/json" } : undefined,
			body: body ? JSON.stringify(body) : undefined,
		});
		const data: unknown = await res.json();
		if (res.ok && isBoardView(data)) return { ok: true, view: data };
		const error =
			data && typeof data === "object" ? Reflect.get(data, "error") : null;
		return {
			ok: false,
			status: res.status,
			error: typeof error === "string" ? error : OFFLINE,
		};
	} catch {
		return { ok: false, status: 0, error: OFFLINE };
	}
}

const OFFLINE = "The leaderboards need a connection.";
const SIGN_IN = "Sign in again.";

type Load = "loading" | "failed" | "signed-out" | BoardView;

export function Board() {
	const [load, setLoad] = useState<Load>("loading");
	const [formOpen, setFormOpen] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	const alive = useRef(true);
	const read = useCallback(async () => {
		const a = await ask("GET");
		if (!alive.current) return;
		setLoad(a.ok ? a.view : a.status === 401 ? "signed-out" : "failed");
	}, []);
	useEffect(() => {
		alive.current = true;
		void read();
		return () => {
			alive.current = false;
		};
	}, [read]);

	if (load === "loading")
		return (
			<div aria-busy="true">
				<span className="sr-only">Loading the leaderboards</span>
				<Skeleton className="h-96 rounded-3xl" />
			</div>
		);
	if (load === "signed-out") return <Message role="alert">{SIGN_IN}</Message>;
	if (load === "failed")
		return (
			<Message role="alert">
				{OFFLINE}
				<Button
					variant="secondary"
					className="h-11 px-5"
					onClick={() => {
						setLoad("loading");
						void read();
					}}
				>
					Retry
				</Button>
			</Message>
		);
	return (
		<div ref={box} tabIndex={-1} className="flex flex-col gap-4 outline-none">
			{load.member ? (
				<>
					<Boards view={load} />
					<Button
						variant="quiet"
						className="h-11 self-center px-4"
						onClick={() => setFormOpen(true)}
					>
						Board settings
					</Button>
				</>
			) : (
				<JoinCard onJoin={() => setFormOpen(true)} />
			)}
			<MemberSheet
				open={formOpen}
				onOpenChange={setFormOpen}
				member={load.member}
				suggestedName={load.member ? "" : load.suggestedName}
				onSaved={(view) => {
					const same = Boolean(view.member) === Boolean(load.member);
					setLoad(view);
					setFormOpen(false);
					// joining or leaving removes the button that opened the sheet: the focus lands on
					// the boards (or on the card) instead of nowhere. A plain save goes back to it
					if (!same) box.current?.focus({ preventScroll: true });
				}}
			/>
		</div>
	);
}

function Message({
	children,
	role,
}: {
	children: React.ReactNode;
	role?: "alert";
}) {
	return (
		<div
			role={role}
			className={cn(
				CARD,
				"flex min-h-48 flex-col items-center justify-center gap-4 px-6 py-8 text-center text-muted-foreground text-sm",
			)}
		>
			{children}
		</div>
	);
}

// ---- joining, the settings, leaving ----

function JoinCard({ onJoin }: { onJoin: () => void }) {
	return (
		<section
			aria-label="Leaderboards"
			className={cn(CARD, "flex flex-col items-start gap-4 p-5")}
		>
			<span className="flex size-11 items-center justify-center rounded-full bg-primary-soft text-primary-strong">
				<TrophyIcon className="size-5" aria-hidden="true" />
			</span>
			<div className="flex flex-col gap-2 text-sm">
				<h2 className="font-semibold text-base">Leaderboards, for fun</h2>
				<p>
					Discipline ranks sessions done out of sessions planned each week.
					Strength ranks your lifts relative to your body weight.
				</p>
				<p className="text-muted-foreground">
					Others who joined can see your name, sessions done out of planned,
					weekly sets and strength points; never your body weight or the weights
					you lift. You can leave at any time.
				</p>
			</div>
			<Button className="h-11 w-full" onClick={onJoin}>
				Join
			</Button>
		</section>
	);
}

type Curve = Sex | "none";
const CURVES = [
	{ value: "m", label: "Men’s" },
	{ value: "f", label: "Women’s" },
	{ value: "none", label: "Skip" },
] as const satisfies readonly { value: Curve; label: string }[];

/** The form to join, and to change the name or the curve once joined. */
function MemberSheet({
	open,
	onOpenChange,
	member: current,
	suggestedName,
	onSaved,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	member: BoardMember | null;
	suggestedName: string;
	onSaved: (view: BoardView) => void;
}) {
	const id = useId();
	// who they were when the sheet opened: joining or leaving does not rewrite it as it slides away
	const [member, setMember] = useState(current);
	const startName = member?.name ?? suggestedName;
	const startCurve: Curve = member?.sex ?? "none";
	const [name, setName] = useState(startName);
	const [curve, setCurve] = useState<Curve>(startCurve);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [leaving, setLeaving] = useState(false);
	// each opening starts from what is saved now
	const [wasOpen, setWasOpen] = useState(open);
	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) {
			setMember(current);
			setName(current?.name ?? suggestedName);
			setCurve(current?.sex ?? "none");
			setError("");
		}
	}
	const send = async (method: "PUT" | "DELETE", body?: BoardMember) => {
		if (busy) return;
		setBusy(true);
		setError("");
		const a = await ask(method, body);
		setBusy(false);
		if (a.ok) onSaved(a.view);
		else setError(a.error);
	};
	return (
		<>
			<ResponsiveSheet
				open={open}
				onOpenChange={onOpenChange}
				title={member ? "Board settings" : "Join the leaderboards"}
				dirty={open && (name !== startName || curve !== startCurve)}
				footer={
					<Button
						type="submit"
						form={`${id}-form`}
						className="h-11 w-full"
						aria-disabled={busy || undefined}
						aria-busy={busy || undefined}
					>
						{member ? "Save" : "Join"}
					</Button>
				}
			>
				<form
					id={`${id}-form`}
					noValidate
					className="flex flex-col gap-6"
					onSubmit={(e) => {
						e.preventDefault();
						void send("PUT", { name, sex: curve === "none" ? null : curve });
					}}
				>
					<div className="flex flex-col gap-2">
						<FieldLabel htmlFor={`${id}-name`}>Display name</FieldLabel>
						<Input
							id={`${id}-name`}
							value={name}
							maxLength={NAME_MAX}
							autoComplete="off"
							enterKeyHint="done"
							className="h-11"
							aria-describedby={`${id}-error`}
							aria-invalid={error ? true : undefined}
							onChange={(e) => setName(e.target.value)}
						/>
					</div>
					<div className="flex flex-col gap-3">
						<span className="font-medium text-sm">Strength curve</span>
						<Segmented
							label="Strength curve"
							value={curve}
							options={CURVES}
							onChange={setCurve}
						/>
						<FieldDescription>
							DOTS has a curve for men and one for women. Skip to stay on
							Discipline only.
						</FieldDescription>
					</div>
					<FieldError id={`${id}-error`}>{error}</FieldError>
					{member ? (
						<Button
							variant="destructive"
							className="h-11 self-start px-4"
							onClick={() => setLeaving(true)}
						>
							Leave the boards
						</Button>
					) : null}
				</form>
			</ResponsiveSheet>
			<AlertDialog open={leaving} onOpenChange={setLeaving}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Leave the boards?</AlertDialogTitle>
						<AlertDialogDescription>
							Your name and scores disappear for everyone. Your workouts stay,
							and you can join again.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogActions>
						<AlertDialogAction>Cancel</AlertDialogAction>
						<AlertDialogAction
							variant="destructive"
							data-agent-confirm="Removes you from the leaderboards"
							onClick={() => void send("DELETE")}
						>
							Leave
						</AlertDialogAction>
					</AlertDialogActions>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}

// ---- the two boards ----

type Kind = "discipline" | "strength";
const KINDS = [
	{ value: "discipline", label: "Discipline" },
	{ value: "strength", label: "Strength" },
] as const satisfies readonly { value: Kind; label: string }[];

type JoinedView = Extract<BoardView, { member: BoardMember }>;

function Boards({ view }: { view: JoinedView }) {
	const [kind, setKind] = useState<Kind>("discipline");
	return (
		<>
			<Segmented
				label="Leaderboard"
				value={kind}
				options={KINDS}
				onChange={setKind}
			/>
			{kind === "discipline" ? (
				<Discipline view={view} />
			) : (
				<Strength view={view} />
			)}
		</>
	);
}

function weekLabel(week: string, today: string) {
	const now = weekStart(today);
	if (week === now) return "This week";
	if (week === addDays(now, -7)) return "Last week";
	return `Week of ${short(week)}`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Discipline({ view }: { view: JoinedView }) {
	return (
		<Pages
			label="Discipline"
			pageName="week"
			start={view.discipline.length}
			about="Sessions done out of sessions planned"
			pages={view.discipline.map((p) => ({
				id: p.week,
				title: weekLabel(p.week, view.today),
				body: (
					<Rows
						rows={p.rows}
						you={p.you}
						missing={
							p.ranked
								? "Nothing was planned for you that week."
								: p.week === weekStart(view.today)
									? "No session done yet this week."
									: "No session done that week."
						}
						said={(r: DisciplineRow) =>
							`${r.done} of ${plural(r.planned, "session")}, ${plural(r.sets, "set")}`
						}
						score={(r) => `${r.done}/${r.planned}`}
						detail={(r) => plural(r.sets, "set")}
					/>
				),
			}))}
		/>
	);
}

function Strength({ view }: { view: JoinedView }) {
	const { needs, pages } = view.strength;
	const fromFood = useBodySource().from === "food";
	const lifts = pages.length - 1;
	const missing = (p: StrengthPage) => {
		if (!lifts) return "No lift that two people share yet.";
		// what is missing is said once, under the list
		if (needs) return null;
		if (p.kind === "lift") return "No recent session of this lift for you.";
		return lifts < 3
			? "Log every lift of these boards to get an overall score."
			: "Log at least 3 lifts of these boards to get an overall score.";
	};
	return (
		<Pages
			label="Strength"
			pageName="board"
			start={1}
			pages={pages.map((p) => ({
				id: p.id,
				title: p.title,
				about:
					p.kind === "overall"
						? "Average of your points against the best on each lift"
						: "DOTS points on the best estimated 1-rep max of the last 8 weeks",
				body: (
					<Rows
						rows={p.rows}
						you={p.you}
						missing={missing(p)}
						said={(r: StrengthRow) =>
							p.kind === "overall"
								? `${r.points} percent`
								: plural(r.points, "point")
						}
						score={(r) =>
							p.kind === "overall" ? `${r.points}%` : `${r.points} pts`
						}
					/>
				),
			}))}
			note={
				needs === "curve"
					? "Choose your curve in Board settings to appear here."
					: needs === "weight"
						? `Log a weigh-in${fromFood ? " in your food app" : ""} to appear here.`
						: null
			}
		/>
	);
}

type Page = {
	id: string;
	title: string;
	about?: string;
	body: React.ReactNode;
};

/** One card: the page's name between its arrows, the pages swiped sideways under it. */
function Pages({
	label,
	pageName,
	pages,
	start,
	about,
	note,
}: {
	label: string;
	/** what the arrows turn: "Previous week", "Next board" */
	pageName: string;
	pages: Page[];
	/** the page it opens on, from 1 */
	start: number;
	about?: string;
	note?: string | null;
}) {
	const turned = useCarouselPages(start);
	const within = (p: number) => Math.min(Math.max(p, 1), pages.length);
	// the title and the arrows turn with the swipe
	const at = within(turned.near);
	const cur = pages[at - 1];
	if (!cur) return null;
	return (
		<section
			aria-label={label}
			className={cn(CARD, "flex flex-col overflow-hidden pt-2")}
		>
			<div className="flex min-h-14 items-center pr-1 pl-4">
				<div className="flex min-w-0 flex-1 flex-col" aria-live="polite">
					<h2 className="truncate font-semibold">{cur.title}</h2>
					<span className="text-muted-foreground text-xs">
						{cur.about ?? about}
					</span>
				</div>
				<Button
					variant="ghost"
					size="icon"
					className="size-11"
					aria-label={`Previous ${pageName}`}
					disabled={at === 1}
					onClick={() => turned.show(at - 1)}
				>
					<ChevronLeftIcon />
				</Button>
				<Button
					variant="ghost"
					size="icon"
					className="size-11"
					aria-label={`Next ${pageName}`}
					disabled={at === pages.length}
					onClick={() => turned.show(at + 1)}
				>
					<ChevronRightIcon />
				</Button>
			</div>
			{/* as tall as the page on screen, and never under four rows: turning a page hardly moves
			    what is under the card. The pages hold nothing to focus, so no focus follows them */}
			<Carousel
				aria-label={`${label} pages`}
				{...turned.carousel}
				page={within(turned.page)}
			>
				<CarouselContent autoHeight className="ml-0">
					{pages.map((p, i) => (
						<CarouselItem
							key={p.id}
							aria-label={p.title}
							className="min-h-60 pl-0"
						>
							{Math.abs(i + 1 - at) <= 1 ? p.body : null}
						</CarouselItem>
					))}
				</CarouselContent>
			</Carousel>
			{note ? (
				<p className="border-border border-t px-4 py-3 text-muted-foreground text-sm">
					{note}
				</p>
			) : null}
		</section>
	);
}

type BaseRow = { rank: number; name: string; you: boolean };

/** The top places, then the person's own row when it is not among them. */
function Rows<R extends BaseRow>({
	rows,
	you,
	missing,
	said,
	score,
	detail,
}: {
	rows: R[];
	you: R | null;
	/** said when the person is not ranked on this page */
	missing: string | null;
	/** the score as a screen reader says it */
	said: (r: R) => string;
	score: (r: R) => string;
	detail?: (r: R) => string;
}) {
	const row = (r: R) => (
		<Row
			key={`${r.rank} ${r.name}`}
			r={r}
			said={said(r)}
			score={score(r)}
			detail={detail?.(r)}
		/>
	);
	return (
		<div className="flex flex-col gap-2 px-2 pt-1 pb-3">
			{rows.length ? (
				<ol className="flex flex-col gap-1">{rows.map(row)}</ol>
			) : null}
			{you && !rows.some((r) => r.you) ? (
				<ul
					aria-label="Your place"
					className="border-border border-t border-dashed pt-2"
				>
					{row(you)}
				</ul>
			) : null}
			{!you && missing ? (
				<p className="px-2 py-3 text-muted-foreground text-sm">{missing}</p>
			) : null}
		</div>
	);
}

function ordinal(n: number) {
	const tens = n % 100;
	const end =
		tens >= 11 && tens <= 13
			? "th"
			: (["th", "st", "nd", "rd"][n % 10] ?? "th");
	return `${n}${end}`;
}

/** The medals, from the theme's tokens; a lower place is a plain number. */
const MEDAL: Record<number, string> = {
	1: "bg-primary text-primary-foreground",
	2: "bg-primary/20 text-foreground",
	3: "bg-muted text-foreground ring-1 ring-border ring-inset",
};

function Row({
	r,
	said,
	score,
	detail,
}: {
	r: BaseRow;
	said: string;
	score: string;
	detail?: string;
}) {
	return (
		<li
			className={cn(
				"flex min-h-14 items-center rounded-2xl px-2",
				r.you && "bg-primary-soft",
			)}
		>
			<span className="sr-only">
				{`${ordinal(r.rank)}, ${r.you ? `You, ${r.name}` : r.name}, ${said}`}
			</span>
			<span
				aria-hidden="true"
				className="flex min-w-0 flex-1 items-center gap-3"
			>
				<span
					className={cn(
						"flex size-8 shrink-0 items-center justify-center rounded-full font-semibold text-sm tabular-nums",
						MEDAL[r.rank],
					)}
				>
					{r.rank}
				</span>
				<span className="flex min-w-0 flex-1 items-baseline gap-1.5">
					<span className="truncate font-medium">{r.name}</span>
					{r.you ? (
						<span className="shrink-0 font-medium text-primary-strong text-xs">
							You
						</span>
					) : null}
				</span>
				<span className="flex shrink-0 flex-col items-end pr-1 tabular-nums">
					<span className="font-semibold">{score}</span>
					{detail ? (
						<span className="text-muted-foreground text-xs">{detail}</span>
					) : null}
				</span>
			</span>
		</li>
	);
}
