// Screen tabs: a segmented control under a screen's title that switches between its panels, so a
// screen shows one thing at a time instead of a long scroll. Built on ui-sdk Tabs (tablist, arrow
// keys, aria-selected). The chosen tab is remembered per screen for the visit, and a link with a hash
// (`/progress#body`) opens the matching tab.
//
// `desktop="tabs"` (the default): tabs at every width. `desktop="grid"`: from 1024 px the tabs go away
// and every panel shows, laid out by the screen's own grid (the panels are plain elements inside it,
// so a screen can put them in columns).
//
//   <ScreenTabs tabs={TABS} value={tab} onChange={setTab} label="Month views" desktop="grid">
//     <div className="lg:grid lg:grid-cols-2">
//       <ScreenTabPanel value="envelopes">…</ScreenTabPanel>
//       <ScreenTabPanel value="flow">…</ScreenTabPanel>
//     </div>
//   </ScreenTabs>

import { useRouter, useRouterState } from "@tanstack/react-router";
import {
	TabsIndicator,
	TabsList,
	TabsPanel,
	Tabs as TabsRoot,
	TabsTab,
} from "@ui-sdk/react/tabs";
import { createContext, useContext, useEffect, useState } from "react";

import { useDesktop } from "../hooks";
import { cn } from "../lib/utils";
import { PinnedBand } from "./pinned-band";

export type ScreenTab<T extends string> = { value: T; label: string };

/**
 * The selected tab of a screen: the URL hash first (`/progress#body`), then the last tab seen this
 * visit, then `fallback`. `aliases` maps other hashes to a tab (`#targets` → the tab that holds the
 * element with that id), and that element is then scrolled into view. Choosing a tab writes it to the
 * hash (replace, no new history entry, the history state kept), so a reload or a shared link keeps it,
 * and a later hash change on the same screen switches the tab.
 */
export function useScreenTab<T extends string>(
	screen: string,
	values: readonly T[],
	fallback: T,
	aliases: Partial<Record<string, T>> = {},
) {
	const key = `screen-tab:${screen}`;
	const router = useRouter();
	const hashStr: string = useRouterState({ select: (s) => s.location.hash });
	const hash = hashStr as T;
	const known = values.join("|");
	// own keys only: a hash like `#constructor` must not reach Object.prototype
	const alias = Object.hasOwn(aliases, hashStr) ? aliases[hashStr] : undefined;
	const [tab, setTab] = useState<T>(fallback);
	useEffect(() => {
		if (values.includes(hash)) return setTab(hash);
		if (alias) {
			setTab(alias);
			const raf = requestAnimationFrame(() =>
				document
					.getElementById(hashStr)
					?.scrollIntoView({ block: "start", behavior: "smooth" }),
			);
			return () => cancelAnimationFrame(raf);
		}
		try {
			const saved = sessionStorage.getItem(key) as T | null;
			if (saved && values.includes(saved)) setTab(saved);
		} catch {}
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- `known` stands for `values`: the effect re-runs when the list of tabs changes, not on every new array
	}, [key, known, hash, alias]);
	const choose = (v: T) => {
		setTab(v);
		try {
			sessionStorage.setItem(key, v);
		} catch {}
		const { pathname, searchStr } = router.state.location;
		// the history state is kept (a "from" label for the way back): switching a tab must not drop it
		router.history.replace(
			`${pathname}${searchStr}#${v}`,
			router.state.location.state,
		);
	};
	return [tab, choose] as const;
}

/** Whether the panels lie side by side from 1024 px ("grid"). */
const GridMode = createContext(false);

export function ScreenTabs<T extends string>({
	tabs,
	value,
	onChange,
	label,
	children,
	desktop = "tabs",
	className,
}: {
	tabs: readonly ScreenTab<T>[];
	value: T;
	onChange: (v: T) => void;
	label: string;
	children: React.ReactNode;
	/** "tabs": tabs at every width; "grid": every panel shown from 1024 px, without the tabs */
	desktop?: "tabs" | "grid";
	className?: string;
}) {
	const grid = desktop === "grid";
	return (
		<GridMode.Provider value={grid}>
			<TabsRoot
				value={value}
				onValueChange={(v) => {
					if (v !== null) onChange(v as T);
				}}
				// arrows move focus, Enter or Space selects, and focus wraps around
				activation="manual"
				loop
				className={cn("flex flex-col", className)}
			>
				{/* pinned under the header, so a long tab can switch without
				    scrolling back up */}
				<PinnedBand className={cn(grid && "lg:hidden")}>
					<TabsList
						aria-label={label}
						data-pinned-tabs
						className={cn(
							// relative: the indicator is placed against the track
							"relative grid h-12 rounded-full bg-muted p-0.5",
							grid && "lg:hidden",
						)}
						style={{
							gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`,
						}}
					>
						{tabs.map((t) => (
							<TabsTab
								key={t.value}
								value={t.value}
								// for a screen's own CSS to mark a tab (an unsaved-changes dot): `[aria-label="…"] [data-tab="food"]`
								data-tab={t.value}
								className="relative z-10 rounded-full font-medium text-muted-foreground text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring data-selected:text-foreground"
							>
								{t.label}
							</TabsTab>
						))}
						<TabsIndicator className="absolute top-0.5 left-0 z-0 h-[calc(100%-0.25rem)] w-[var(--active-tab-width)] translate-x-[var(--active-tab-left)] rounded-full bg-background shadow-sm ring-1 ring-border transition-[translate,width] duration-200 ease-out motion-reduce:transition-none dark:bg-card" />
					</TabsList>
				</PinnedBand>
				{children}
			</TabsRoot>
		</GridMode.Provider>
	);
}

/**
 * One tab's content. Only the selected panel is in the page; in "grid" mode from 1024 px every panel
 * is, as a plain element (no tabpanel role without a visible tablist).
 */
export function ScreenTabPanel({
	value,
	children,
	className,
}: {
	value: string;
	children: React.ReactNode;
	className?: string;
}) {
	const grid = useContext(GridMode);
	const desktop = useDesktop();
	if (grid && desktop)
		return <div className={cn("min-w-0", className)}>{children}</div>;
	return (
		<TabsPanel
			value={value}
			// every panel is a tab stop, so the keyboard can scroll it (ui-sdk makes one of a panel with
			// nothing focusable inside only)
			render={<div tabIndex={0} />}
			className={cn(
				"rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
				className,
			)}
		>
			{children}
		</TabsPanel>
	);
}
