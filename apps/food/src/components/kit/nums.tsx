// Tabular figures for the numbers inside running text, proportional ones for its words (src/lib/nums.ts).

import { Children, isValidElement, type ReactNode } from "react";

import { numberRuns } from "#/lib/nums";

/** The node with every number of its strings in a tabular span; elements are kept as they are. */
export function nums(node: ReactNode): ReactNode {
	if (typeof node === "number") return nums(String(node));
	if (typeof node === "string") {
		const parts = numberRuns(node);
		if (!parts.some((p) => p.number)) return node;
		return parts.map((p, i) =>
			p.number ? (
				// parts of a fixed string
				<span key={i} className="tabular-nums">
					{p.text}
				</span>
			) : (
				p.text
			),
		);
	}
	// Children.map keys what it returns (arrays flattened), so mixed children keep stable keys
	if (Array.isArray(node))
		return Children.map(node, (c) => (isValidElement(c) ? c : nums(c)));
	return node;
}

/** Running text whose numbers line up: `<Nums>Target {fmtKcal(t)}</Nums>`. */
export function Nums({ children }: { children?: ReactNode }) {
	return <>{nums(children)}</>;
}
