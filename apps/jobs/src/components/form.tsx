// What the forms of this app need beside the fields of the package.

import { Button } from "@lifewright/ui/button";

/** Words that fill a field with one tap. */
export function Suggestions({
	words,
	value,
	onPick,
	label,
}: {
	words: readonly string[];
	value: string;
	onPick: (words: string) => void;
	label: string;
}) {
	return (
		<div role="group" aria-label={label} className="flex flex-wrap gap-2">
			{words.map((w) => (
				<Button
					key={w}
					type="button"
					size="sm"
					variant={value === w ? "default" : "outline"}
					aria-pressed={value === w}
					onClick={() => onPick(value === w ? "" : w)}
				>
					{w}
				</Button>
			))}
		</div>
	);
}

/** One line of a list for each line typed, once each. */
export const linesOf = (text: string): string[] => [
	...new Set(
		text
			.split("\n")
			.map((l) => l.trim())
			.filter(Boolean),
	),
];
