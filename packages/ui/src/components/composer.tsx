// The message box of a conversation. Enter sends, Shift and Enter start a new line; while an answer is
// being written the button stops it, and so does Escape.
//
//   <ComposerProvider>
//     … a suggestion: const { setText } = useComposer();
//     <Composer label="Your question" busy={running} onSend={send} onStop={stop} />
//   </ComposerProvider>
//
// The text lives in the provider: a card of the conversation can write in the box, a screen can keep a
// draft. The box empties itself once `onSend` was called.

import { ArrowUpIcon, SquareIcon } from "lucide-react";
import * as React from "react";

import { useIsApple } from "../hooks";
import { cn } from "../lib/utils";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupTextarea,
} from "./input-group";
import { Kbd } from "./kbd";

type ComposerText = { text: string; setText: (text: string) => void };
const Context = React.createContext<ComposerText | null>(null);

function ComposerProvider({ children }: { children: React.ReactNode }) {
	const [text, setText] = React.useState("");
	const value = React.useMemo(() => ({ text, setText }), [text]);
	return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** What is typed in the box, and a way to write in it. */
function useComposer() {
	const composer = React.useContext(Context);
	if (!composer) throw new Error("useComposer needs a ComposerProvider.");
	return composer;
}

// Keyboard hints only where there is a keyboard and a mouse (not on tablets and phones).
const HINT = "hidden [@media(hover:hover)_and_(pointer:fine)]:inline";

function Composer({
	label,
	busy,
	blocked,
	stopping = false,
	onSend,
	onStop,
	max = 4000,
	lastPrompt,
	placeholder,
	compact,
	className,
}: {
	/** the name of the field, for a screen reader */
	label: string;
	/** an answer is being written: the button stops it */
	busy: boolean;
	/** a limit is reached: what is typed stays, sending waits */
	blocked?: boolean;
	stopping?: boolean;
	onSend: (text: string) => void;
	onStop: () => void;
	/** characters of a message */
	max?: number;
	/** the up arrow in an empty box brings it back */
	lastPrompt?: string;
	placeholder?: string;
	/** phones: a one-line pill with the send button inline, growing upward with the text */
	compact?: boolean;
	/** the card itself: its fill and its shadow are the app's */
	className?: string;
}) {
	const { text, setText } = useComposer();
	const apple = useIsApple();
	const over = text.length > max;
	const stuck = !text.trim() || over || Boolean(blocked);
	// when the current run started (for the Escape grace period below)
	const busySince = React.useRef(0);
	React.useEffect(() => {
		if (busy) busySince.current = Date.now();
	}, [busy]);
	const count = `${text.length.toLocaleString()} / ${max.toLocaleString()} characters`;

	const button = (
		<InputGroupButton
			type={busy ? "button" : "submit"}
			variant="default"
			size="icon-sm"
			onClick={busy ? onStop : undefined}
			disabled={stopping || (!busy && stuck)}
			aria-label={busy ? (stopping ? "Stopping" : "Stop generating") : "Send"}
			className={cn(
				"rounded-full",
				compact ? "size-10 pointer-coarse:size-11" : "pointer-coarse:size-11",
			)}
		>
			{busy ? (
				<SquareIcon className="size-3 fill-current" />
			) : (
				<ArrowUpIcon className="size-4" />
			)}
		</InputGroupButton>
	);

	return (
		<>
			<form
				data-slot="composer"
				className={cn(
					"w-full",
					compact ? "rounded-[1.5rem]" : "rounded-2xl",
					className,
				)}
				onSubmit={(e) => {
					e.preventDefault();
					if (busy || stuck) return;
					onSend(text.trim());
					setText("");
				}}
			>
				<InputGroup
					className={cn(
						"overflow-hidden border-border bg-transparent dark:bg-transparent has-disabled:bg-transparent has-disabled:opacity-100 dark:has-disabled:bg-transparent has-[[data-input-group-control]:focus-visible]:border-foreground/25 has-[[data-input-group-control]:focus-visible]:ring-4 has-[[data-input-group-control]:focus-visible]:ring-foreground/[0.04]",
						compact ? "h-auto items-end rounded-[1.5rem]" : "rounded-2xl",
					)}
				>
					<InputGroupTextarea
						name="message"
						value={text}
						onChange={(e) => setText(e.currentTarget.value)}
						aria-label={label}
						placeholder={placeholder}
						className={cn(
							"field-sizing-content",
							compact
								? "max-h-[30dvh] min-h-12 py-[13px] pr-1 pl-4 text-[16px] leading-[22px] pointer-coarse:min-h-[54px] pointer-coarse:py-4"
								: // 16px on touch screens: iPadOS zooms into a smaller field on focus
									"max-h-52 min-h-[3.25rem] border-t-[14px] border-t-transparent px-4 pt-0 focus-visible:border-t-transparent aria-invalid:border-t-transparent text-[16px] leading-relaxed sm:text-[15px] md:text-[15px] pointer-coarse:text-[16px]!",
						)}
						onKeyDown={(e) => {
							if (e.key === "Escape" && busy) {
								e.preventDefault();
								// the first second of a run never stops it: asking again moves focus here, and a
								// reflex Escape would throw the new run away
								if (Date.now() - busySince.current >= 1000) onStop();
							} else if (e.key === "ArrowUp" && !text && lastPrompt) {
								e.preventDefault();
								setText(lastPrompt);
							} else if (
								e.key === "Enter" &&
								!e.shiftKey &&
								// a word being composed (Japanese, an accent) is confirmed with Enter
								!e.nativeEvent.isComposing
							) {
								e.preventDefault();
								if (!busy && !stuck) e.currentTarget.form?.requestSubmit();
							}
						}}
					/>
					{compact ? (
						// touch: the 44px button sits 5px inside the pill on every side, never on its border
						<InputGroupAddon
							align="inline-end"
							className="self-end py-1 pr-1 pointer-coarse:mr-0! pointer-coarse:p-[5px]"
						>
							{button}
						</InputGroupAddon>
					) : (
						<InputGroupAddon
							align="block-end"
							className="justify-between gap-1 px-3 pb-2.5"
						>
							<div className="flex min-w-0 items-center gap-1 text-muted-foreground text-xs tabular-nums">
								{over ? (
									<span className="text-destructive">{count}</span>
								) : busy ? (
									<span className={HINT}>
										<Kbd>Esc</Kbd> to stop
									</span>
								) : (
									<span className={HINT}>
										<Kbd>Enter</Kbd> to send ·{" "}
										<Kbd>{apple ? "⇧" : "Shift"}</Kbd> <Kbd>Enter</Kbd> new line
									</span>
								)}
							</div>
							{button}
						</InputGroupAddon>
					)}
				</InputGroup>
			</form>
			{compact && over ? (
				<p className="mt-1.5 px-4 text-destructive text-xs tabular-nums">
					{count}
				</p>
			) : null}
		</>
	);
}

export { Composer, ComposerProvider, useComposer };
