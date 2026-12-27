import { Anchor } from "@lifewright/ui/link";

import module from "../../module.json" with { type: "json" };

const FOR = { pictures: "pictures", stylist: "the stylist" } as const;

/**
 * How to turn on what needs a key of the person's own. First what they can do, which is to ask their assistant; then
 * what the key gives and costs, in the words of module.json; the command last, for who prefers it.
 */
export function KeyHowTo({ need }: { need: "pictures" | "stylist" }) {
	const n = module.needs.find((x) => x.id === need);
	if (!n) return null;
	return (
		<div className="flex flex-col gap-3">
			<p className="font-medium text-pretty">
				Ask your assistant: “Add the key for {FOR[need]} to {module.name}”. It
				opens a page on your computer where you paste the key.
			</p>
			<p className="text-muted-foreground">{n.why}</p>
			<p className="text-muted-foreground">
				{n.cost}. The page says how to get the key, or see{" "}
				<Anchor
					href={n.url}
					target="_blank"
					rel="noreferrer"
					className="text-foreground underline underline-offset-4"
				>
					where it comes from
				</Anchor>
				. Never paste a key in a conversation.
			</p>
			<p className="text-xs text-muted-foreground">
				The same by yourself, on your computer:{" "}
				<code className="bg-muted px-1 py-0.5 whitespace-nowrap">
					pnpm lw keys {module.id}
				</code>
			</p>
		</div>
	);
}
