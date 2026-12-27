import { useWrite } from "@lifewright/app/screen";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { useState } from "react";

import type { StylistMessage } from "#/lib/contract";
import { rateAnswer } from "#/stylist/stylist.functions";

const THUMB =
	"flex size-9 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground aria-pressed:text-foreground pointer-coarse:size-11";

/** Thumbs under an answer: the stylist reads them for the next ones. The same thumb again takes it back. */
export function MessageFeedback({ message }: { message: StylistMessage }) {
	const { run } = useWrite();
	const [shown, setShown] = useState(message.feedback);
	const rate = (rating: "up" | "down") => {
		const next = shown === rating ? null : rating;
		setShown(next);
		void run(() =>
			rateAnswer({ data: { id: message.id, rating: next } }).then(() => true),
		).then((done) => !done && setShown(shown));
	};
	return (
		<div className="flex items-center gap-0.5">
			<Toggle
				aria-label="Good answer"
				pressed={shown === "up"}
				onPressedChange={() => rate("up")}
				className={THUMB}
			>
				<ThumbsUpIcon
					className={cn("size-4", shown === "up" && "fill-current")}
					strokeWidth={1.5}
				/>
			</Toggle>
			<Toggle
				aria-label="Bad answer"
				pressed={shown === "down"}
				onPressedChange={() => rate("down")}
				className={THUMB}
			>
				<ThumbsDownIcon
					className={cn("size-4", shown === "down" && "fill-current")}
					strokeWidth={1.5}
				/>
			</Toggle>
		</div>
	);
}
