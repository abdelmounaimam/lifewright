import { act, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vite-plus/test";

import { useLast, useMedia } from "./hooks";

test("the last thing shown stays while there is nothing", () => {
	const { result, rerender } = renderHook(
		({ v }: { v: string | null }) => useLast(v),
		{ initialProps: { v: null as string | null } },
	);
	expect(result.current).toBeNull();
	rerender({ v: "one" });
	rerender({ v: null });
	expect(result.current).toBe("one");
	rerender({ v: "two" });
	expect(result.current).toBe("two");
});

test("a media query follows the window", () => {
	let matches = false;
	let change = () => {};
	const spy = vi.spyOn(window, "matchMedia").mockImplementation(
		(media) =>
			({
				media,
				get matches() {
					return matches;
				},
				addEventListener: (_: string, on: () => void) => {
					change = on;
				},
				removeEventListener() {},
			}) as unknown as MediaQueryList,
	);
	const { result } = renderHook(() => useMedia("(min-width: 80rem)"));
	expect(result.current).toBe(false);
	act(() => {
		matches = true;
		change();
	});
	expect(result.current).toBe(true);
	spy.mockRestore();
});
