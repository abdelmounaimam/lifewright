# Captures before and after

Proves that a change of tooling, dependency or component changes nothing on screen, or only what it should: capture the app as it is, then the changed version, with the same data and the same time, and compare pixel by pixel.

| File | Role |
|---|---|
| `capture.mjs` | signs in with the access code, then captures each route on a phone (390 x 844) and a desktop (1280 x 800), light and dark, full page, animations off |
| `diff.mjs` | compares two folders of captures: one line per capture (`identical`, or how many pixels differ), images of the differences, exit code 1 at the slightest one |
| `clock.mjs` | a server clock that starts at a chosen instant (`SCREENS_NOW`), so both versions show the same dates and the same "3 h ago" |
| `browser-clock.mjs` | the same instant in the browser, frozen (`capture.mjs --now`) or running (interaction scripts). It moves `Date` only, never `performance.now()` |
| `without-live.mjs` | holds the live stream of the page, a request that never ends |
| `apps.mjs` | finds the apps: the folders of `apps/`, `extensions/` and `templates/` that have a `package.json` |

## What an app gives
`screens.json` in the app's folder: the sign-in page, the time zone (`timezone`, UTC when absent), the data to send first (`seed`) and the routes. The head of `capture.mjs` describes every field. The essentials:

- A route may click a list of selectors (`click`) and wait for an element (`wait`), to open a sheet for example. `"signedIn": false` captures it without a session.
- `"viewports": ["phone"]` limits a route to one size, `"themes": ["light"]` limits an app to one theme, `"maxHeight": 2400` bounds a list that loads more as it scrolls.
- `seed` posts a JSON file to a route of the app, or runs a script (`{ "script": "screens.seed.mjs" }`, with the server's address, `SCREENS_CODE` and `SCREENS_NOW`).
- An app with accounts instead of access codes gives sessions: `"sessions": { "default": "sam" }`, and `SCREENS_SESSIONS` names a JSON file whose `cookies` hold the `Cookie` header of each person. A route picks one with `"as": "alex"`. `SCREENS_VARS` names a file that fills the `{a.b}` of a path.

Seed data is invented, always: never real data in the repository.

## Compare two versions
From the root, after `pnpm install`. Chromium is downloaded once: `pnpm exec playwright install chromium`. The example is an app in `apps/food`.

Captures and the throwaway database go in a folder on disk, here `~/.cache/screens`. On many Linux machines `/tmp` is in memory, and hundreds of captures fill it.

1. Build with the clock set, so the build time shown in Settings is the same on both sides:
   ```sh
   SCREENS_NOW=2026-06-01T10:00:00Z BUILD_SHA=0000000 \
     NODE_OPTIONS="--import $PWD/tools/screens/clock.mjs" pnpm --filter ./apps/food build
   ```
2. Start it in production on a free port, with throwaway values and an empty `DATA_DIR`:
   ```sh
   cd apps/food && SCREENS_NOW=2026-06-01T10:00:00Z PORT=3905 DATA_DIR=~/.cache/screens/data \
     ACCESS_CODES=dev:dev SESSION_SECRET=a-throwaway-value-of-32-characters \
     node --import ../../tools/screens/clock.mjs .output/server/index.mjs
   ```
3. From the root, capture at the same instant (`SCREENS_SEED_TOKEN` is the bearer token of the `seed` route, when it wants one):
   ```sh
   node tools/screens/capture.mjs --url http://127.0.0.1:3905 --code dev --app food \
     --out ~/.cache/screens/before --now 2026-06-01T10:00:00Z
   ```
4. Stop the server, repeat 1 to 3 on the other version with an empty `DATA_DIR`, into `~/.cache/screens/after`, then:
   ```sh
   node tools/screens/diff.mjs ~/.cache/screens/before ~/.cache/screens/after --out ~/.cache/screens/diff
   ```

Take the "before" version in a detached git worktree, installed with its own lockfile.

## Good to know
- `diff.mjs` is strict: threshold 0, antialiasing included. Do not relax it to let a difference pass, find out what it is.
- Two captures of the same version must be identical: check it once before comparing. Chromium's options in `capture.mjs` (drawing on one thread) exist because a few edge pixels change shade without them.
- A frame as tall as the screen scrolls inside an element, not the document. `capture.mjs` grows the window by what that element hides, then waits until the page stops changing.
- An endless list is captured with `maxHeight`. An observer only reports changes: when the window grows with the end of the list already in view, the next page is sometimes never asked for, and one capture out of several differs.
- Images are forced to load and decode first. Otherwise a lazy one shows or not, and a scaled one differs by a few pixels.
- The network is quiet after 500 ms without a request. Playwright's "networkidle" returns at once when it was reached before, and misses what the grown window asks for.
- **Never Playwright's fake clock** (`page.clock`). It fakes `performance.now()`, and the drawer of `ResponsiveSheet` stays below the screen: the capture shows no sheet, and nothing fails.
- An open sheet is captured at rest: growing the window in the middle of its movement sends it back below the screen.
