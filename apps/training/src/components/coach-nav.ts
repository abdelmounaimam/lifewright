import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { useCoach } from "#/lib/coach";
import {
	focusRequests,
	isChatPath,
	isCoachPath,
	leftThread,
} from "#/lib/composer-focus";
import { visitKey } from "#/lib/device-owner";

// Coach navigation state shared by the home, the chat screens and the tab bar: the last Coach screen
// (the Coach tab returns to it), whether a conversation was opened from the home (its back button then
// goes back in history), the conversation just left (its row on the home takes focus), and a request to
// focus the composer of the next chat screen.

/** Where the Coach writes its current location (a conversation, a new chat) for this visit. */
const COACH_PATH_KEY = visitKey("coach-path");

/** The last Coach location of this visit, so the Coach tab brings the open conversation back. */
export function lastCoachPath(): string {
	try {
		const p = sessionStorage.getItem(COACH_PATH_KEY);
		if (p?.startsWith("/coach")) return p;
	} catch {}
	return "/coach";
}

let prev: string | null = null;
let fromHome = false;
let returnTo: string | null = null;

/** Called whenever a Coach screen shows: the Coach tab of the bar returns to it (`lastCoachPath`). */
export function seenCoachPath(path: string) {
	// the router moves on before the Coach unmounts: the next tab's path is not a Coach screen
	if (!isCoachPath(path)) return;
	try {
		sessionStorage.setItem(COACH_PATH_KEY, path);
	} catch {}
	if (path === prev) return;
	// the navigation landed on a screen without a composer: nobody takes the focus request
	if (!isChatPath(path)) cancelComposerFocus();
	returnTo = leftThread(prev, path);
	// the first message turns /coach/new into /coach/c/<id> in place: the way back stays the same
	const promoted = prev === "/coach/new" && path.startsWith("/coach/c/");
	if (!promoted) fromHome = prev === "/coach" && path !== "/coach";
	prev = path;
}

/** The Coach was left for another tab: coming back starts a new trail. */
export function leftCoach() {
	prev = null;
	fromHome = false;
	returnTo = null;
	cancelComposerFocus();
}

/** The chat screen sits right after the home in history, so Back can pop it. */
export const openedFromHome = () => fromHome;

/** Once, for the home: the conversation it was reached from by Back, if any. */
export function takeReturnThread() {
	const id = returnTo;
	returnTo = null;
	return id;
}

const focus = focusRequests();
let proxy: HTMLInputElement | null = null;
let proxyTimer: ReturnType<typeof setTimeout> | undefined;

const coarse = () => window.matchMedia("(pointer: coarse)").matches;

/** The composer's text field. */
export const COMPOSER = 'textarea[aria-label="Your question"]';

/** The focus was dropped: nothing focused, or the focused element left the page with its screen. */
export function focusDropped() {
	const a = document.activeElement;
	return !a || a === document.body || !a.isConnected;
}

/** The title of the screen on show (headers give it tabIndex -1). */
export function focusScreenTitle() {
	document
		.querySelector<HTMLElement>("main h1")
		?.focus({ preventScroll: true });
}

/**
 * Ask the next chat screen to focus its composer. Call it inside the tap: iOS only opens the keyboard
 * for a focus made during the gesture. A composer already on screen (New chat inside a conversation)
 * takes the focus at once; otherwise a stand-in field holds it until the composer mounts.
 */
export function requestComposerFocus() {
	focus.request();
	if (typeof window === "undefined" || !coarse()) return;
	dropFocusProxy();
	const composer = document.querySelector<HTMLTextAreaElement>(COMPOSER);
	composer?.focus({ preventScroll: true });
	if (composer && document.activeElement === composer) return;
	const el = document.createElement("input");
	// it stands in for the composer, and is named like it for screen readers
	el.setAttribute("aria-label", "Your question");
	el.tabIndex = -1;
	el.style.cssText =
		"position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;pointer-events:none";
	document.body.append(el);
	el.focus({ preventScroll: true });
	proxy = el;
	// nothing took the focus over (the navigation failed or went elsewhere): the request goes too
	proxyTimer = setTimeout(cancelComposerFocus, 3000);
}

/** True once after `requestComposerFocus`, for the screen that owns the composer. */
export const takeComposerFocus = () => focus.take();

/** No chat screen will take the request: drop it, and the stand-in. */
export function cancelComposerFocus() {
	focus.clear();
	dropFocusProxy();
}

/** The stand-in goes; if it still had the focus, the screen's title takes it. */
export function dropFocusProxy() {
	clearTimeout(proxyTimer);
	const el = proxy;
	if (!el) return;
	proxy = null;
	const had = document.activeElement === el;
	el.remove();
	if (had) focusScreenTitle();
}

/**
 * Focus the composer; on touch screens only when asked (it pops the keyboard over the page). False
 * when it did not.
 */
export function focusComposer(force = false) {
	if (!force && coarse()) return false;
	const el = document.querySelector<HTMLTextAreaElement>(COMPOSER);
	if (!el) return false;
	el.focus({ preventScroll: true });
	dropFocusProxy();
	return true;
}

/**
 * The Coach's shortcuts, on every Coach screen: Ctrl/Cmd+Shift+O starts a new chat, "/" goes to the
 * composer (a new chat's, from the home).
 */
export function useCoachShortcuts() {
	const navigate = useNavigate();
	const { chat } = useCoach();
	useEffect(() => {
		if (!chat) return;
		const onKey = (e: KeyboardEvent) => {
			const mod = e.metaKey || e.ctrlKey;
			const typing =
				e.target instanceof HTMLElement &&
				e.target.closest("input,textarea,[contenteditable]");
			const newChat = mod && e.shiftKey && e.key.toLowerCase() === "o";
			if (!newChat && (e.key !== "/" || typing || mod)) return;
			e.preventDefault();
			if (!newChat && document.querySelector(COMPOSER)) {
				focusComposer(true);
				return;
			}
			requestComposerFocus();
			// already on a new chat, no screen change takes the request: take it here
			void navigate({ to: "/coach/new" }).then(() =>
				requestAnimationFrame(() => {
					if (takeComposerFocus()) focusComposer(true);
				}),
			);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [chat, navigate]);
}
