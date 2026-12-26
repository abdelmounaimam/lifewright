// Unsaved edits on the Settings screen, kept above the tabs: each form says whether it differs from
// what is saved, and the screen shows ONE save bar for all of them, docked on the tab bar, whatever
// tab is open. Switching tabs keeps the edit (the panels stay mounted) and the bar, and the tab
// holding the edit carries a small dot. Leaving Settings with an edit (a tab bar link, Back, a reload)
// first asks "Discard changes?": Discard (red) or Keep editing.

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogActions,
	AlertDialogButton,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@lifewright/ui/alert-dialog";
import { pageScroller } from "@lifewright/ui/app-shell";
import { Button } from "@lifewright/ui/button";
import { Spinner } from "@lifewright/ui/spinner";
import { useBlocker } from "@tanstack/react-router";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

/** One form's draft. `save` returns false when the form refused (a field to fix): its tab opens. */
export interface Draft {
	tab: string;
	/** what is being edited, for the bar's line ("Pay and buffers") */
	label: string;
	dirty: boolean;
	/** a value the app proposed, not typed: the bar offers to save it, but
	 *  leaving Settings drops it without asking */
	proposal?: boolean;
	busy: boolean;
	save: () => boolean;
	discard: () => void;
}

type Meta = Pick<Draft, "tab" | "label" | "dirty" | "proposal" | "busy">;

const Ctx = createContext<{
	set: (key: string, meta: Meta | null) => void;
	refs: Map<string, { current: Draft }>;
} | null>(null);

/** Registers a form's draft with the screen's save bar (nothing outside the Settings screen). */
export function useDraft(key: string, draft: Draft) {
	const ctx = useContext(Ctx);
	const ref = useRef(draft);
	useLayoutEffect(() => {
		ref.current = draft;
	});
	const { tab, label, dirty, busy } = draft;
	const proposal = draft.proposal ?? false;
	useEffect(() => {
		if (!ctx) return;
		ctx.refs.set(key, ref);
		ctx.set(key, { tab, label, dirty, proposal, busy });
	}, [ctx, key, tab, label, dirty, proposal, busy]);
	useEffect(() => {
		if (!ctx) return;
		return () => {
			ctx.refs.delete(key);
			ctx.set(key, null);
		};
	}, [ctx, key]);
}

/** The bar's height (a 44 px button and 8 px around it): what the page scrolls past while it shows. */
const BAR_H = "3.75rem";

export function UnsavedProvider({
	onShowTab,
	tabSelector,
	children,
}: {
	/** opens a tab (a form that refused to save shows its error) */
	onShowTab: (tab: string) => void;
	/** a CSS selector for a tab's trigger: a tab holding an edit gets a small dot after its label */
	tabSelector?: (tab: string) => string;
	children: React.ReactNode;
}) {
	const [metas, setMetas] = useState<Record<string, Meta>>({});
	const refs = useRef(new Map<string, { current: Draft }>()).current;
	const set = useCallback((key: string, meta: Meta | null) => {
		setMetas((m) => {
			const old = m[key];
			if (!meta) {
				if (!old) return m;
				const { [key]: _, ...rest } = m;
				return rest;
			}
			if (
				old &&
				old.tab === meta.tab &&
				old.label === meta.label &&
				old.dirty === meta.dirty &&
				old.proposal === meta.proposal &&
				old.busy === meta.busy
			)
				return m;
			return { ...m, [key]: meta };
		});
	}, []);
	const ctx = useMemo(() => ({ set, refs }), [set, refs]);

	const dirtyKeys = Object.keys(metas).filter((k) => metas[k].dirty);
	const dirty = dirtyKeys.length > 0;
	const busy = dirtyKeys.some((k) => metas[k].busy);
	// only what the person typed is worth a question before leaving; an untouched proposal goes silently
	const typed = dirtyKeys.some((k) => !metas[k].proposal);

	const save = () => {
		for (const key of dirtyKeys) {
			const d = refs.get(key)?.current;
			if (!d) continue;
			if (!d.save()) {
				// the form said what to fix: show it (its field gets focus once the tab is visible)
				onShowTab(d.tab);
				requestAnimationFrame(() =>
					requestAnimationFrame(() => refs.get(key)?.current.save()),
				);
				return;
			}
		}
	};
	const discard = () => {
		for (const key of dirtyKeys) refs.get(key)?.current.discard();
	};

	// leaving Settings with an edit: ask first. A tab change only rewrites the hash: never blocked
	const blocker = useBlocker({
		shouldBlockFn: ({ current, next }) =>
			typed && current.pathname !== next.pathname,
		enableBeforeUnload: () => typed,
		withResolver: true,
	});

	// while the bar shows, the page scrolls far enough for the last field to clear it, and a focused
	// field scrolls into view above it (not under it)
	useEffect(() => {
		const root = pageScroller();
		if (!root || !dirty) return;
		const before = root.style.scrollPaddingBottom;
		root.style.scrollPaddingBottom = `calc(var(--tabbar-space) + ${BAR_H} + 1.5rem)`;
		return () => {
			root.style.scrollPaddingBottom = before;
		};
	}, [dirty]);

	const dirtyTabs = [...new Set(dirtyKeys.map((k) => metas[k].tab))];

	return (
		<Ctx.Provider value={ctx}>
			{children}
			{tabSelector && dirtyTabs.length ? (
				<TabDots selectors={dirtyTabs.map(tabSelector)} />
			) : null}
			{dirty ? (
				<>
					{/* room under the last card for the bar */}
					<div aria-hidden="true" style={{ height: BAR_H }} />
					<DockedBar
						what={dirtyKeys.map((k) => metas[k].label).join(" and ")}
						busy={busy}
						onSave={save}
						onDiscard={discard}
					/>
				</>
			) : null}
			{blocker.status === "blocked" ? (
				<LeaveConfirm
					onDiscard={() => {
						discard();
						blocker.proceed();
					}}
					onKeep={() => blocker.reset()}
				/>
			) : null}
		</Ctx.Provider>
	);
}

/**
 * The status dot after the label of each tab that holds an edit, so the save bar seen from another tab
 * says where the edit is. Drawn on the label (the tab's own ::after is its hit area); the screen reader
 * hears "unsaved changes" after the tab's name.
 */
function TabDots({ selectors }: { selectors: string[] }) {
	const selector = selectors.map((s) => `${s}::after`).join(",");
	return (
		<style>{`${selector}{content:"";content:"" / ", unsaved changes";display:inline-block;width:0.375rem;height:0.375rem;margin-left:0.375rem;border-radius:9999px;background:var(--caution-dot);vertical-align:middle;translate:0 -1px}`}</style>
	);
}

/**
 * Discard and Save changes, floating just above the tab bar in the same glass, a rounded card like it
 * (on a desktop, flush at the bottom of the content column: full width with a hairline on top). Hidden
 * while the keyboard is up, like the tab bar (Return still submits the form).
 */
function DockedBar({
	what,
	busy,
	onSave,
	onDiscard,
}: {
	what: string;
	busy: boolean;
	onSave: () => void;
	onDiscard: () => void;
}) {
	return (
		<section
			aria-label="Unsaved changes"
			className="fade-in-0 slide-in-from-bottom-2 pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar-space)+0.5rem)] z-30 animate-in px-4 duration-200 motion-reduce:animate-none kb:hidden lg:bottom-0 lg:left-[var(--sidebar-w)] lg:px-0 print:hidden"
		>
			<div className="glass pointer-events-auto mx-auto flex max-w-md items-center gap-2 rounded-full p-2 shadow-[var(--shadow-pop)] ring-1 ring-border lg:max-w-none lg:justify-end lg:rounded-none lg:border-border lg:border-t lg:px-10 lg:shadow-none lg:ring-0">
				<p className="sr-only" aria-live="polite">
					Unsaved changes: {what}
				</p>
				{/* the way out is quiet red text, as in the sheets */}
				<Button
					type="button"
					variant="quiet"
					className="h-11 px-4 text-destructive hover:bg-destructive/8 active:bg-destructive/10 dark:text-destructive"
					disabled={busy}
					data-agent-confirm="Discards the unsaved settings"
					onClick={onDiscard}
				>
					Discard
				</Button>
				<Button
					type="button"
					className="h-11 flex-1 lg:flex-none lg:px-6"
					disabled={busy}
					onClick={onSave}
				>
					{busy ? <Spinner data-icon="inline-start" /> : null}
					Save changes
				</Button>
			</div>
		</section>
	);
}

/** The iOS style alert before leaving with an edit: Discard (red) first, then Keep editing, over the
 *  sheets' backdrop. Escape answers Keep editing. */
function LeaveConfirm({
	onDiscard,
	onKeep,
}: {
	onDiscard: () => void;
	onKeep: () => void;
}) {
	const keep = useRef<HTMLButtonElement>(null);
	return (
		<AlertDialog
			open
			onOpenChange={(open) => {
				if (!open) onKeep();
			}}
		>
			<AlertDialogContent initialFocus={keep}>
				<AlertDialogHeader>
					<AlertDialogTitle>Discard changes?</AlertDialogTitle>
					<AlertDialogDescription>
						What you typed here will be lost.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogActions>
					<AlertDialogButton
						variant="destructive"
						data-agent-confirm="Discards the unsaved settings and leaves the page"
						onClick={onDiscard}
					>
						Discard
					</AlertDialogButton>
					<AlertDialogAction ref={keep}>Keep editing</AlertDialogAction>
				</AlertDialogActions>
			</AlertDialogContent>
		</AlertDialog>
	);
}
