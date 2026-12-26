# Interaction scripts

What a person does on each screen of an app, played in a phone browser (Playwright, 390 x 844), with assertions on what the page shows and the accessibility tree written after each step. It proves that a change of components keeps the same path, names and roles. Captures are the other proof (`../screens/README.md`).

A script writes its steps only. `harness.mjs` holds the browser, the helpers, the run and what compares two of them.

## Write a script
In the app's folder, `interactions.mjs`:
```js
import { main } from "../../tools/interactions/harness.mjs";

await main({
	now: "2026-06-01T13:00:00Z",
	define: ({ page, step, role, seeText, opens, closeDialog }) => {
		step("today", async () => {
			await page.goto("/");
			await seeText("Left today");
			await opens(() => role("button", "Add food").click(), "Add food sheet");
			await closeDialog("Add food");
		});
	},
});
```
- The phone's time zone is the `timezone` of the `screens.json` next to the script, UTC without one. `main({ timezone })` sets another.
- Helpers find things by role, accessible name and visible text, never by class or DOM structure: a component may be rebuilt without touching the script. They are `role`, `dialog`, `see`, `gone`, `text`, `seeText`, `check`, `checked`, `pick`, `waitFor`, `still` (an element stopped moving), `doneTyping`, `toastsGone`, `settle`, `opens`, `closes`, `closeDialog`, `swipes`.
- A script opens its pages itself (`page.goto`, a path of the app). The page stays open between steps: a step starts where the last one ended, and the run stops at the first failure.

## A sheet opens and closes on time
The accessibility tree does not say whether a sheet is visible: one stuck below the screen is in it from the first frame. Two helpers measure it in the page, frame by frame, from the tap or the key:
- `opens(action, what, { first = 300, rest = 700 })`: what the action adds (dialog, alert, listbox, menu) is on screen within `first` ms and still within `rest` ms. A drawer takes about 100 and 500 ms in Chromium. The limits leave room for a busy machine, not for a sheet that waits.
- `closes(action, what, { hidden = 500, removed = 1500 })`: what was on top leaves the screen, then the tree. `closeDialog` uses it.

Every step that opens a sheet, an alert or a list goes through `opens`. A view that changes inside an open sheet opens nothing, so it does not. The measures go to `timings.json` and are printed under each step.

## A view swipes cleanly
`swipes(name of the carousel, 1 or -1, what)` swipes one page with real touch events and reads the page at each frame: the swipe ends on the next page, nothing goes back once the finger is up, no page on screen is cut at its foot. Neither captures nor trees show these faults: motion is off in the first and absent from the second. The helper turns motion on for its measure.

## What the harness does to the page
- **The clock** moves `Date` only (`../screens/browser-clock.mjs`). Playwright's `page.clock` also fakes `performance.now()`, on which the drawer times its start: the sheet then waits below the screen, one second on the first page and longer on each one after. A script that loads a single page may not notice.
- **`aria-hidden` outside an open modal**: Playwright ignores `inert`, and the tree would list the page behind.
- The live stream is held and sound is off.

## Run
From the root, against a fresh production server with invented data (its clock set by `tools/screens/clock.mjs`):
```sh
node apps/food/interactions.mjs --url http://127.0.0.1:3905 --out <folder> [--code dev] [--theme dark] [--shots] [--headed]
node apps/food/interactions.mjs --compare <folder before> <folder after>
```
`--compare` lists, step by step, the lines of the tree that appeared or went away. Keep the folders on disk, for example under `~/.cache/screens`.
