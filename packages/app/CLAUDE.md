# The frame of every app (`@lifewright/app`)

An app describes itself once, in `src/server/app.server.ts`, and gets everything below. `templates/app` shows every piece in use: read it to see how an app is written, and this file to know what the frame does or to change it.

## What an app imports

| Import | What it gives |
|---|---|
| `/vite` | `appConfig(root)`: the whole Vite configuration, from `module.json` and `mark.svg`. It also makes the icons, the web manifest and the service worker |
| `/server` | `createAppServer({ module, env, pgSchema, tables, migrations, mcp, notifications, background, onFirstAccess, onChange, security, notInBackups, personErrors, computer })`. `server.as(owner)` gives a `Caller`: `{ owner, db, subject, timeZone, today, answers, computer, knowledge, within }` |
| `/boot` | `boot(server)`: what happens when the server starts |
| `/owner` | `currentOwner()`: who is asking, in a server function |
| `/mcp` | `toolKit()`, `READ`, `WRITE`, `DELETE`, `text`, `data`, `fail`: the tools for Claude |
| `/routes`, `/start` | the handlers of the routes every app has, the middleware of every request |
| `/root`, `/router`, `/signin`, `/legal`, `/frame` | the page around everything, the router, the door, privacy and terms, the shell with its sections |
| `/screen` | `cachedRead`, `cachedAt`, `useWrite`, `useViewer`, `ScreenError`: what a screen needs. `useRead` and `ReadError`: a read made inside a screen, by a sheet or a search. `ComputerCard`: when the person's computer last looked. `Source`: whose an advice is, under it |
| `/settings` | `SettingsScreen` with the common cards and tabs for the app's own; `SettingsCard`, `SettingsRow`, `useDraft` |
| `/worker` | the types of `worker/collect.ts`, for an app whose work is done on the person's computer |
| `/dates`, `/numbers`, `/env` | days as text in a time zone; `parseNumber`, a number as people type it, and `plural`; `defineEnv` |
| `/testing` | `databaseProblems(server)`, `connectTools(server, owner)` |

## How it holds together
- **Which app this is.** Vite writes `module.json`, the mark and the build into both bundles (`src/identity.ts`). The id prefixes the cookie, the caches and the keys kept in the browser.
- **The server.** `createAppServer` registers the one server of the process (`src/server/current.ts`). Routes, middleware and plugins of the frame find it there, so a file that also goes to the browser never imports the app's server.
- **Migrations.** The frame owns the numbers 0001 to 0099 (`src/server/migrations.ts`), an app starts at 0100. A file that shipped is never edited.
- **Live screens.** `SELECT live_table('entries')` in a migration: every committed write to the table tells its owner's open screens to read again, whoever wrote it.
- **The person.** The profile is read once at the start. A wrong one stops the start with the place of the mistake. An answer that no longer fits its question counts as not given: an update never stops an app. Someone without an entry shares the place of the owner and nothing else. `APP_TZ` wins over the profile's time zone. A test never reads the profile of the copy it runs in.
- **What the browser is told.** `Viewer` (`src/viewer.ts`): formats and name. Principles and answers stay on the server; the assistant gets the principles with the app's instructions.
- **One device, several people.** What a device keeps for offline is filed under its owner and wiped when someone else signs in (`src/client/device.ts`, `reads.ts`).
- **Notifications.** One switch per device, one per kind for the account. At most one a day for each person unless `urgent`; with `corrects`, the kind that had the day speaks again when what it says changed (`src/server/notify.ts`).
- **Backups.** `/api/backup` gives everything the app holds and takes it back, with `BACKUP_TOKEN` (`src/server/backup.ts`). Only the `lw` command of the person has the token, which also opens `/api/computer` and `/api/knowledge`. Who is connected and which phones get notifications are not in it. An app names its own tables that never leave the server with `notInBackups: ["bankSessions"]` in `createAppServer` (keys of `tables`): a session with a bank, a token of another service. A backup does not hold them and a restore leaves them as they are.
- **Work done on the person's computer.** An app that says `computer` in `createAppServer` takes what `pnpm lw work` found (`src/server/computer.ts`; how to write such an app: the `worker` skill). Without it, `/api/computer` answers 404, and the server refuses to start when `module.json` has a `worker` and `computer` is missing, or the reverse.
  - `items` checks every thing: one in another shape is left out, counted, and tried again the next time; when none fits, the run is refused. `take` writes the others in one transaction with the run, all or none. The same run sent twice counts once. A run that failed is written down too, so the card can say it. Runs are kept 90 days.
  - `now` gives a look what changed in the app since setup: `{ answers, given }`. Its answers win over the profile for the collect and for the judge, `given` is for the collect alone (the pages they follow).
  - `me.computer` in the app: `lastRun()` for `ComputerCard`, `ask({ kind, about, note })`, `requests()`, `withdraw(id)` (`{ taken: true }`: one that the assistant took and may have left too). Claude gets the tool `computer_work`.
  - **A request is only written down.** Nothing in the frame nor in a run acts on it. Doing it (writing to someone, applying, booking) is the work of the assistant, in a conversation, with the person's yes to the exact text. A run never sends anything to anybody: it reads the outside and writes to the app.
  - What arrives was written by strangers: show it as text, and never put it in the instructions of the connector.
- **Knowledge.** What was distilled on the person's computer is given to the app by `pnpm lw know give` (`src/server/knowledge.ts`), a subject a row of `knowledge_packs`, whole or not at all. Nothing to declare; an app made before this existed needs `src/routes/api/knowledge.ts` of `templates/app`.
  - It belongs to the app, not to a person: everyone who uses it reads the same. A published view never shows it (`databaseProblems` refuses one that does).
  - `me.knowledge` in the app: `held()`, `search(words, { subject, limit })`, `statement(id, { subject })`, `topic(topic)`, `overview()`. `statement` gives null when a new version no longer has it, or when two subjects have the id and none is named. Same search as `pnpm lw know search`.
  - Claude gets `knowledge_search`, `knowledge_overview` and `knowledge_quote`, and the rules to use them, only while something is held.
  - Each version is read once by the process and stays in its memory. The first search of a very large one (15,000 statements) holds the server for about half a second.
- **Updates.** The page compares its build with `/api/version` and offers a reload. Never a reload the person did not ask for.

## Changing it
- Many lines here exist because a real phone needed them. The comment says which: read it before you remove one.
- Client code never imports from `src/server/`, except inside `createIsomorphicFn().server()`, which the build removes from the browser.
- Tests: `tests/*.test.ts` with `node --test`, `tests/*.spec.tsx` in a fake browser, both with `pnpm test`. With `TEST_POSTGRES_URL` the live screens are also tested on a real Postgres.
- `scripts/smoke.mjs` checks any running app from outside: every tool that only reads, with the `examples` of its arguments (`z.string().meta({ examples: ["rice"] })`) for one that answers nothing without them. `scripts/vapid-keys.mjs` makes the keys notifications need.
