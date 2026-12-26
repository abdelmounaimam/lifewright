// The frame every signed-in screen sits in: a sidebar on a desktop, a floating tab bar on a phone, and
// the page content scrolling in its own box between them. The app gives its sections, its name and logo,
// and its own slots (a button docked in the tab bar, bridges with no interface); nothing here knows
// an app's routes, name or storage.
//
//   desktop, 1024 px and wider          phone and tablet
//   ┌──────────┬─────────────────────┐  ┌─────────────────────┐
//   │ Sidebar  │ PageHeader (sticky) │  │ PageHeader (sticky) │
//   │ nav      │                     │  │                     │
//   │          │ page content, wide: │  │ page content, one   │
//   │          │ grids of 2 to 4     │  │ column              │
//   │ Settings │ columns (page.tsx)  │  │   ╭─────────────╮   │
//   └──────────┴─────────────────────┘  │   │ TabBar      │ ＋│
//                                       └───╰─────────────╯───┘
// The content scrolls inside its own box (a ScrollArea), never the document: iOS does not rubber-band
// the whole app, the sidebar and the tab bar never move, and sticky headers stick to that box.
//
// Contract with the app's stylesheet: `@import "@lifewright/ui/shell.css";` after the package's styles
// (the tab bar's measures, the glass and veil surfaces, `pressable`). The page scrolls in `#page-scroll`
// (PAGE_SCROLL_ID): the router's `scrollToTopSelectors` names it.

import { type LinkProps, useRouterState } from "@tanstack/react-router";
import * as React from "react";

import { cn } from "../lib/utils";
import { Link } from "./link";
import { type LiveData, useLiveRefresh } from "./live-refresh";
import { ScrollArea } from "./scroll-area";
import { useSectionPrefetch } from "./section-prefetch";

/** A path the app's router knows (checked against the app's routes where the app compiles this). */
export type ShellPath = NonNullable<LinkProps["to"]>;

/** A section's glyph: a lucide icon, or an app's own drawn one taking the same props. */
export type ShellIcon = React.ComponentType<{
	className?: string;
	strokeWidth?: number;
	"aria-hidden"?: boolean | "true" | "false";
}>;

/** One section of the app: in the sidebar and, unless it is Settings, in the tab bar. */
export type ShellNavItem = {
	to: ShellPath;
	label: string;
	/** the tab bar's shorter label, when the full one is too long for a phone */
	short?: string;
	icon: ShellIcon;
	/** a line under the label in the sidebar's tooltip and the page header */
	description: string;
	/**
	 * Things waiting for an answer under this section (invitations, requests): a count on the tab's
	 * glyph and at the end of the sidebar row, read with the section's name. Nothing when 0 or unset.
	 */
	badge?: number;
};

/** The count of a section (see ShellNavItem's `badge`), or nothing. */
function NavBadge({
	count,
	className,
}: {
	count?: number;
	className?: string;
}) {
	if (!count) return null;
	return (
		<span
			className={cn(
				"flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-semibold text-[0.625rem] text-primary-foreground tabular-nums leading-none",
				className,
			)}
		>
			{count}
		</span>
	);
}

/** The session check run when a page comes back (see AppShell's `session`). */
export type ShellSession = {
	/** answers `{ ok: boolean, label?: string }` for the session of this browser */
	url: string;
	/** where to go when the session ended, given the path to come back to */
	signIn: (here: string) => string;
	/**
	 * The person this page was opened for, when the app keeps per person data on the device. Given,
	 * the check also runs each time the tab is shown again, and a page whose session now belongs to
	 * someone else reloads (it never shows or writes the previous person's data).
	 */
	owner?: () => string | null;
};

export const PAGE_SCROLL_ID = "page-scroll";
/** The element that scrolls the page. */
export const pageScroller = () => document.getElementById(PAGE_SCROLL_ID);

type Shell = {
	nav: readonly ShellNavItem[];
	settings: ShellNavItem | null;
	timeZone: string | undefined;
	/** see AppShell's `account` */
	account: React.ReactNode;
};

const ShellContext = React.createContext<Shell>({
	nav: [],
	settings: null,
	timeZone: undefined,
	account: null,
});

/** The sections, Settings, time zone and account controls of the shell around (empty outside one). */
export function useShell() {
	return React.useContext(ShellContext);
}

/** The section a path belongs to ("/" only for itself). */
export function isActive(item: { to: string }, path: string) {
	if (item.to === "/") return path === "/";
	return path === item.to || path.startsWith(`${item.to}/`);
}

/**
 * The path the tab bar highlights: the current one, or on a screen outside the bar (Settings) the
 * section it was opened from (`previous`), the first section when there is none. The bar never shows
 * no section at all.
 */
export function tabBarPath(
	nav: readonly { to: string }[],
	path: string,
	previous: string | null,
) {
	const inBar = (p: string) => nav.some((item) => isActive(item, p));
	if (inBar(path)) return path;
	return previous && inBar(previous) ? previous : (nav[0]?.to ?? path);
}

/** The tab you are on, tapped again: back to the top of the page (no navigation, filters kept). */
function scrollPageToTop(e: React.MouseEvent) {
	e.preventDefault();
	const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	pageScroller()?.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
}

/**
 * A tap on a section, sidebar or tab bar, before the shell handles it (see AppShell's
 * `onSectionClick`): a handler that calls preventDefault takes the navigation over.
 */
export type SectionClick = (
	to: string,
	event: React.MouseEvent<HTMLAnchorElement>,
) => void;

function SidebarLink({
	item,
	path,
	onSectionClick,
}: {
	item: ShellNavItem;
	path: string;
	onSectionClick?: SectionClick;
}) {
	const active = isActive(item, path);
	return (
		<Link
			to={item.to}
			aria-current={active ? "page" : undefined}
			onClick={
				onSectionClick ? (e) => onSectionClick(String(item.to), e) : undefined
			}
			className={cn(
				"group flex h-10 items-center gap-3 pointer-coarse:h-11 rounded-lg px-3 font-medium text-body transition-colors",
				active
					? "bg-primary-soft text-primary-strong"
					: "text-muted-foreground hover:bg-accent hover:text-foreground",
			)}
		>
			<item.icon
				className="size-4.5 shrink-0"
				strokeWidth={active ? 2.1 : 1.75}
				aria-hidden="true"
			/>
			<span className="truncate">{item.label}</span>
			<NavBadge count={item.badge} className="ml-auto" />
		</Link>
	);
}

/**
 * Desktop navigation (1024 px and wider): a fixed column on the left with the brand, the sections,
 * and Settings with who is signed in at its foot.
 */
export function ShellSidebar({
	path,
	label,
	name,
	logo,
	onSectionClick,
	className,
}: {
	path: string;
	/** the signed-in access label */
	label: string | null;
	/** the app's name, beside its logo */
	name: string;
	logo: React.ReactNode;
	/** see AppShell */
	onSectionClick?: SectionClick;
	className?: string;
}) {
	const { nav, settings, account } = useShell();
	return (
		<aside
			className={cn(
				"sticky top-0 h-dvh w-[var(--sidebar-w)] shrink-0 flex-col border-sidebar-border border-r bg-sidebar text-sidebar-foreground",
				className,
			)}
		>
			<div className="flex h-16 items-center gap-2.5 px-5">
				{logo}
				<span className="font-semibold text-body tracking-tight">{name}</span>
			</div>
			<nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 px-3 pt-2">
				{nav.map((item) => (
					<SidebarLink
						key={item.to}
						item={item}
						path={path}
						onSectionClick={onSectionClick}
					/>
				))}
			</nav>
			<div className="flex flex-col gap-0.5 border-sidebar-border border-t px-3 py-3">
				{settings ? <SidebarLink item={settings} path={path} /> : null}
				{account ? (
					// the app's controls stacked, each a full-width row like the sections above
					<div className="flex flex-col items-stretch gap-1">{account}</div>
				) : label ? (
					<p className="truncate px-3 pt-2 text-caption text-subtle-foreground">
						Signed in as <span className="text-muted-foreground">{label}</span>
					</p>
				) : null}
			</div>
		</aside>
	);
}

/**
 * A round glass button for the tab bar's `end` slot (a link or a button of the app: New chat), the
 * capsule's material at its side.
 */
export const tabBarButton =
	"glass grid size-14 place-items-center rounded-full text-foreground shadow-[var(--shadow-pop)] outline-none ring-1 ring-border transition-colors hover:text-primary-strong focus-visible:ring-2 focus-visible:ring-ring active:text-primary-strong [&_svg]:size-6";

/**
 * Mobile navigation (under 1024 px): a glass capsule floating at the foot of the screen, centred, one
 * glyph per section and the current one in a filled pill. No label is drawn: each tab keeps its name
 * for a screen reader, the agent bridge and a pointer's tooltip. The page scrolls under it; pages and
 * docked bars keep clear of it by --tabbar-space (shell.css), which counts the home indicator.
 *
 * The `end` slot is a round button in the gutter right of the capsule (an add button, New chat). An
 * app that gives the slot gets the same gutter on the left, so the capsule stays centred, with the
 * same width and place on every screen, even where the slot renders nothing.
 *
 * The keyboard never pushes it: while a text field has focus and the keyboard is up, <html> carries
 * data-keyboard (the `kb:` variant) and the bar is hidden, still mounted. iOS keeps the layout full
 * height under the keyboard and pans the page, so a fixed bar could surface mid-screen over the field;
 * Android resizes the layout, so a fixed bar would ride up on the keyboard. Only the scrolling content
 * moves; it keeps its bottom padding, so nothing jumps when the keyboard goes and the bar comes back.
 *
 * Settings is not in the bar (the header gear opens it): there the bar keeps the section you came
 * from highlighted (the first one after a reload), so it always says where you are.
 *
 * Tapping the tab you are already on scrolls the page back to the top (from a screen inside that
 * section, it goes back to the section's root first, a plain navigation).
 */
export function ShellTabBar({
	path,
	end,
	retapNavigates,
	onSectionClick,
	className,
}: {
	path: string;
	/** in the gutter right of the capsule (an add button); given, even empty, it reserves the gutters */
	end?: React.ReactNode;
	/** see AppShell */
	onSectionClick?: SectionClick;
	/**
	 * True when tapping the tab you are on should navigate to it rather than scroll to the top (the
	 * section's root showing a state of its own, like another day). Decided on the tap: the server
	 * render has no window to read.
	 */
	retapNavigates?: (to: string) => boolean;
	className?: string;
}) {
	const { nav } = useShell();
	const last = React.useRef<string | null>(null);
	const shown = tabBarPath(nav, path, last.current);
	React.useEffect(() => {
		last.current = shown;
	}, [shown]);
	const gutters = end !== undefined;
	return (
		<nav
			aria-label="Main"
			className={cn(
				// only the capsule and the end button take the pointer: the page shows, and is tapped, around them
				"pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto flex w-full max-w-md justify-center pb-[var(--tabbar-gap)] kb:hidden print:hidden",
				// gutters: 16px edge + 56px button + 8px gap, on both sides (below 360px wide only on the right,
				// so each tab keeps 44px)
				gutters ? "px-20 max-[359px]:pl-4" : "px-4",
				className,
			)}
		>
			<ul className="glass pointer-events-auto flex h-[var(--tabbar-h)] min-w-0 items-stretch rounded-full p-1.5 shadow-[var(--shadow-pop)] ring-1 ring-border">
				{nav.map((item) => {
					const active = isActive(item, shown);
					return (
						<li key={item.to} className="flex w-16 min-w-11 shrink">
							<Link
								to={item.to}
								title={item.label}
								// on Settings the highlighted section is where you came from, not this page
								aria-current={active && shown === path ? "page" : undefined}
								onClick={(e) => {
									onSectionClick?.(String(item.to), e);
									if (e.defaultPrevented) return;
									if (path === item.to && !retapNavigates?.(item.to))
										scrollPageToTop(e);
								}}
								className={cn(
									"flex flex-1 items-center justify-center rounded-full transition-colors",
									active
										? "bg-[color-mix(in_oklab,var(--primary)_16%,transparent)] text-primary-strong"
										: "text-muted-foreground hover:text-foreground active:text-foreground",
								)}
							>
								<span className="relative">
									<item.icon
										className="size-6"
										strokeWidth={active ? 2.25 : 1.75}
										aria-hidden="true"
									/>
									<NavBadge
										count={item.badge}
										className="absolute -top-1 -right-2.5"
									/>
								</span>
								<span className="sr-only">{item.short ?? item.label}</span>
							</Link>
						</li>
					);
				})}
			</ul>
			{gutters ? (
				<div className="pointer-events-auto absolute top-0 right-4 flex h-[var(--tabbar-h)] items-center empty:hidden">
					{end}
				</div>
			) : null}
		</nav>
	);
}

/**
 * Back to a page kept whole by the browser (the back-forward cache) after signing out, or (with an
 * `owner`) back to a tab while someone else signed in from another one: hidden until the session is
 * checked again, then the sign in page if it ended, a reload if it changed hands. Offline, it stays
 * as it was.
 */
function useSessionCheck(session: ShellSession | undefined) {
	React.useEffect(() => {
		if (!session) return;
		const check = (hide: boolean) => {
			const root = document.documentElement;
			if (hide) root.style.visibility = "hidden";
			fetch(session.url, { credentials: "same-origin", cache: "no-store" })
				.then((res) => (res.ok ? res.json() : null))
				.then((body: { ok?: unknown; label?: unknown } | null) => {
					if (body && body.ok !== true) {
						const here = `${window.location.pathname}${window.location.hash}`;
						window.location.replace(session.signIn(here));
						return;
					}
					const owner = session.owner?.();
					if (body && owner && body.label !== owner) {
						// another person signed in on this browser: never show or write the old owner's page
						root.style.visibility = "hidden";
						window.location.reload();
						return;
					}
					root.style.visibility = "";
				})
				.catch(() => {
					root.style.visibility = "";
				});
		};
		const onShow = (e: PageTransitionEvent) => {
			if (e.persisted) check(true);
		};
		const onVisible = () => {
			if (document.visibilityState === "visible") check(false);
		};
		window.addEventListener("pageshow", onShow);
		if (session.owner) document.addEventListener("visibilitychange", onVisible);
		return () => {
			window.removeEventListener("pageshow", onShow);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [session]);
}

/**
 * The height of the dock (see AppShell's `dock`) on <html> as --dock-h while it shows, so the page, a
 * screen that scrolls its own box and the app's toasts keep clear of it. Not while the on-screen
 * keyboard is up (the dock is hidden then): the room stays as it was, so nothing jumps.
 */
function useDockHeight() {
	const [el, setEl] = React.useState<HTMLDivElement | null>(null);
	React.useEffect(() => {
		if (!el) return;
		const root = document.documentElement;
		const set = () => {
			if (root.hasAttribute("data-keyboard")) return;
			root.style.setProperty("--dock-h", `${el.offsetHeight}px`);
		};
		set();
		const ro = new ResizeObserver(set);
		ro.observe(el);
		return () => {
			ro.disconnect();
			root.style.removeProperty("--dock-h");
		};
	}, [el]);
	return setEl;
}

export function AppShell({
	children,
	nav,
	settings,
	name,
	logo,
	label,
	timeZone,
	session,
	tabBarEnd,
	retapNavigates,
	onSectionClick,
	dock,
	fill = false,
	after,
	account,
	prefetch,
	prefetchAfter,
	live,
}: {
	children: React.ReactNode;
	/** the sections, in order: the sidebar and the tab bar both list them */
	nav: readonly ShellNavItem[];
	/** at the foot of the sidebar; on a phone, the gear of every page header (none: no Settings) */
	settings?: ShellNavItem;
	/** the app's name, beside its logo in the sidebar */
	name: string;
	logo: React.ReactNode;
	/** the signed-in access label (null offline, when the check could not run) */
	label: string | null;
	/** the app's time zone, for the times the shell writes ("Offline · as of 08:14") */
	timeZone: string;
	/** checked again when a page comes back from the browser's cache (keep it stable: a constant) */
	session?: ShellSession;
	/**
	 * A round button right of the tab bar's capsule (an add button, New chat: `tabBarButton` for the
	 * glass one). Given, it reserves the capsule's gutters on every screen: an app whose button shows on
	 * one section only passes a component that renders nothing elsewhere.
	 */
	tabBarEnd?: React.ReactNode;
	/** see ShellTabBar */
	retapNavigates?: (to: string) => boolean;
	/**
	 * A tap on a section (sidebar or tab bar), before the shell's own handling (navigation, or back to
	 * the top on the current one). Call `event.preventDefault()` to take the navigation over, for a
	 * section that returns to the screen left open inside it.
	 */
	onSectionClick?: SectionClick;
	/**
	 * The work under way, floating above the tab bar on a phone and at the foot of the content on a
	 * desktop, on every screen (a running timer, a "resume" bar). It gets no pointer events of its own:
	 * the app's content inside takes them (`pointer-events-auto`). Hidden with the keyboard up; the
	 * page keeps room for it (its height is --dock-h on <html>).
	 */
	dock?: React.ReactNode;
	/**
	 * The screen scrolls its own boxes (a conversation and its composer): the content is a column of
	 * the screen's height, above the tab bar and the dock (with the keyboard up, the visible box), with
	 * no page scroller and no padding. The screen pins what it wants at its bottom.
	 */
	fill?: boolean;
	/** rendered after the frame: bridges with no interface (the notification bridge) */
	after?: React.ReactNode;
	/**
	 * The signed-in person's own controls, for an app whose account is a menu rather than a Settings
	 * screen (credits, profile, sign out): at the foot of the sidebar, in place of "Signed in as", and
	 * on a phone at the end of every page header, where the Settings gear sits.
	 */
	account?: React.ReactNode;
	/**
	 * Data to load ahead with the sections' code, for screens that read it outside route loaders
	 * (TanStack Query). Called after the first page has loaded, see section-prefetch.tsx.
	 */
	prefetch?: () => void;
	/**
	 * Resolves once the first screen has its data, where the load event comes before it (a screen
	 * drawn in the browser): nothing is loaded ahead until then.
	 */
	prefetchAfter?: () => Promise<void>;
	/**
	 * The app's change stream (@lifewright/platform/live): the screens read their data again when it says the
	 * person's data changed, whoever wrote it (another device, the MCP server, a background job).
	 */
	live?: LiveData;
}) {
	const path = useRouterState({ select: (s) => s.location.pathname });
	const viewport = React.useRef<HTMLDivElement>(null);
	const shell = React.useMemo(
		() => ({ nav, settings: settings ?? null, timeZone, account }),
		[nav, settings, timeZone, account],
	);

	// a new screen starts at the top (the router then does the same through scrollToTopSelectors, and
	// restores the offset on Back and Forward, after this runs)
	React.useEffect(() => {
		viewport.current?.scrollTo({ top: 0 });
	}, [path]); // path is the trigger, not a value read

	// once it is drawn (not its skeleton), its title takes the focus if the focused element left with
	// the old screen (keyboard and screen readers)
	const drawn = useRouterState({
		select: (s) => (s.resolvedLocation ?? s.location).pathname,
	});
	const first = React.useRef(true);
	React.useEffect(() => {
		if (first.current) {
			first.current = false;
			return;
		}
		const raf = requestAnimationFrame(() => {
			const a = document.activeElement;
			if (!a || a === document.body || !a.isConnected)
				document
					.querySelector<HTMLElement>("main h1")
					?.focus({ preventScroll: true });
		});
		return () => cancelAnimationFrame(raf);
	}, [drawn]);

	// the tab bar's sections (and Settings) ready before their tap; the loaders' answers also feed the
	// service worker's copies for offline opens
	useSectionPrefetch(
		settings ? [...nav, settings] : nav,
		prefetch,
		prefetchAfter,
	);

	useLiveRefresh(live);
	useSessionCheck(session);
	const dockRef = useDockHeight();
	const docked = dock !== undefined;
	// --gutter: the side padding, which the sticky header bleeds through to stay full width; never less
	// than the notch's side inset (a phone held sideways)
	const gutter =
		"[--gutter:max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))] sm:[--gutter:max(1.5rem,env(safe-area-inset-left),env(safe-area-inset-right))] lg:[--gutter:2.5rem]";

	return (
		<ShellContext.Provider value={shell}>
			<div className="flex h-dvh bg-background">
				<ShellSidebar
					path={path}
					label={label}
					name={name}
					logo={logo}
					onSectionClick={onSectionClick}
					className="hidden lg:flex"
				/>
				{fill ? (
					// fixed on a phone, so iOS never rubber-bands the page under it. With the keyboard up it
					// covers exactly the visible box (iOS pans the page instead of resizing it): what the screen
					// pins at its bottom sits on the keyboard, the bars wait behind it
					<div
						data-shell-fill
						className="fixed inset-x-0 top-0 flex h-dvh flex-col pb-[calc(var(--tabbar-space)+var(--dock-h,0px))] kb:top-[var(--vv-top,0px)] kb:h-[var(--vv-h,100dvh)] kb:pb-0 lg:static lg:h-auto lg:min-w-0 lg:flex-1 lg:pb-[var(--dock-h,0px)]"
					>
						<main className={cn("flex min-h-0 flex-1 flex-col", gutter)}>
							{children}
						</main>
					</div>
				) : (
					<ScrollArea
						className="min-h-0 min-w-0 flex-1"
						viewportRef={viewport}
						// the viewport is focusable (so the keyboard can scroll it): it needs a name
						viewportProps={{
							id: PAGE_SCROLL_ID,
							role: "region",
							"aria-label": "Page content",
						}}
						// focus and scrollIntoView keep what they reveal clear of the tab bar (and the dock)
						viewportClassName={
							docked
								? "scroll-pb-[calc(var(--tabbar-space)+var(--dock-h,0px)+1rem)] lg:scroll-pb-[calc(var(--dock-h,0px)+1.5rem)]"
								: "scroll-pb-[calc(var(--tabbar-space)+1rem)] lg:scroll-pb-6"
						}
					>
						<main
							className={cn(
								"mx-auto w-full max-w-[90rem] px-[var(--gutter)]",
								docked
									? "pb-[calc(var(--tabbar-space)+var(--dock-h,0px)+2rem)] lg:pb-[calc(var(--dock-h,0px)+4rem)]"
									: "pb-[calc(var(--tabbar-space)+2rem)] lg:pb-16",
								gutter,
							)}
						>
							{children}
						</main>
					</ScrollArea>
				)}
				{docked ? (
					<div
						ref={dockRef}
						data-shell-dock
						className="pointer-events-none fixed inset-x-0 bottom-[var(--tabbar-space)] z-40 flex flex-col kb:hidden lg:bottom-0 lg:left-[var(--sidebar-w)] print:hidden"
					>
						{dock}
					</div>
				) : null}
				<ShellTabBar
					path={path}
					end={tabBarEnd}
					retapNavigates={retapNavigates}
					onSectionClick={onSectionClick}
					className="lg:hidden"
				/>
				{after}
			</div>
		</ShellContext.Provider>
	);
}
