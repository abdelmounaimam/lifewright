// What the shell of this app adds to the frame's:
//
// - the dock: the rest timer and the "Resume" bar of the workout under way, above the tab bar on every
//   screen (the Coach included), so a rest keeps counting from tab to tab;
// - the Coach tab brings back the conversation left open during this visit;
// - a link to an element on a screen scrolls to it;
// - more screens loaded ahead for the gym's missing signal (a workout, an exercise, a conversation).

import type { SectionClick } from "@lifewright/ui/app-shell";
import { Link } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { PlayIcon } from "lucide-react";
import { useEffect } from "react";

import { dayPlan } from "#/gym/logic";
import { dayOfWorkout } from "#/gym/program";
import { activeWorkout, useBook } from "#/gym/store";
import { isCoachPath } from "#/lib/composer-focus";

import { lastCoachPath } from "./coach-nav";
import { useNow } from "./gym/live";
import { RestTimer } from "./gym/rest-timer";

/** The Coach tab, from another tab: back to the conversation left open (on the Coach, its home). */
export function useCoachReturn(): SectionClick {
	const router = useRouter();
	return (to, event) => {
		if (to !== "/coach" || isCoachPath(router.state.location.pathname)) return;
		const back = lastCoachPath();
		if (back === "/coach") return;
		event.preventDefault();
		void router.navigate({ href: back });
	};
}

/** A link to an element on a screen (`/plan#day-2`) scrolls to it once the screen is drawn. A hash that
 * names no element is a screen tab (`/progress#body`): the screen opens that tab itself. */
export function useHashScroll() {
	const hash = useRouterState({ select: (s) => s.location.hash });
	const path = useRouterState({ select: (s) => s.location.pathname });
	useEffect(() => {
		if (!hash) return;
		// after a frame: the shell puts a new screen at its top first
		const raf = requestAnimationFrame(() =>
			document.getElementById(hash)?.scrollIntoView(),
		);
		return () => cancelAnimationFrame(raf);
	}, [path, hash]);
}

/** Every screen's code, loaded once while online, so the service worker keeps it for the gym. */
export function usePreloadScreens() {
	const router = useRouter();
	useEffect(() => {
		const t = setTimeout(() => {
			void router.preloadRoute({ to: "/coach/new" }).catch(() => {});
			void router
				.preloadRoute({
					to: "/coach/c/$threadId",
					params: { threadId: "preload" },
				})
				.catch(() => {});
			void router
				.preloadRoute({ to: "/exercise/$name", params: { name: "Squat" } })
				.catch(() => {});
			void router
				.preloadRoute({ to: "/workout/$id", params: { id: "preload" } })
				.catch(() => {});
		}, 2500);
		return () => clearTimeout(t);
	}, [router]);
}

/** The workout under way: the rest timer, and a way back to the logger from the other screens. */
export function Dock() {
	const path = useRouterState({ select: (s) => s.location.pathname });
	// Today has its own Resume button, and the logger is the workout itself
	const bar = path !== "/" && !path.startsWith("/workout");
	return (
		// a landmark of its own, outside main and the navigation
		<aside
			aria-label="Workout"
			className="pointer-events-auto mx-auto flex w-full max-w-xl flex-col gap-2 px-4 pb-2 empty:hidden lg:pb-4"
		>
			<RestTimer />
			{/* the Coach needs the room: a one-line bar there */}
			{bar ? <ActiveBar slim={isCoachPath(path)} /> : null}
		</aside>
	);
}

function ActiveBar({ slim = false }: { slim?: boolean }) {
	const book = useBook();
	const w = activeWorkout(book);
	const now = useNow(30000);
	if (!w) return null;
	const done = w.entries.reduce(
		(n, e) => n + e.sets.filter((s) => s.done).length,
		0,
	);
	const total = w.entries.reduce((n, e) => n + e.sets.length, 0);
	return (
		<Link
			to="/workout/$id"
			params={{ id: w.id }}
			className={cn(
				"flex items-center gap-3 rounded-full bg-primary px-5 text-primary-foreground shadow-[var(--shadow-pop)]",
				slim ? "h-11" : "h-14",
			)}
		>
			<PlayIcon className="size-5 fill-current" aria-hidden="true" />
			<span
				className={cn(
					"flex min-w-0 flex-1 leading-tight",
					slim ? "flex-row items-baseline gap-2" : "flex-col",
				)}
			>
				<span className="font-semibold text-sm">
					Resume {(dayOfWorkout(w) ?? dayPlan(w.dayId)).name}
				</span>
				<span className="text-xs tabular-nums">
					{Math.max(1, Math.round((now - w.startedAt) / 60000))} min · {done}/
					{total} sets
				</span>
			</span>
		</Link>
	);
}
