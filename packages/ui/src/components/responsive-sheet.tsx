// A sheet for a task: a bottom drawer on a phone (drag it down to close, a grab bar, room for the home
// indicator) and a panel on the right on a desktop (from 1024 px). Built on ui-sdk's Drawer: focus is
// trapped, the page behind is inert, Escape and the backdrop close it, and the drawer follows the
// finger. On top of the drawer:
// - a title row with the close button, and an optional way back (`onBack`, "‹ Previous") for content
//   swapped in from a previous one;
// - `dirty`: a half edited form asks "Discard changes?" in a bar that replaces the footer before any
//   way out (Escape, a drag, the backdrop, the close button, the way back) loses it;
// - a body that scrolls on its own and whose height follows its content smoothly, and a footer pinned
//   under it for the main action;
// - content that speaks for itself: a form or a step swapped in as `children` pins its own buttons with
//   `<SheetFoot>` and says with `useUnsaved(changed)` that closing would lose something, so the sheet
//   around it holds neither its state nor its footer;
// - focus: a desktop sheet opens on its first field; a phone sheet opens on its title (no keyboard
//   jumping up over the sheet) unless a field claims it with `data-autofocus`.
//
// Contract with the app's stylesheet: the sheet carries `data-sheet` (and `data-wide`), its body
// `data-sheet-body`, and while it shows a footer the footer's height is on <html> as
// `--sheet-footer-h`, so the app can place its toasts above it. While the on-screen keyboard is up
// (`data-keyboard` on <html>, the `kb:` variant, with the visible box in `--vv-h`), the sheet keeps
// inside the visible box.

import {
	DrawerBackdrop,
	DrawerContent,
	DrawerDescription,
	Drawer as DrawerPrimitive,
	DrawerTitle,
} from "@ui-sdk/react/drawer";
import { ChevronLeftIcon, XIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { useContentHeight, useDesktop } from "../hooks";
import { cn } from "../lib/utils";
import { Button, ButtonBase } from "./button";
import { useBodyContainer } from "./portal";

/** The sheet's header buttons (back, close): a 44 px round hit area, the ring drawn inside it. */
const navButton =
	"inline-flex shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-foreground/8 active:text-foreground";

const FIELD = "input, textarea, select";

type SheetContent = {
	/** the box of the footer, when a SheetFoot asked for it and it is on screen */
	foot: HTMLElement | null;
	setFeet: React.Dispatch<React.SetStateAction<number>>;
	setUnsaved: React.Dispatch<React.SetStateAction<number>>;
};
const SheetContentContext = React.createContext<SheetContent | null>(null);

/**
 * The sheet's side of `SheetFoot` and `useUnsaved`, for a frame that shows the content of a sheet
 * without being one (a panel in the page). Wrap the frame in `provide`, and use the `footer` and
 * `dirty` it gives back.
 */
function useSheetContent({
	footer,
	dirty = false,
}: {
	footer?: React.ReactNode;
	dirty?: boolean;
} = {}) {
	const [foot, setFoot] = React.useState<HTMLElement | null>(null);
	const [feet, setFeet] = React.useState(0);
	const [unsaved, setUnsaved] = React.useState(0);
	const value = React.useMemo(() => ({ foot, setFeet, setUnsaved }), [foot]);
	return {
		footer: feet > 0 ? <div ref={setFoot} className="contents" /> : footer,
		dirty: dirty || unsaved > 0,
		provide: (frame: React.ReactNode) => (
			<SheetContentContext value={value}>{frame}</SheetContentContext>
		),
	};
}

/** The main action of what is in the sheet, pinned in its footer in place of the `footer` prop. */
function SheetFoot({ children }: { children: React.ReactNode }) {
	const sheet = React.useContext(SheetContentContext);
	const setFeet = sheet?.setFeet;
	// before the paint: the sheet never shows a frame without its footer
	React.useLayoutEffect(() => {
		setFeet?.((n) => n + 1);
		return () => setFeet?.((n) => n - 1);
	}, [setFeet]);
	return sheet?.foot ? createPortal(children, sheet.foot) : null;
}

/** Something typed in the sheet is not saved yet: closing it, or going back, asks first. */
function useUnsaved(unsaved: boolean) {
	const setUnsaved = React.useContext(SheetContentContext)?.setUnsaved;
	React.useLayoutEffect(() => {
		if (!unsaved) return;
		setUnsaved?.((n) => n + 1);
		return () => setUnsaved?.((n) => n - 1);
	}, [unsaved, setUnsaved]);
}

function ResponsiveSheet({
	open,
	onOpenChange,
	title,
	description,
	children,
	footer: ownFooter,
	className,
	wide = false,
	onBack,
	backLabel,
	dirty: ownDirty = false,
	guardBack = true,
	bodyKey,
	fill = false,
	closeLabel = "Close",
	returnFocus = true,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: React.ReactNode;
	description?: React.ReactNode;
	children: React.ReactNode;
	/** pinned under the scrolling body: the main action */
	footer?: React.ReactNode;
	className?: string;
	/** a wider side panel on a desktop (32 rem instead of 26) */
	wide?: boolean;
	/**
	 * Content swapped in from a previous one: a leading "‹ backLabel" button returns to it. The close
	 * button, a drag, Escape and the backdrop always close the whole sheet.
	 */
	onBack?: () => void;
	/** the previous content's title, shown after the chevron */
	backLabel?: string;
	/** a half edited form: closing first asks "Discard changes?" */
	dirty?: boolean;
	/** false when "‹ Back" keeps the edits (a step inside the same form): only closing asks */
	guardBack?: boolean;
	/** changes when the body content is swapped: the new content fades in */
	bodyKey?: string;
	/**
	 * A fixed height from the moment it opens (92dvh on a phone, the viewport's height on a desktop),
	 * whatever the content: a search whose results come and go must not move its field. Only the body
	 * scrolls inside.
	 */
	fill?: boolean;
	/** the close button's name for a screen reader, when "Close" alone is vague ("Close the player") */
	closeLabel?: string;
	/**
	 * false: focus stays where it is when the sheet closes, instead of going back to what opened it
	 * (on a touch screen, a text field that would bring the keyboard up again)
	 */
	returnFocus?: boolean;
}) {
	const { footer, dirty, provide } = useSheetContent({
		footer: ownFooter,
		dirty: ownDirty,
	});
	// what the confirm bar is guarding: closing the sheet, or going back to the previous content
	const [confirm, setConfirm] = React.useState<false | "close" | "back">(false);
	// a sheet closed or reopened by its parent never comes back asking
	React.useEffect(() => {
		if (!open) setConfirm(false);
	}, [open]);
	// the field being edited when the confirm bar took focus: "Keep editing" puts the caret back there
	const lastField = React.useRef<HTMLElement | null>(null);
	const keepEditingNow = () => {
		// focus moves before the bar goes: a focused button removed would hand focus to the sheet
		const f = lastField.current;
		if (f?.isConnected) f.focus();
		setConfirm(false);
	};
	const requestClose = () => {
		if (dirty) {
			// a way out while the confirm bar shows: the safe answer, keep editing (only Discard discards)
			if (confirm) keepEditingNow();
			else setConfirm("close");
			return;
		}
		setConfirm(false);
		onOpenChange(false);
	};
	const discard = () => {
		const was = confirm;
		setConfirm(false);
		if (was === "back") onBack?.();
		else onOpenChange(false);
	};
	const desktop = useDesktop();
	const sheet = React.useRef<HTMLDivElement>(null);
	const heading = React.useRef<HTMLHeadingElement>(null);
	const keepEditing = React.useRef<HTMLButtonElement>(null);
	const measured = useContentHeight();
	const body = fill
		? { ref: undefined, height: null, animate: false, resizing: false }
		: measured;
	// the confirm bar takes focus (a keyboard user lands on the safe choice)
	React.useEffect(() => {
		if (confirm) keepEditing.current?.focus();
	}, [confirm]);
	// where focus lands as the sheet opens or its content is swapped: a field marked data-autofocus
	// (on the field or a wrapper around it), else on a desktop the body's first field, else the title
	const focusTarget = (): HTMLElement | null => {
		const root = sheet.current;
		const mark = root?.querySelector<HTMLElement>("[data-autofocus]");
		const claimed = mark?.matches(FIELD)
			? mark
			: (mark?.querySelector<HTMLElement>(FIELD) ?? mark);
		const field =
			claimed ??
			(desktop
				? root?.querySelector<HTMLElement>(
						'[data-sheet-body] input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="search"]):not(:disabled):not([readonly])',
					)
				: null);
		return field ?? heading.current;
	};
	const focusTargetRef = React.useRef(focusTarget);
	focusTargetRef.current = focusTarget;
	// content swapped in place lands focus the way an opening sheet does: otherwise it stays on the
	// button that was just removed, and drops to the sheet
	const shownKey = React.useRef(bodyKey);
	React.useEffect(() => {
		if (shownKey.current === bodyKey) return;
		shownKey.current = bodyKey;
		if (!open) return;
		let frame = requestAnimationFrame(() => {
			frame = requestAnimationFrame(() => {
				// a field already tapped in the new content keeps the focus, and what is typed in it
				const now = document.activeElement;
				if (now?.matches(FIELD) && now.closest("[data-sheet-body]")) return;
				focusTargetRef.current()?.focus({ preventScroll: true });
			});
		});
		return () => cancelAnimationFrame(frame);
	}, [bodyKey, open]);
	// a footer pins the toasts above its top line on a phone (the app's stylesheet, --sheet-footer-h)
	const footerBox = useFooterHeight(open && Boolean(footer || confirm));
	const close = (
		<ButtonBase
			aria-label={closeLabel}
			onClick={requestClose}
			className={cn(navButton, "size-11")}
		>
			<XIcon className="size-5" aria-hidden="true" />
		</ButtonBase>
	);
	return provide(
		<DrawerPrimitive
			container={useBodyContainer()}
			open={open}
			onOpenChange={(o) => (o ? onOpenChange(true) : requestClose())}
			// a half typed form refuses Escape, a drag and the backdrop: they ask first
			dismissible={!dirty}
			onDismissAttempt={requestClose}
			side={desktop ? "right" : "bottom"}
		>
			<DrawerBackdrop className="fixed inset-0 z-50 min-h-dvh bg-[rgb(0_0_0/var(--backdrop-opacity))]" />
			<DrawerContent
				ref={sheet}
				initialFocus={() => focusTargetRef.current()}
				finalFocus={returnFocus ? undefined : "none"}
				data-sheet
				data-wide={wide || undefined}
				onFocus={(e) => {
					const t = e.target;
					if (
						t instanceof HTMLElement &&
						t.matches(`${FIELD}, [contenteditable]`) &&
						t.closest("[data-sheet-body]")
					)
						lastField.current = t;
				}}
				className={cn(
					"z-50 flex min-h-0 flex-col bg-popover text-popover-foreground shadow-[var(--shadow-pop)] outline-none ring-1 ring-border",
					desktop
						? cn(
								"m-3 max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] rounded-2xl",
								wide ? "max-w-[32rem]" : "max-w-[26rem]",
								// the drawer's viewport is a flex row: without this the panel stretches to the
								// viewport's height, a short body then sitting on a tall empty panel
								fill ? "h-[calc(100dvh-1.5rem)]" : "self-start",
							)
						: cn(
								"mx-auto max-h-[min(92dvh,calc(100dvh-env(safe-area-inset-top)-1rem))] w-full max-w-xl rounded-t-[1.75rem] kb:max-h-[calc(var(--vv-h,100dvh)-0.5rem)]",
								fill &&
									"h-[min(92dvh,calc(100dvh-env(safe-area-inset-top)-1rem))] kb:h-[calc(var(--vv-h,100dvh)-0.5rem)]",
							),
					className,
				)}
			>
				{!desktop ? (
					<div
						aria-hidden="true"
						className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-border"
					/>
				) : null}
				{/* with a way back, one nav row (back on the left, close on the right, both 44 px) sits above
				    the title; otherwise the close button shares the title's row */}
				{onBack ? (
					<div className="flex shrink-0 items-center justify-between px-3 pt-1 lg:px-4 lg:pt-3">
						<ButtonBase
							onClick={() => {
								if (dirty && guardBack) {
									setConfirm("back");
									return;
								}
								setConfirm(false);
								onBack();
							}}
							// the chevron's ink, not its hit area, lines up with the title below
							className={cn(
								navButton,
								"-ml-0.5 h-11 min-w-11 gap-0.5 pr-3 pl-0.5 text-body text-primary hover:text-primary active:text-primary dark:text-primary-strong",
							)}
						>
							<ChevronLeftIcon
								className="size-6 shrink-0"
								strokeWidth={2.25}
								aria-hidden="true"
							/>
							<span className="max-w-[min(16rem,60vw)] truncate">
								{backLabel ?? "Back"}
							</span>
						</ButtonBase>
						{close}
					</div>
				) : null}
				<div
					className={cn(
						"flex shrink-0 items-start gap-3 px-5 pb-2 lg:px-6",
						onBack ? "pt-1" : "pt-3 lg:pt-5",
					)}
				>
					<div className="flex min-w-0 flex-1 flex-col gap-1">
						<DrawerTitle
							ref={heading}
							tabIndex={-1}
							className="text-pretty font-semibold text-title outline-none"
						>
							{title}
						</DrawerTitle>
						{description ? (
							<DrawerDescription className="text-pretty text-meta text-muted-foreground">
								{description}
							</DrawerDescription>
						) : null}
					</div>
					{onBack ? null : (
						<div className="-mr-2.5 -mt-1.5 shrink-0">{close}</div>
					)}
				</div>
				<div
					data-sheet-body
					data-resizing={body.resizing || undefined}
					style={body.height === null ? undefined : { height: body.height }}
					className={cn(
						// its own height, shrinking (and scrolling) only when the sheet is full: the footer follows a
						// short body instead of sitting at the bottom of a tall desktop panel
						"min-h-0 overflow-y-auto overscroll-contain data-resizing:overflow-hidden",
						fill ? "flex-1" : "flex-initial",
						body.animate &&
							"transition-[height] duration-[280ms] ease-[var(--ease-drawer)] motion-reduce:transition-none",
					)}
				>
					<div
						ref={body.ref}
						className={cn(
							"px-5 pt-2 lg:px-6",
							footer
								? "pb-4"
								: "pb-[calc(1.5rem+env(safe-area-inset-bottom))] lg:pb-6",
						)}
					>
						{bodyKey === undefined ? (
							children
						) : (
							<div key={bodyKey} className="fade-in">
								{children}
							</div>
						)}
					</div>
				</div>
				{confirm ? (
					<SheetConfirm
						ref={footerBox}
						keepRef={keepEditing}
						onDiscard={discard}
						onKeep={keepEditingNow}
					/>
				) : footer ? (
					<div
						ref={footerBox}
						className="flex shrink-0 flex-col gap-2 border-border border-t px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] kb:pb-3 lg:px-6 lg:pb-5"
					>
						{footer}
					</div>
				) : null}
			</DrawerContent>
		</DrawerPrimitive>,
	);
}

/**
 * The bar that replaces a sheet's footer before a half typed form is lost: "Discard changes?", the way
 * out as quiet red text, the safe choice ("Keep editing") as the button that takes focus.
 */
function SheetConfirm({
	ref,
	keepRef,
	onDiscard,
	onKeep,
}: {
	ref?: React.Ref<HTMLDivElement>;
	keepRef?: React.Ref<HTMLButtonElement>;
	onDiscard: () => void;
	onKeep: () => void;
}) {
	const id = React.useId();
	return (
		<div
			ref={ref}
			role="alertdialog"
			aria-labelledby={`${id}-title`}
			aria-describedby={`${id}-desc`}
			className="fade-in flex shrink-0 flex-col gap-3 border-border border-t px-5 pt-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] kb:pb-3 lg:px-6 lg:pb-5"
		>
			<div className="flex flex-col gap-0.5">
				<p id={`${id}-title`} className="font-semibold text-body">
					Discard changes?
				</p>
				<p id={`${id}-desc`} className="text-meta text-muted-foreground">
					What you typed here will be lost.
				</p>
			</div>
			<SheetActions
				secondary={
					<Button
						variant="quiet"
						size="lg"
						className="-ml-3 h-11 px-3 text-destructive hover:bg-destructive/8 active:bg-destructive/10 dark:text-destructive"
						data-agent-confirm="Discards what was typed in this sheet"
						onClick={onDiscard}
					>
						Discard
					</Button>
				}
				primary={
					<Button
						ref={keepRef}
						variant="outline"
						size="lg"
						className="h-11"
						onClick={onKeep}
					>
						Keep editing
					</Button>
				}
			/>
		</div>
	);
}

/**
 * The two-button footer of a sheet: the secondary action on the left (quiet or outline, its own
 * width), the primary on the right taking the rest. Pass the buttons already built; one may be absent.
 */
function SheetActions({
	secondary,
	primary,
}: {
	secondary?: React.ReactNode;
	primary?: React.ReactNode;
}) {
	return (
		<div className="flex items-center gap-3">
			{secondary ? <div className="shrink-0">{secondary}</div> : null}
			{primary ? (
				<div className="flex min-w-0 flex-1 [&>*]:w-full">{primary}</div>
			) : null}
		</div>
	);
}

/**
 * The footer's height on <html> as --sheet-footer-h while the sheet is open, so a toast shown over a
 * phone sheet can sit right above the footer's line instead of on its buttons.
 */
function useFooterHeight(active: boolean) {
	const [el, setEl] = React.useState<HTMLDivElement | null>(null);
	React.useEffect(() => {
		const root = document.documentElement;
		if (!active || !el) return;
		const ro = new ResizeObserver(() =>
			root.style.setProperty("--sheet-footer-h", `${el.offsetHeight}px`),
		);
		ro.observe(el);
		return () => {
			ro.disconnect();
			root.style.removeProperty("--sheet-footer-h");
		};
	}, [active, el]);
	return setEl;
}

export {
	ResponsiveSheet,
	SheetActions,
	SheetConfirm,
	SheetFoot,
	useSheetContent,
	useUnsaved,
};
