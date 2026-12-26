import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The type scale of the base theme (theme.css @theme): without this, tailwind-merge reads `text-meta`
// as a colour and drops the size whenever a colour class follows it (`text-meta text-muted-foreground`).
const twMerge = extendTailwindMerge({
	extend: {
		theme: {
			text: ["figure", "title", "body", "meta", "caption", "page", "page-lg"],
		},
	},
});

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}
