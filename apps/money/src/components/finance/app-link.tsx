// A link to an in-app href given as a string ("/transactions?toReview=1"), as nudges and push payloads
// carry them: a real <a> (middle click, long press, screen readers) that navigates without a reload.
// `state` rides along as history state, like <Link state>: a cross tab link passes `{ from: "Today" }`
// so the screen it lands on shows "‹ Today" (see shell/page-header.tsx).

import { Anchor } from "@lifewright/ui/link";
import { type HistoryState, useRouter } from "@tanstack/react-router";

export function AppLink({
	href,
	className,
	children,
	onNavigate,
	state,
	...rest
}: Omit<React.ComponentProps<"a">, "href"> & {
	href: string;
	onNavigate?: () => void;
	state?: HistoryState;
}) {
	const router = useRouter();
	return (
		<Anchor
			{...rest}
			href={href}
			className={className}
			onClick={(e) => {
				if (
					e.defaultPrevented ||
					e.button !== 0 ||
					e.metaKey ||
					e.ctrlKey ||
					e.shiftKey ||
					e.altKey
				)
					return;
				if (!href.startsWith("/")) return;
				e.preventDefault();
				onNavigate?.();
				router.history.push(href, state);
			}}
		>
			{children}
		</Anchor>
	);
}
