import { Composer } from "@lifewright/ui/composer";

import { AnswerCost } from "#/components/stylist/answer-cost";
import { STYLIST_LIMITS } from "#/lib/contract";

/**
 * The message box of the stylist, inside a ComposerProvider: one line that grows, the send button inside it, what an
 * answer costs under it. While the stylist answers the button stops it.
 */
export function MessageBox({
	onSend,
	onStop,
	running = false,
	stopping,
	blocked,
	placeholder = "Ask the stylist",
}: {
	onSend: (text: string) => void;
	onStop?: () => void;
	running?: boolean;
	stopping?: boolean;
	blocked?: boolean;
	placeholder?: string;
}) {
	return (
		<div className="flex w-full min-w-0 flex-col gap-1.5">
			<Composer
				compact
				label="Message to the stylist"
				placeholder={placeholder}
				max={STYLIST_LIMITS.messageChars}
				busy={running}
				blocked={blocked}
				stopping={stopping}
				onSend={onSend}
				onStop={() => onStop?.()}
				className="bg-card"
			/>
			<AnswerCost className="px-1 text-center" />
		</div>
	);
}
