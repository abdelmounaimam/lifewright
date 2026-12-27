// The parts of the frame a person touches: the door, the shell, a session that ends, a write and its
// undo, unsaved settings, a new version.

import { Toaster } from "@lifewright/ui/sonner";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ListIcon } from "lucide-react";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { AccessGate } from "../src/client/access-gate";
import { knownViewer, rememberViewer } from "../src/client/device";
import { AppFrame } from "../src/client/frame";
import { getViewer } from "../src/client/session";
import { endSessionIf } from "../src/client/states";
import { UpdatePrompt } from "../src/client/update-prompt";
import { useWrite } from "../src/client/write";
import { UnsavedProvider, useDraft } from "../src/settings/unsaved";
import { NOBODY, type Viewer } from "../src/viewer";

// its two sides, browser and server, are told apart by the build of an app, which there is none of here
vi.mock("../src/client/session", () => ({ getViewer: vi.fn() }));

const ALEX = { ...NOBODY, label: "alex", name: "Alex" };
const NAV = [
	{ to: "/", label: "Log", icon: ListIcon, description: "Your lines" },
];

/** The server, by "METHOD /path"; returns the bodies it was sent. */
function answer(routes: Record<string, () => Response>) {
	const sent: RequestInit["body"][] = [];
	vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
		sent.push(init.body);
		return (
			routes[`${init.method ?? "GET"} ${path}`]?.() ??
			new Response("{}", { status: 404 })
		);
	});
	return sent;
}
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	sessionStorage.clear();
	localStorage.clear();
	window.history.replaceState(null, "", "/");
});

/** An app of two screens and a door, with the toasts. */
async function app(home: React.ReactNode, wrap = (c: React.ReactNode) => c) {
	const root = createRootRoute({
		component: () => (
			<>
				<Outlet />
				<Toaster />
			</>
		),
	});
	const inside = createRoute({
		getParentRoute: () => root,
		id: "_app",
		component: () => wrap(<Outlet />),
	});
	const page = (path: string, component: () => React.ReactNode) =>
		createRoute({ getParentRoute: () => inside, path, component });
	const router = createRouter({
		routeTree: root.addChildren([
			inside.addChildren([
				page("/", () => home),
				page("/settings", () => <h1>Settings page</h1>),
			]),
			createRoute({
				getParentRoute: () => root,
				path: "/signin",
				component: () => <h1>The door</h1>,
			}),
		]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	await act(async () => {
		render(<RouterProvider router={router} />);
	});
	return router;
}

describe("the door", () => {
	test("a wrong code says why, the right one lets in", async () => {
		const user = userEvent.setup();
		let status = 401;
		const sent = answer({
			"POST /api/access": () =>
				Response.json({ error: "Wrong code." }, { status }),
		});
		const granted = vi.fn();
		render(<AccessGate onGranted={granted} />);
		const field = screen.getByLabelText("Access code");
		await user.type(field, "nope{Enter}");
		expect(await screen.findByText("Wrong code.")).toBeTruthy();
		expect(field.getAttribute("aria-invalid")).toBe("true");
		expect(granted).not.toHaveBeenCalled();
		status = 200;
		await user.click(screen.getByRole("button", { name: /Continue/ }));
		await waitFor(() => expect(granted).toHaveBeenCalledOnce());
		expect(sent[0]).toBe(JSON.stringify({ code: "nope" }));
	});

	test("it says where the data is, and never a server on their own computer", () => {
		const { rerender } = render(<AccessGate onGranted={() => {}} here />);
		expect(screen.getByText(/kept on this computer/)).toBeTruthy();
		rerender(<AccessGate onGranted={() => {}} />);
		expect(screen.getByText(/kept on the server of its owner/)).toBeTruthy();
	});

	test("an invite link signs in by itself and leaves the address", async () => {
		answer({ "POST /api/access": () => Response.json({ ok: true }) });
		window.history.replaceState(null, "", "/signin?invite=abc&redirect=%2F");
		const granted = vi.fn();
		render(
			<AccessGate onGranted={granted} google={{ href: "/api/auth/google" }} />,
		);
		await waitFor(() => expect(granted).toHaveBeenCalledOnce());
		expect(window.location.search).toBe("?redirect=%2F");
		expect(
			screen.getByRole("link", { name: /Google/ }).getAttribute("href"),
		).toBe("/api/auth/google");
	});
});

describe("the shell", () => {
	const shell = (children: React.ReactNode) => (
		<AppFrame viewer={ALEX} nav={NAV}>
			{children}
		</AppFrame>
	);

	test("the app's sections, then Settings from the frame", async () => {
		await app(<h1>My log</h1>, shell);
		expect(screen.getByRole("heading", { name: "My log" })).toBeTruthy();
		const links = screen
			.getAllByRole("link")
			.map((a) => a.getAttribute("href"));
		expect(links).toContain("/");
		expect(links).toContain("/settings");
		// the device now belongs to the person signed in
		await waitFor(() =>
			expect(localStorage.getItem("example:owner:v1")).toBe("alex"),
		);
	});

	test("a page that the browser kept in its memory starts over", async () => {
		const reload = vi.fn();
		const { href, origin, pathname } = window.location;
		vi.stubGlobal("location", { href, origin, pathname, reload });
		await app(<h1>Log</h1>, (c) => (
			<AppFrame nav={NAV} viewer={ALEX}>
				{c}
			</AppFrame>
		));
		const shown = (persisted: boolean) =>
			window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted }));
		shown(false);
		expect(reload).not.toHaveBeenCalled();
		shown(true);
		expect(reload).toHaveBeenCalledOnce();
		expect(document.documentElement.style.visibility).toBe("hidden");
		document.documentElement.style.visibility = "";
	});

	test("a session that ends goes to the door and is forgotten", async () => {
		rememberViewer(ALEX);
		const router = await app(<h1>My log</h1>, shell);
		const ended = Object.assign(new Error("Sign in again."), {
			name: "SignedOut",
		});
		await act(async () => {
			expect(endSessionIf(ended)).toBe(true);
		});
		expect(await screen.findByText("The door")).toBeTruthy();
		expect(router.state.location.search).toEqual({ redirect: "/" });
		expect(knownViewer()).toBe(null);
	});
});

describe("a session ended elsewhere, on an app left open", () => {
	const sources: { readyState: number; onerror: (() => void) | null }[] = [];
	/** The server refuses the live stream: signed out, or it is starting again. */
	async function refused(viewer: () => Promise<Viewer | null>) {
		vi.mocked(getViewer).mockImplementation(viewer);
		class Source extends EventTarget {
			static readonly CLOSED = 2;
			readyState = 1;
			onerror: (() => void) | null = null;
			constructor() {
				super();
				sources.push(this);
			}
			close() {
				this.readyState = 2;
			}
		}
		vi.stubGlobal("EventSource", Source);
		const router = await app(<h1>My log</h1>, (c) => (
			<AppFrame viewer={ALEX} nav={NAV}>
				{c}
			</AppFrame>
		));
		const source = sources.at(-1);
		await act(async () => {
			if (source) source.readyState = 2;
			source?.onerror?.();
		});
		return router;
	}

	test("it goes to the door without a tap", async () => {
		await refused(async () => null);
		expect(await screen.findByText("The door")).toBeTruthy();
		expect(knownViewer()).toBe(null);
	});

	test("a server that starts again, or a person still signed in, closes nothing", async () => {
		for (const viewer of [
			() => Promise.reject(new Error("access 503")),
			async () => ALEX,
		]) {
			const router = await refused(viewer);
			await new Promise((done) => setTimeout(done, 50));
			expect(router.state.location.pathname).toBe("/");
		}
	});
});

describe("a write", () => {
	function Remove({
		write,
		undo,
	}: Record<"write" | "undo", () => Promise<unknown>>) {
		const { run, busy } = useWrite();
		return (
			<button
				type="button"
				disabled={busy}
				onClick={() => void run(write, { success: "Removed", undo })}
			>
				Remove
			</button>
		);
	}

	test("says it is done, and Undo takes it back", async () => {
		const user = userEvent.setup();
		const undo = vi.fn(async () => {});
		await app(<Remove write={async () => {}} undo={undo} />);
		await user.click(screen.getByRole("button", { name: "Remove" }));
		await user.click(await screen.findByRole("button", { name: "Undo" }));
		expect(undo).toHaveBeenCalledOnce();
		expect(await screen.findByText("Undone")).toBeTruthy();
	});

	test("without a signal, says nothing was saved", async () => {
		const user = userEvent.setup();
		const lost = async () => {
			throw new TypeError("Failed to fetch");
		};
		await app(<Remove write={lost} undo={lost} />);
		await user.click(screen.getByRole("button", { name: "Remove" }));
		expect(await screen.findByText(/Offline\. Nothing was saved/)).toBeTruthy();
	});
});

test("unsaved settings: one bar to save them, a question before leaving", async () => {
	const user = userEvent.setup();
	const saved = vi.fn();
	function Form() {
		const [value, setValue] = useState("");
		useDraft("goal", {
			tab: "log",
			label: "Lines a day",
			dirty: value !== "",
			busy: false,
			save: () => {
				saved(value);
				setValue("");
				return true;
			},
			discard: () => setValue(""),
		});
		return (
			<input
				aria-label="Goal"
				value={value}
				onChange={(e) => setValue(e.target.value)}
			/>
		);
	}
	const router = await app(
		<UnsavedProvider onShowTab={() => {}}>
			<Form />
		</UnsavedProvider>,
	);
	const bar = () => screen.queryByRole("region", { name: "Unsaved changes" });
	expect(bar()).toBe(null);
	await user.type(screen.getByLabelText("Goal"), "4");
	await user.click(
		within(bar() as HTMLElement).getByRole("button", { name: "Save changes" }),
	);
	expect(saved).toHaveBeenCalledWith("4");
	expect(bar()).toBe(null);

	await user.type(screen.getByLabelText("Goal"), "5");
	act(() => void router.navigate({ to: "/settings" }));
	await user.click(await screen.findByRole("button", { name: "Keep editing" }));
	expect(router.state.location.pathname).toBe("/");
	act(() => void router.navigate({ to: "/settings" }));
	const ask = await screen.findByRole("alertdialog");
	await user.click(within(ask).getByRole("button", { name: "Discard" }));
	expect(await screen.findByText("Settings page")).toBeTruthy();
	expect(saved).toHaveBeenCalledOnce();
});

test("a new version is offered, and Later puts it off for this visit", async () => {
	vi.stubEnv("DEV", false);
	const user = userEvent.setup();
	answer({
		"GET /api/version": () => Response.json({ id: "next", builtAt: 2 }),
	});
	await app(<UpdatePrompt />);
	expect(await screen.findByText("New version available")).toBeTruthy();
	await user.click(screen.getByRole("button", { name: "Later" }));
	await waitFor(() =>
		expect(screen.queryByText("New version available")).toBe(null),
	);
	expect(sessionStorage.getItem("example:update-later")).toBe("next");
});
