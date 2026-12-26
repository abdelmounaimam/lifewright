// A read inside a sheet: what it answered stays while the sheet leaves, a late answer to an old question
// is dropped, and a failure can be asked again.

import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vite-plus/test";

import { ReadError, useRead } from "../src/client/read";

type Props = { id: string | null; version?: number };

/** Reads that answer when they are told to. */
function asked() {
	const waiting: {
		id: string;
		answer: (v: string) => void;
		fail: () => void;
	}[] = [];
	const read = vi.fn(
		(id: string) =>
			new Promise<string>((answer, fail) =>
				waiting.push({ id, answer, fail: () => fail(new Error("No")) }),
			),
	);
	return { read, waiting };
}

test("keeps the answer when nothing is asked, and drops a late one", async () => {
	const { read, waiting } = asked();
	const { result, rerender } = renderHook(
		(p: Props) => useRead(p.id, read, p.version),
		{ initialProps: { id: null } as Props },
	);
	expect(result.current.loading).toBe(false);

	rerender({ id: "a" });
	expect(result.current.loading).toBe(true);
	rerender({ id: "b" });
	await act(async () => waiting[0]?.answer("late"));
	expect(result.current.value).toBeUndefined();
	await act(async () => waiting[1]?.answer("b is here"));
	expect(result.current).toMatchObject({ value: "b is here", loading: false });

	rerender({ id: null });
	expect(result.current.value).toBe("b is here");
	rerender({ id: "c" });
	expect(result.current.value).toBeUndefined();
});

test("a new version asks again without a gap, and a failure keeps what was read", async () => {
	const { read, waiting } = asked();
	const { result, rerender } = renderHook(
		(p: Props) => useRead(p.id, read, p.version),
		{ initialProps: { id: "a", version: 1 } as Props },
	);
	await act(async () => waiting[0]?.answer("one"));
	rerender({ id: "a", version: 2 });
	expect(result.current).toMatchObject({ value: "one", loading: false });
	await act(async () => waiting[1]?.fail());
	expect(result.current.value).toBe("one");
	expect(result.current.error).toBeTruthy();
	act(() => result.current.retry());
	expect(result.current.error).toBeUndefined();
	await act(async () => waiting[2]?.answer("two"));
	expect(result.current.value).toBe("two");
});

test("what is known already shows until the read answers", async () => {
	const { read, waiting } = asked();
	const { result } = renderHook(() => useRead("a", read));
	act(() => result.current.set("before"));
	expect(result.current).toMatchObject({ value: "before", loading: false });
	await act(async () => waiting[0]?.answer("after"));
	expect(result.current.value).toBe("after");
});

test("a failed read never says that something was not saved", async () => {
	const onRetry = vi.fn();
	const { rerender } = render(
		<ReadError error={new TypeError("Failed to fetch")} onRetry={onRetry} />,
	);
	expect(screen.getByRole("alert").textContent).toContain("Offline");
	rerender(<ReadError error={new Error("Gone for good.")} onRetry={onRetry} />);
	expect(screen.getByRole("alert").textContent).toContain("Gone for good.");
	await userEvent.click(screen.getByRole("button", { name: "Try again" }));
	expect(onRetry).toHaveBeenCalledTimes(1);
});
