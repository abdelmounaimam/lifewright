// The screens follow the app's change stream: changes close together are read once, one that comes
// during a read is not lost, and a hidden page holds no connection.

import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { type LiveData, useLiveRefresh } from "./live-refresh";

class FakeSource extends EventTarget {
	static readonly CLOSED = 2;
	static open: FakeSource[] = [];
	readyState = 1;
	onerror: (() => void) | null = null;
	constructor(readonly url: string) {
		super();
		FakeSource.open.push(this);
	}
	close() {
		this.readyState = 2;
		FakeSource.open = FakeSource.open.filter((s) => s !== this);
	}
}
const change = () => FakeSource.open[0]?.dispatchEvent(new Event("change"));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
function show(state: "visible" | "hidden") {
	vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
	document.dispatchEvent(new Event("visibilitychange"));
}

async function open(live: LiveData) {
	const loader = vi.fn(() => "data");
	const root = createRootRoute({
		loader,
		component: function Screen() {
			useLiveRefresh(live);
			return <p>screen</p>;
		},
	});
	const router = createRouter({
		routeTree: root,
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	render(<RouterProvider router={router} />);
	await pass(50);
	expect(screen.getByText("screen")).toBeTruthy();
	loader.mockClear();
	return loader;
}

beforeEach(() => {
	vi.useFakeTimers();
	FakeSource.open = [];
	vi.stubGlobal("EventSource", FakeSource);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test("several changes at once are one read of the loaders", async () => {
	const loader = await open({ url: "/api/live" });
	expect(FakeSource.open.map((s) => s.url)).toEqual(["/api/live"]);
	change();
	change();
	change();
	await pass(200);
	expect(loader).toHaveBeenCalledTimes(1);
});

test("a change during a read is read after it", async () => {
	const done: (() => void)[] = [];
	const refresh = vi.fn(
		() => new Promise<void>((resolve) => done.push(resolve)),
	);
	const loader = await open({ url: "/api/live", refresh });
	change();
	await pass(100);
	expect(refresh).toHaveBeenCalledTimes(1);
	change();
	await pass(100);
	expect(refresh).toHaveBeenCalledTimes(1);
	done[0]?.();
	await pass(100);
	expect(refresh).toHaveBeenCalledTimes(2);
	// the app's own read stands in for the loaders
	expect(loader).not.toHaveBeenCalled();
});

test("hidden, no connection; back, a new one", async () => {
	await open({ url: "/api/live" });
	show("hidden");
	expect(FakeSource.open).toHaveLength(0);
	show("visible");
	expect(FakeSource.open).toHaveLength(1);
});

test("a refused stream is said, and tried again", async () => {
	const onRefused = vi.fn();
	await open({ url: "/api/live", onRefused });
	const [first] = FakeSource.open;
	if (first) {
		// a connection that is lost is the browser's to open again
		first.readyState = 0;
		first.onerror?.();
		expect(onRefused).not.toHaveBeenCalled();
		first.readyState = 2;
		first.onerror?.();
	}
	expect(onRefused).toHaveBeenCalledOnce();
	await pass(16_000);
	expect(FakeSource.open).toHaveLength(1);
	expect(FakeSource.open[0]).not.toBe(first);
});
