// A sheet's content as a panel in the page instead of a modal sheet: Today's right column from 1280 px
// holds the add flow and the entry editor this way, so the meals on the left stay visible and usable.
// Same header (‹ back, title, close), body and pinned footer as ResponsiveSheet; Esc closes it (asking
// first when a form is half typed), unless a modal sheet is open above the page.

import { ButtonBase } from "@lifewright/ui/button";
import { SURFACE } from "@lifewright/ui/page";
import { SheetConfirm, useSheetContent } from "@lifewright/ui/responsive-sheet";
import { cn } from "@lifewright/ui/utils";
import { ChevronLeftIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

export type FrameProps = {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	title: React.ReactNode;
	description?: React.ReactNode;
	onBack?: () => void;
	backLabel?: string;
	bodyKey?: string;
	children: React.ReactNode;
	/** ResponsiveSheet's fixed height on a phone; the panel always fills its column */
	fill?: boolean;
};

/** The field a panel opens on: the marked one, else the search field, else the title. */
function focusFirst(root: HTMLElement | null, title: HTMLElement | null) {
	const mark = root?.querySelector<HTMLElement>("[data-autofocus]");
	const field = mark?.matches("input, textarea, select")
		? mark
		: (mark?.querySelector<HTMLElement>("input, textarea, select") ??
			root?.querySelector<HTMLElement>(
				'input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not(:disabled)',
			));
	(field ?? title)?.focus({ preventScroll: true });
}

/**
 * The add sheet as a panel in the page (Today's right column from 1280 px): the same header (‹ back,
 * title, close), body and pinned footer as ResponsiveSheet, but not modal. Esc closes it (asking first
 * when a form is half typed), unless a modal sheet is open above the page.
 */
export function InlinePanel({
	open,
	onOpenChange,
	title,
	description,
	onBack,
	backLabel,
	bodyKey,
	children,
}: FrameProps) {
	const { footer, dirty, provide } = useSheetContent();
	const box = useRef<HTMLElement>(null);
	const heading = useRef<HTMLHeadingElement>(null);
	const keep = useRef<HTMLButtonElement>(null);
	const [confirm, setConfirm] = useState<false | "close" | "back">(false);
	useEffect(() => {
		if (!open) setConfirm(false);
	}, [open]);
	useEffect(() => {
		if (confirm) keep.current?.focus();
	}, [confirm]);
	// opening and every swap land focus on the content's field, like a sheet
	// bodyKey is the trigger
	useEffect(() => {
		if (!open) return;
		const f = requestAnimationFrame(() =>
			focusFirst(box.current, heading.current),
		);
		return () => cancelAnimationFrame(f);
	}, [open, bodyKey]);
	const requestClose = useCallback(() => {
		if (dirty) setConfirm((c) => (c ? false : "close"));
		else onOpenChange(false);
	}, [dirty, onOpenChange]);
	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented) return;
			if (document.querySelector("[data-sheet]")) return; // a modal sheet handles its own Esc
			e.preventDefault();
			requestClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, requestClose]);
	if (!open) return null;
	const back = () => {
		if (dirty) setConfirm("back");
		else onBack?.();
	};
	const closeButton = (
		<ButtonBase
			type="button"
			aria-label="Close"
			onClick={requestClose}
			className="pressable grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
		>
			<XIcon className="size-5" aria-hidden="true" />
		</ButtonBase>
	);
	const discard = () => {
		const was = confirm;
		setConfirm(false);
		if (was === "back") onBack?.();
		else onOpenChange(false);
	};
	return provide(
		<section
			ref={box}
			data-add-panel
			aria-labelledby="add-panel-title"
			// it fills the column it sits in (Today's aside, a fixed height): the results scroll inside,
			// the field never moves while typing
			className={cn(
				SURFACE,
				"fade-in flex min-h-0 flex-1 flex-col overflow-hidden",
			)}
		>
			{/* with a way back, the ‹ row sits over the title; without one, the close button sits on the
			    title's row (no empty band above the title) */}
			{onBack ? (
				<div className="flex shrink-0 items-center justify-between px-3 pt-2">
					<ButtonBase
						type="button"
						onClick={back}
						className="pressable -ml-0.5 inline-flex h-11 min-w-11 shrink-0 items-center gap-0.5 rounded-full pr-3 pl-0.5 text-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset dark:text-primary-strong"
					>
						<ChevronLeftIcon
							className="size-6 shrink-0"
							strokeWidth={2.25}
							aria-hidden="true"
						/>
						<span className="max-w-[14rem] truncate">
							{backLabel ?? "Back"}
						</span>
					</ButtonBase>
					{closeButton}
				</div>
			) : null}
			<div
				className={cn(
					"flex shrink-0 items-start gap-2 pb-2 pl-6",
					onBack ? "pr-6" : "pt-2 pr-3",
				)}
			>
				<div
					className={cn(
						"flex min-w-0 flex-1 flex-col gap-1",
						!onBack && "pt-2",
					)}
				>
					<h2
						id="add-panel-title"
						ref={heading}
						tabIndex={-1}
						className="text-pretty font-semibold text-title outline-none"
					>
						{title}
					</h2>
					{description ? (
						<p className="text-pretty text-meta text-muted-foreground">
							{description}
						</p>
					) : null}
				</div>
				{onBack ? null : closeButton}
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
				<div key={bodyKey} className="fade-in px-6 pt-2 pb-6">
					{children}
				</div>
			</div>
			{confirm ? (
				<SheetConfirm
					keepRef={keep}
					onDiscard={discard}
					onKeep={() => setConfirm(false)}
				/>
			) : null}
			{/* kept mounted under the confirm bar: the content's button is portalled into it */}
			{footer ? (
				<div
					className={cn(
						"flex shrink-0 flex-col gap-2 border-border border-t px-6 pt-3 pb-5",
						confirm && "hidden",
					)}
				>
					{footer}
				</div>
			) : null}
		</section>,
	);
}
