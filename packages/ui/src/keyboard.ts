// The on-screen keyboard, for the shell's `kb:` variant: an app that uses AppShell starts it once,
// `useEffect(watchKeyboard, [])` in its root.
//
// iOS Safari (and the home-screen app) keeps the layout viewport when the keyboard opens: only the visual viewport shrinks, so a full-height fixed screen stays under the
// keyboard and the page pans to show the field. Chrome Android resizes the layout instead
// (interactive-widget=resizes-content). Both are read the same way here: the visible box, in layout
// coordinates, goes to two CSS variables on <html> (--vv-top, --vv-h), and data-keyboard is set while a
// text field has focus on a touch screen and the visible box is shorter than the screen. Screens hide
// their tab bar and size themselves to the visible box while it is set (the `kb:` variant). Once the
// box has shrunk, the focused field is scrolled back into it: in a long sheet the sheet's
// body gets shorter under the field, which would otherwise end up behind the keyboard.
//
// Nothing moves while a finger is down: pressing a sheet's Save takes the focus from the field, and a
// sheet that changed height between the press and the release would lose the tap.

const NOT_TYPED = new Set([
	"button",
	"checkbox",
	"color",
	"file",
	"hidden",
	"image",
	"radio",
	"range",
	"reset",
	"submit",
]);

function typing(el: Element | null) {
	if (!(el instanceof HTMLElement)) return false;
	if (el.isContentEditable) return true;
	if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
	if (el instanceof HTMLInputElement)
		return !el.readOnly && !el.disabled && !NOT_TYPED.has(el.type);
	return false;
}

/** One reading of the screen, everything in CSS pixels. */
export type Reading = {
	/** layout width: it does not move with the keyboard, only on rotation */
	width: number;
	/** visible height (visualViewport.height) */
	height: number;
	/** pinch zoom (visualViewport.scale) */
	scale: number;
	/** layout height (innerHeight): iOS keeps it full under the keyboard, Android shrinks it */
	layoutHeight: number;
	/** the screen's two sides (screen.width and screen.height, in any order) */
	screen: readonly [number, number];
	/** a text field has focus on a touch screen */
	focused: boolean;
	/** milliseconds since that focus came */
	sinceFocus: number;
};

/** A keyboard is 250px or more, the Safari toolbars about 130px: 150px tells them apart. */
export const KEYBOARD_MIN = 150;
/** Room for the status bar and browser toolbars when the screen size seeds the baseline. */
const CHROME_ALLOWANCE = 100;
/** iOS reports the new size only once the keyboard is up: hide the tab bar first, so the page jumps once. */
const COMING_MS = 1000;

/**
 * Is the keyboard up? `baselines` keeps the tallest height seen per layout width (portrait and
 * landscape each keep theirs, so a rotation back does not start over). The screen size seeds it, so a
 * first reading taken with the keyboard already up still finds it shrunk.
 */
export function keyboardOpen(
	baselines: Map<number, number>,
	r: Reading,
): boolean {
	const [a, b] = r.screen;
	const short = Math.min(a, b);
	const long = Math.max(a, b);
	// a full-screen app: the width is one side of the screen and names the orientation. A window
	// narrower than the screen (a desktop, a split iPad) has no screen height to go by
	const near = (x: number) => Math.abs(r.width - x) <= 1;
	const screenHeight = near(short) ? long : near(long) ? short : 0;
	const seen = Math.max(r.height * r.scale, r.layoutHeight);
	const base = Math.max(
		baselines.get(r.width) ?? 0,
		seen,
		screenHeight > 0 ? screenHeight - CHROME_ALLOWANCE : 0,
	);
	baselines.set(r.width, base);
	if (!r.focused || r.scale >= 1.05) return false;
	const shrunk = r.height * r.scale < base - KEYBOARD_MIN;
	return shrunk || r.sinceFocus < COMING_MS;
}

let stop: (() => void) | undefined;

/** Starts watching (once); returns the cleanup, so an effect or a hot reload does not stack listeners. */
export function watchKeyboard() {
	if (stop || typeof window === "undefined") return stop;
	const html = document.documentElement;
	const vv = window.visualViewport;
	const touch = window.matchMedia("(pointer: coarse)");
	const baselines = new Map<number, number>();
	let focusedAt = 0;
	let open = false;
	let pressed = false;
	let top = "";
	let height = "";
	let timer: ReturnType<typeof setTimeout> | undefined;

	// after the layout has followed the new box (the `kb:` sizes apply on the next frame)
	const reveal = () =>
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				const el = document.activeElement;
				if (open && typing(el)) el?.scrollIntoView({ block: "nearest" });
			}),
		);

	const update = () => {
		const h = vv ? vv.height : window.innerHeight;
		const nextTop = `${Math.round(vv ? vv.offsetTop : 0)}px`;
		const nextHeight = `${Math.round(h)}px`;
		// written only when they change: visualViewport scroll fires on every frame of a pan
		if (nextTop !== top) {
			top = nextTop;
			html.style.setProperty("--vv-top", top);
		}
		const resized = nextHeight !== height;
		if (resized) {
			height = nextHeight;
			html.style.setProperty("--vv-h", height);
		}
		const next = keyboardOpen(baselines, {
			width: window.innerWidth,
			height: h,
			scale: vv ? vv.scale : 1,
			layoutHeight: window.innerHeight,
			screen: [window.screen.width, window.screen.height],
			focused: touch.matches && typing(document.activeElement),
			sinceFocus: Date.now() - focusedAt,
		});
		if (next === open) {
			// iOS reports the shorter box only once the keyboard is up, after data-keyboard was set
			if (open && resized) reveal();
			return;
		}
		// the release reads the screen again
		if (!next && pressed) return;
		open = next;
		if (open) {
			html.dataset.keyboard = "";
			reveal();
		} else {
			delete html.dataset.keyboard;
			// iOS can leave the document scrolled after the keyboard goes: every screen scrolls inside
			// its own box, so the document belongs at the top
			if (window.scrollY) window.scrollTo(0, 0);
		}
	};
	const onFocusIn = () => {
		focusedAt = Date.now();
		// on a phone the press comes after the finger left: it moves the focus to Save, and the click is
		// aimed right after it. What closes the keyboard waits for the next frame
		if (typing(document.activeElement)) update();
		else requestAnimationFrame(update);
		clearTimeout(timer);
		// no keyboard came (a hardware keyboard, or it was dismissed): show the tab bar again
		timer = setTimeout(update, COMING_MS + 50);
	};
	// focus moving from one field to the next leaves no gap
	const onFocusOut = () => requestAnimationFrame(update);
	const onPress = () => {
		pressed = true;
	};
	// after the click, which comes right behind the release
	const onRelease = () => {
		pressed = false;
		requestAnimationFrame(update);
	};

	vv?.addEventListener("resize", update);
	vv?.addEventListener("scroll", update);
	window.addEventListener("resize", update);
	document.addEventListener("focusin", onFocusIn);
	document.addEventListener("focusout", onFocusOut);
	document.addEventListener("pointerdown", onPress, true);
	document.addEventListener("pointerup", onRelease, true);
	document.addEventListener("pointercancel", onRelease, true);
	update();

	stop = () => {
		vv?.removeEventListener("resize", update);
		vv?.removeEventListener("scroll", update);
		window.removeEventListener("resize", update);
		document.removeEventListener("focusin", onFocusIn);
		document.removeEventListener("focusout", onFocusOut);
		document.removeEventListener("pointerdown", onPress, true);
		document.removeEventListener("pointerup", onRelease, true);
		document.removeEventListener("pointercancel", onRelease, true);
		clearTimeout(timer);
		delete html.dataset.keyboard;
		stop = undefined;
	};
	return stop;
}
