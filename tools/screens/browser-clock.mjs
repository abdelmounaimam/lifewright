// The browser side of clock.mjs: the page's Date (and Intl.DateTimeFormat's "now") starts at a chosen
// instant, frozen or running; nothing else is touched.
//
// Why not Playwright's page.clock (install, setFixedTime): it also fakes performance.now() and the
// requestAnimationFrame timestamps, and its fake time carries over from one page to the next, while the
// document timeline of the Web Animations API restarts at 0 with each page and is never faked. ui-sdk's
// drawer (ResponsiveSheet) starts its opening spring with `animation.startTime = performance.now() +
// 1000`, then sets it to the timestamp of the second frame: under page.clock both values are ahead of
// the document timeline by the time spent on earlier pages, so the sheet waits that long below the
// screen (about 1 s on the first page, then 7, 15, 22 s...) and its closing never finishes either.
// A person's browser has one clock for all three: the sheet is on screen in about 100 ms.
//
//   await setBrowserClock(page, "2026-06-01T10:00:00Z"); // running from that instant
//   await setBrowserClock(page, now, { frozen: true }); // always that instant (screenshots)
//
// Call it before the first navigation: it is an init script, run in every page and frame.

/**
 * @param {{ addInitScript: Function }} target a Playwright page or browser context
 * @param {string | Date} now
 * @param {{ frozen?: boolean }} [options]
 */
export async function setBrowserClock(target, now, { frozen = false } = {}) {
	const start = new Date(now).getTime();
	if (Number.isNaN(start)) throw new Error(`not a date: ${String(now)}`);
	await target.addInitScript(
		({ start, frozen }) => {
			const RealDate = Date;
			const RealIntl = Intl;
			const offset = start - RealDate.now();
			const current = () => (frozen ? start : RealDate.now() + offset);
			// a function, not a subclass: every date (one made before this script, one read back from
			// storage) keeps the same prototype, and `instanceof Date` holds for all of them
			function ShiftedDate(...args) {
				if (!new.target) return new RealDate(current()).toString();
				return args.length === 0
					? new RealDate(current())
					: new RealDate(...args);
			}
			ShiftedDate.prototype = RealDate.prototype;
			ShiftedDate.now = current;
			ShiftedDate.parse = (text) => RealDate.parse(text);
			ShiftedDate.UTC = (...parts) => RealDate.UTC(...parts);
			Object.defineProperty(RealDate.prototype, "constructor", {
				value: ShiftedDate,
				writable: true,
				configurable: true,
			});
			globalThis.Date = ShiftedDate;
			// a formatter's format() without a date formats "now"
			const RealFormat = RealIntl.DateTimeFormat;
			function DateTimeFormat(...args) {
				const real = new RealFormat(...args);
				// an untouched twin does the formatting
				const twin = new RealFormat(...args);
				// own properties over the prototype's: the formatter stays a real one
				Object.defineProperties(real, {
					format: { value: (date) => twin.format(date ?? current()) },
					formatToParts: {
						value: (date) => twin.formatToParts(date ?? current()),
					},
				});
				return real;
			}
			DateTimeFormat.prototype = RealFormat.prototype;
			DateTimeFormat.supportedLocalesOf = (locales, options) =>
				RealFormat.supportedLocalesOf(locales, options);
			Object.defineProperty(RealIntl, "DateTimeFormat", {
				value: DateTimeFormat,
				writable: true,
				configurable: true,
			});
		},
		{ start, frozen },
	);
}
