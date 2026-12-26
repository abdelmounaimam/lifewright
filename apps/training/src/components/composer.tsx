import { InputGroupAddon } from "@lifewright/ui/input-group";
import { Kbd } from "@lifewright/ui/kbd";
import { cn } from "@lifewright/ui/utils";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import {
	PromptInput,
	PromptInputBody,
	PromptInputFooter,
	PromptInputSubmit,
	PromptInputTextarea,
	PromptInputTools,
	usePromptInputController,
} from "#/components/ai-elements/prompt-input";
import { useIsApple } from "#/lib/humanize";

// Keyboard hints only where there is a keyboard and a mouse (not on tablets and phones).
const HINT = "hidden [@media(hover:hover)_and_(pointer:fine)]:inline";

const MAX = 4000;

export function Composer({
	busy,
	blocked,
	stopping,
	onSend,
	onStop,
	lastPrompt,
	placeholder,
	compact,
	className,
}: {
	busy: boolean;
	/** the message limit is reached: the draft stays, sending waits */
	blocked?: boolean;
	stopping: boolean;
	onSend: (text: string) => void;
	onStop: () => void;
	lastPrompt?: string;
	placeholder?: string;
	/** phones: a one-line pill with the send button inline, growing upward with the text */
	compact?: boolean;
	className?: string;
}) {
	const { textInput } = usePromptInputController();
	const apple = useIsApple();
	const value = textInput.value;
	const over = value.length > MAX;
	const empty = !value.trim();
	// when the current run started (for the Escape grace period below)
	const busySince = useRef(0);
	useEffect(() => {
		if (busy) busySince.current = Date.now();
	}, [busy]);

	const submit = (
		<PromptInputSubmit
			status={busy ? "streaming" : "ready"}
			onStop={onStop}
			disabled={stopping || (!busy && (empty || over || blocked))}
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
		</PromptInputSubmit>
	);

	return (
		<>
			<PromptInput
				className={cn(
					"composer shadow-[var(--shadow-composer)]",
					compact
						? "rounded-[1.5rem] *:data-[slot=input-group]:h-auto *:data-[slot=input-group]:items-end *:data-[slot=input-group]:rounded-[1.5rem]"
						: "rounded-2xl *:data-[slot=input-group]:rounded-2xl",
					className,
				)}
				onSubmit={(m) => {
					const text = m.text.trim();
					if (!text || busy || over || blocked) return;
					onSend(text);
				}}
			>
				<PromptInputBody>
					<PromptInputTextarea
						aria-label="Your question"
						placeholder={
							placeholder ??
							"Ask about training, nutrition, an exercise, a video…"
						}
						className={
							compact
								? "max-h-[30dvh] min-h-12 py-[13px] pr-1 pl-4 text-[16px] leading-[22px] pointer-coarse:min-h-[54px] pointer-coarse:py-4"
								: // 16px on touch screens: iPadOS zooms into a smaller field on focus
									"max-h-52 min-h-[3.25rem] border-t-[14px] border-t-transparent px-4 pt-0 focus-visible:border-t-transparent aria-invalid:border-t-transparent text-[16px] leading-relaxed sm:text-[15px] md:text-[15px] pointer-coarse:text-[16px]!"
						}
						onKeyDown={(e) => {
							if (e.key === "Escape" && busy) {
								e.preventDefault();
								// the first second of a run never stops it: Retry and Regenerate move focus here, and a
								// reflex Escape would throw the new run away
								if (Date.now() - busySince.current >= 1000) onStop();
							} else if (e.key === "ArrowUp" && !value && lastPrompt) {
								e.preventDefault();
								textInput.setInput(lastPrompt);
							}
						}}
					/>
				</PromptInputBody>
				{compact ? (
					// touch: the 44px button sits 5px inside the pill on every side, never on its border
					<InputGroupAddon
						align="inline-end"
						className="self-end py-1 pr-1 pointer-coarse:mr-0! pointer-coarse:p-[5px]"
					>
						{submit}
					</InputGroupAddon>
				) : (
					<PromptInputFooter className="px-3 pb-2.5">
						<PromptInputTools className="text-muted-foreground text-xs tabular-nums">
							{over ? (
								<span className="text-destructive">
									{value.length.toLocaleString()} / {MAX.toLocaleString()}{" "}
									characters
								</span>
							) : busy ? (
								<span className={HINT}>
									<Kbd>Esc</Kbd> to stop
								</span>
							) : (
								<span className={HINT}>
									<Kbd>Enter</Kbd> to send · <Kbd>{apple ? "⇧" : "Shift"}</Kbd>{" "}
									<Kbd>Enter</Kbd> new line
								</span>
							)}
						</PromptInputTools>
						{submit}
					</PromptInputFooter>
				)}
			</PromptInput>
			{compact && over ? (
				<p className="mt-1.5 px-4 text-destructive text-xs tabular-nums">
					{value.length.toLocaleString()} / {MAX.toLocaleString()} characters
				</p>
			) : null}
		</>
	);
}
