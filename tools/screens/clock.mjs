// A server clock that starts at a chosen instant, so two runs of the same app print the same dates and
// the same "3 h ago". Preloaded into Node, it shifts Date by a fixed offset; time still passes.
//   SCREENS_NOW=2026-06-01T10:00:00Z node --import ./tools/screens/clock.mjs .output/server/index.mjs
// Also for the build, when the app bakes the build time into the page (NODE_OPTIONS="--import …").
// Without SCREENS_NOW it does nothing.

const now = process.env.SCREENS_NOW;
if (now) {
	const start = Date.parse(now);
	if (Number.isNaN(start)) throw new Error(`SCREENS_NOW is not a date: ${now}`);
	const RealDate = Date;
	const offset = start - RealDate.now();
	class ShiftedDate extends RealDate {
		constructor(...args) {
			if (args.length === 0) super(RealDate.now() + offset);
			else super(...args);
		}
		static now() {
			return RealDate.now() + offset;
		}
	}
	globalThis.Date = ShiftedDate;
}
