// The header of every screen: the title (the page's h1), an optional line under it, and actions on the
// right. Sticky at the top of the scrolling content: once something scrolls under it, a veil hides
// what passes under the title and fades out below it (no surface or line of its own), so the title
// and actions stay reachable. On a phone it also carries the Settings gear (the sidebar has Settings
// on desktop) or, with `back`, a back button. It reads the sections, Settings and the time zone from
// the AppShell around it.
//
// Cross tab drill ins (the convention every screen follows): a link that takes you from one tab to a
// screen of another passes the tab it leaves as history state:
//
//   <Link to="/transactions" search={...} state={{ from: "Month" }}>Its transactions ›</Link>
//   navigate({ to: "/", state: { from: "Progress" } })
//
// The screen it lands on then shows "‹ Month" above its title (on a phone; the desktop has the sidebar
// and the browser's back), which goes back in history to exactly where you were, scroll and filters
// included. An installed PWA has no browser back button, so without it a drill in is a dead end. The
// label shows only while history can go back (a reload or a shared link lands without it), and only
// for the entry it was pushed with: tapping a tab afterwards is a fresh entry, no back. History state,
// not a search param, so a screen stays free to use `from` in its own search.

import {
	useCanGoBack,
	useRouter,
	useRouterState,
} from "@tanstack/react-router";
import { ChevronLeftIcon, CloudOffIcon } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import { isActive, useShell } from "./app-shell";
import { ButtonBase } from "./button";
import { Link } from "./link";

declare module "@tanstack/react-router" {
	interface HistoryState {
		/** the tab a cross tab drill in came from ("Today"): PageHeader shows "‹ Today" (see above) */
		from?: string;
	}
}

/** A header action: a bare glyph on a 44px round hit area, no ring and no fill; a soft background
 *  only on hover (a mouse) and while pressed. The focus ring is drawn inside the circle: the h1 clips
 *  what overflows it (its title truncates), and a screen may put a switcher inside the h1. */
export const headerButton =
	"grid size-11 shrink-0 place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted disabled:pointer-events-none disabled:opacity-40 aria-disabled:opacity-40 [&_svg]:size-5";

/**
 * Header buttons that work as one control (a previous and next day pair): side by side with no gap,
 * so they read as a pair, apart from the gear. Pass it as `actions`. It sits on the trailing side, so
 * a "‹ Today" back row above the title never stacks over another leading chevron.
 */
export function HeaderButtonGroup({
	label,
	children,
}: {
	/** what the pair does, for a screen reader ("Day") */
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div role="group" aria-label={label} className="flex items-center">
			{children}
		</div>
	);
}

/** "14:32" on the day of `now`, "Sat 21 Nov, 20:57" another day, in `timeZone` (the device's when unset). */
export function asOfText(
	t: number,
	timeZone?: string,
	now = Date.now(),
	words = "en-GB",
) {
	const day = (d: number) =>
		new Date(d).toLocaleDateString("en-CA", { timeZone });
	const time = new Date(t).toLocaleTimeString(words, {
		hour: "2-digit",
		minute: "2-digit",
		timeZone,
	});
	if (day(t) === day(now)) return time;
	const date = new Date(t)
		.toLocaleDateString(words, {
			weekday: "short",
			day: "numeric",
			month: "short",
			timeZone,
		})
		.replace(/\bSept\b/, "Sep")
		.replace(",", "");
	return `${date}, ${time}`;
}

/**
 * True once the content has scrolled under a sticky element (a 1px line above it left the box).
 * `told` replaces the measure for a screen that scrolls a box of its own below the header.
 */
function useScrolledUnder(told?: boolean) {
	const sentinel = React.useRef<HTMLDivElement>(null);
	const [under, setUnder] = React.useState(false);
	React.useEffect(() => {
		const el = sentinel.current;
		if (told !== undefined || !el) return;
		const io = new IntersectionObserver(([e]) => setUnder(!e.isIntersecting));
		io.observe(el);
		return () => io.disconnect();
	}, [told]);
	return [sentinel, told ?? under] as const;
}

const noSubscribe = () => () => {};

/** False on the server and for the render that hydrates its HTML, true from then on. */
function useHydrated() {
	return React.useSyncExternalStore(
		noSubscribe,
		() => true,
		() => false,
	);
}

/** A field of the current screen's loader data, when it has one. */
function loaderField(data: unknown, key: string): unknown {
	return typeof data === "object" && data !== null
		? Reflect.get(data, key)
		: undefined;
}

/**
 * Offline (a page opened from the service worker's copy, or the network gone since): says so, and
 * how old the figures are: the screen's `asOf` when its loader gives one (when the device copy it
 * answered from was kept, or when the server rendered it), else when the screen's data was loaded.
 * A loader that answered from a copy on the device says `fromCache: true`: the phone may say it is
 * online (a tunnel, a captive wifi) while nothing gets through, and the note shows then too.
 */
function OfflineNote() {
	const { timeZone, words } = useShell();
	const [offline, setOffline] = React.useState(false);
	// only over figures: an error screen (nothing loaded under it) says "Offline" alone
	const loadedAt = useRouterState({
		select: (s) => {
			const m = s.matches[s.matches.length - 1];
			if (m?.status !== "success") return 0;
			const asOf = loaderField(m.loaderData, "asOf");
			return typeof asOf === "number" && asOf > 0 ? asOf : m.updatedAt;
		},
	});
	const fromCache = useRouterState({
		select: (s) => {
			const m = s.matches[s.matches.length - 1];
			return (
				m?.status === "success" &&
				loaderField(m.loaderData, "fromCache") === true
			);
		},
	});
	React.useEffect(() => {
		const on = () => setOffline(!navigator.onLine);
		on();
		window.addEventListener("online", on);
		window.addEventListener("offline", on);
		return () => {
			window.removeEventListener("online", on);
			window.removeEventListener("offline", on);
		};
	}, []);
	if (!offline && !fromCache) return null;
	return (
		<output className="-mt-1 mb-3 flex items-center gap-1.5 text-caption text-muted-foreground">
			<CloudOffIcon className="size-3.5 shrink-0" aria-hidden="true" />
			Offline
			{loadedAt
				? ` · as of ${asOfText(loadedAt, timeZone, undefined, words)}`
				: ""}
		</output>
	);
}

export function PageHeader({
	title,
	description,
	actions,
	back,
	onBack,
	backLabel = "Back",
	scrolled,
	settings = true,
	offlineNote = true,
}: {
	/** text, or a node (a screen may put a day or month switcher around the name) */
	title: React.ReactNode;
	/** one line under the title (scrolls away; the title row stays) */
	description?: React.ReactNode;
	/** buttons on the right, before the phone's gear (use `headerButton` or <Button size="sm">; a
	 *  pair that works as one control, like the day arrows, in a HeaderButtonGroup) */
	actions?: React.ReactNode;
	/** a pushed screen on a phone: a back button before the title; "always" keeps it from 1024 px too, for a
	 * screen opened from inside a page that no sidebar entry leads back to (an item from a grid) */
	back?: boolean | "always";
	/** where `back` goes (by default back in history, or to the first section without history) */
	onBack?: () => void;
	/** the back button's name for a screen reader ("Back to Today") */
	backLabel?: string;
	/**
	 * For a screen that scrolls a box of its own below the header (a conversation): whether something
	 * is under the header, instead of the page's scroll.
	 */
	scrolled?: boolean;
	/** the phone's Settings gear, or the app's account controls in its place (off on Settings itself, or on a
	 * pushed screen whose title needs the room) */
	settings?: boolean;
	/** false when the screen says "offline" itself (one offline line, never two stacked) */
	offlineNote?: boolean;
}) {
	const shell = useShell();
	const [sentinel, under] = useScrolledUnder(scrolled);
	const router = useRouter();
	const canGoBack = useCanGoBack();
	const from = useRouterState({
		select: (s) =>
			typeof s.location.state.from === "string" ? s.location.state.from : null,
	});
	// the tab this header belongs to: the gear to Settings carries it, so Settings shows "‹ Foods"
	const tab = useRouterState({
		select: (s) =>
			shell.nav.find((item) => isActive(item, s.location.pathname))?.label,
	});
	// a labelled way back to the tab this screen was drilled into from (see the top of the file)
	// (it replaces the bare `back` chevron when both apply: a screen may pass `back` for a drill in too)
	// history state is only in the browser: after a full load of an entry that has it (Back from another
	// document), the row comes right after hydration, so the first render matches the server's HTML
	const hydrated = useHydrated();
	const backTo = hydrated && from && canGoBack ? from : null;
	const home = shell.nav[0]?.to;
	return (
		<>
			{backTo ? (
				// its own row above the title, iOS large title style (the sheet's back row too), and outside
				// the sticky header: every pinned band below (screen tabs, a search band) sits at a fixed
				// 4rem under the header, so the header never grows. It scrolls away with the page (tapping
				// the active tab brings it back). It carries the safe area; the header then starts that much
				// higher (its own top padding overlaps this row, see the sentinel) so the title stays snug
				// under it, and lets taps through that overlap.
				<div className="flex pt-[calc(env(safe-area-inset-top)+0.25rem)] lg:hidden">
					<ButtonBase
						type="button"
						onClick={() => router.history.back()}
						aria-label={`Back to ${backTo}`}
						// the chevron's ink, not its hit area, lines up with the gutter
						className="pressable -ml-2 inline-flex h-11 max-w-full items-center gap-0.5 rounded-full pr-3 pl-0.5 font-medium text-body text-primary outline-none hover:bg-primary/8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset dark:text-primary-strong"
					>
						<ChevronLeftIcon
							className="size-6 shrink-0"
							strokeWidth={2.25}
							aria-hidden="true"
						/>
						<span className="truncate">{backTo}</span>
					</ButtonBase>
				</div>
			) : null}
			{/* the header sticks once this line leaves the box; under a back row it moves up by the safe
			    area (and 8px, the title snug under the row) with the header, so "under" still starts
			    exactly when the header sticks */}
			<div
				ref={sentinel}
				aria-hidden="true"
				className={cn(
					"-mb-px h-px",
					backTo && "-mt-[calc(env(safe-area-inset-top)+0.5rem)] lg:mt-0",
				)}
			/>
			<header
				data-page-header
				data-under={under || undefined}
				// pb-px keeps the height the tabs band is pinned under (4rem and 1px) inside the padding box, so
				// the veil covers that row too: no 1px seam where content shows between header and tabs
				className={cn(
					"veil sticky top-0 z-30 -mx-[var(--gutter)] px-[var(--gutter)] pt-[env(safe-area-inset-top)] pb-px",
					// under a back row its top padding overlaps that row: taps pass through to the button
					backTo && "pointer-events-none [&>*]:pointer-events-auto",
				)}
			>
				{/* under 380px the title steps down to the card title size and the gaps tighten: a long title
				    ("September 2026", 155px at 20px, 186px at 24px) fits beside three 44px header buttons at
				    360px and 390px, never cut (page-header.spec.tsx) */}
				<div className="flex min-h-16 items-center gap-2 py-2 min-[400px]:gap-3 lg:min-h-20 lg:pt-4">
					{back && !backTo ? (
						<ButtonBase
							type="button"
							aria-label={backLabel}
							onClick={() => {
								if (onBack) onBack();
								else if (canGoBack || !home) router.history.back();
								else void router.navigate({ to: home });
							}}
							// the glyph, not its hit area, lines up with the gutter
							className={cn(
								headerButton,
								"-ml-2.5",
								back !== "always" && "lg:hidden",
							)}
						>
							<ChevronLeftIcon aria-hidden="true" />
						</ButtonBase>
					) : null}
					<h1
						tabIndex={-1}
						className="min-w-0 flex-1 truncate font-semibold text-title outline-none min-[380px]:text-page lg:text-page-lg"
					>
						{title}
					</h1>
					{actions ? (
						<div className="flex shrink-0 items-center gap-2">{actions}</div>
					) : null}
					{settings && shell.account ? (
						<div className="-mr-1 flex shrink-0 items-center gap-2 lg:hidden">
							{shell.account}
						</div>
					) : null}
					{settings && shell.settings ? (
						<Link
							to={shell.settings.to}
							state={tab ? { from: tab } : undefined}
							aria-label={shell.settings.label}
							title={shell.settings.label}
							className={cn(headerButton, "-mr-2.5 lg:hidden")}
						>
							<shell.settings.icon aria-hidden="true" />
						</Link>
					) : null}
				</div>
			</header>
			{offlineNote ? <OfflineNote /> : null}
			{description ? (
				<div
					// it scrolls away right under the header, where the veil's soft lower edge would leave it
					// half visible: it fades out as soon as anything scrolls, and back in at the top
					className={cn(
						"-mt-1 mb-5 text-pretty text-meta text-muted-foreground transition-opacity duration-150 lg:mb-8 lg:text-body",
						under && "opacity-0",
					)}
				>
					{description}
				</div>
			) : (
				<div className="mb-4 lg:mb-6" />
			)}
		</>
	);
}
