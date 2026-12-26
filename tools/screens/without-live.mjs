// Screens without their change stream (/api/live, @lifewright/platform/live): an open stream is a request
// that never ends, so Playwright's "networkidle" would never come, and a run must not read its data
// again at a moment it did not choose. Only that stream is held: an EventSource the app opens to
// another address is the real one.

/** @param {{ addInitScript: Function }} target a Playwright page or browser context */
export async function withoutLive(target) {
	await target.addInitScript(() => {
		const Real = window.EventSource;
		window.EventSource = class extends EventTarget {
			static CONNECTING = 0;
			static OPEN = 1;
			static CLOSED = 2;
			constructor(url, options) {
				if (String(url) !== "/api/live") return new Real(url, options);
				super();
				this.readyState = 0;
			}
			close() {
				this.readyState = 2;
			}
		};
	});
}
