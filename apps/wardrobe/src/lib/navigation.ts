import { useNavigate, type NavigateOptions } from "@tanstack/react-router";

const reducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Tab navigation with a View Transition when the browser has it (Safari 18+, Chrome 111+):
 * the page cross-fades while the tab bar stays put. Plain navigation otherwise, or with reduced motion.
 */
export function useTabNavigate() {
	const navigate = useNavigate();
	return (options: NavigateOptions) =>
		navigate({ ...options, viewTransition: !reducedMotion() });
}

/** Lets cmd/ctrl/middle clicks open a new tab as usual. */
export const isPlainClick = (e: React.MouseEvent) =>
	e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
