// The common part of every write from a screen: busy while it runs, a toast (with Undo when the write
// can be taken back), the screens' data read again with the scroll kept, and an error said plainly,
// offline included.
//
//   const { run, busy } = useWrite();
//   await run(() => removeEntry({ data: { id } }), {
//     success: "Entry removed",
//     undo: () => restoreEntry({ data: { id } }),
//   });

import { pageScroller } from "@lifewright/ui/app-shell";
import { toast } from "@lifewright/ui/sonner";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { networkFailure } from "./reads";
import { endSessionIf } from "./states";

/** A message for a failed write: offline first, then the server's own words when short. */
export function errorText(e: unknown) {
	if (networkFailure(e))
		return "Offline. Nothing was saved. Try again when connected.";
	const m = e instanceof Error ? e.message : "";
	return m && m.length < 160 && !/fetch|network|json|undefined/i.test(m)
		? m
		: "That didn’t go through. Try again.";
}

/** How long a toast stays: one with Undo long enough to read it and reach Undo, a plain one briefly. */
const TOAST_UNDO_MS = 7000;
const TOAST_PLAIN_MS = 2500;

export type WriteOptions<T> = {
	/** the toast once done; none when the screen already shows the result where it happened */
	success?: string | ((r: T) => string);
	/** takes the write back: the toast gets an Undo button */
	undo?: (r: T) => Promise<unknown>;
	/** the toast after an undo */
	undone?: string;
};

export function useWrite() {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	/** Reads the screens' data again, keeping the page where it was (the router resets the scroller). */
	const reload = useCallback(async () => {
		const scroller = pageScroller();
		const top = scroller?.scrollTop ?? 0;
		await router.invalidate();
		if (scroller)
			requestAnimationFrame(() => {
				scroller.scrollTop = top;
			});
	}, [router]);

	/** Runs a write. Returns its result, or undefined when it failed (the toast already said why). */
	const run = useCallback(
		async <T>(
			write: () => Promise<T>,
			{ success, undo, undone = "Undone" }: WriteOptions<T> = {},
		): Promise<T | undefined> => {
			// a session that ended mid use goes to the door at once, with no toast to read first
			const failed = (e: unknown) => {
				if (!endSessionIf(e)) toast.error(errorText(e));
			};
			const takeBack = async (r: T) => {
				try {
					await undo?.(r);
					await reload();
					toast(undone, { duration: TOAST_PLAIN_MS });
				} catch (e) {
					failed(e);
				}
			};
			setBusy(true);
			try {
				const r = await write();
				if (success)
					toast.success(typeof success === "function" ? success(r) : success, {
						action: undo
							? { label: "Undo", onClick: () => void takeBack(r) }
							: undefined,
						duration: undo ? TOAST_UNDO_MS : TOAST_PLAIN_MS,
					});
				await reload();
				return r;
			} catch (e) {
				failed(e);
				return undefined;
			} finally {
				if (alive.current) setBusy(false);
			}
		},
		[reload],
	);
	return { run, busy };
}
