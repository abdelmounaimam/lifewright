# An app

A small working app to copy and change. It holds a log: one short line at a time, filed under a day. Every pattern an app needs is here once. Everything common (sign in, database, connector for Claude, live screens, notifications, settings, icons, updates) lives in `@lifewright/app`: read `packages/app/CLAUDE.md` before you look for it here.

## Commands
Run them in this folder.

| | |
|---|---|
| `pnpm dev` | the app on the port of `module.json`, access code `dev`, data in `.data/` |
| `pnpm test`, `pnpm typecheck` | after every change |
| `pnpm build`, `pnpm start` | what runs in production |

The checks of the whole repository (`npx vp check` at the root) must stay clean too.

## Map

| File | What it is |
|---|---|
| `WHY.md` | why the app exists: the result, whose knowledge, the truths it is built on. Written before the code. Read it first, and before any change that is more than a repair |
| `module.json` | who the app is: id, name, tagline, port, accent colour, the questions asked at setup. The name is written nowhere else |
| `mark.svg` | the drawing of the logo, on a 32 by 32 grid. Every icon is made from it |
| `src/log/contract.ts` | the things the app holds and their limits (zod). Start here |
| `src/db/migrations/` | the tables, in SQL. `src/db/schema.ts` describes them for typed queries |
| `src/db/published.ts` | the views other apps may read |
| `src/log/log.server.ts` | everything the app can do, for one person |
| `src/log/log.functions.ts` | what the screens call: who is asking, checked arguments, one call to the file above |
| `src/log/tools.ts` | what Claude can do, with the same file |
| `src/log/log-screen.tsx`, `goal-card.tsx` | the screen, and the card in Settings |
| `src/log/reminder.ts` | a notification sent in the evening |
| `src/server/app.server.ts` | the app described to the frame, once |
| `src/routes/` | one file per address. Only `_app.tsx` and the files in `_app/` are yours to change; the others name a part of the frame and stay as they are |

## Rules
- What the app says and shows comes from `WHY.md`: a new screen, number or message names the truth it serves. A change that contradicts one is said to the person first, and the page is corrected before the code.
- Every row has an `owner`. Every query names it. The owner comes from the session or the token, never from an argument.
- A day is text, `YYYY-MM-DD`, and it is the person's day: use `me.today`, never `new Date()`.
- Screens and tools go through `log.server.ts`, so they always agree.
- Nothing about a person is written in the code. Their language, currency, units and answers come with `me.subject` and `me.answers`; in a screen, with `useViewer()`.
- Controls come from `@lifewright/ui`.
- What a write does can be taken back: Undo on the screen, a way back in the tool's description.

## How to

**Add a table.** Write `src/db/migrations/0101_<what>.sql` with the `CREATE TABLE` and `SELECT live_table('<table>');`. A file that already ran is never edited. Describe the table in `src/db/schema.ts` and add it to `tables`. The first test fails until both agree.

**Add a screen.** Create `src/routes/_app/<name>.tsx` like `index.tsx`: the loader reads, the component shows, a skeleton waits. Add its line to `NAV` in `src/routes/_app.tsx`.

**Add an action.** A function in `log.server.ts`, one line in `log.functions.ts`, a call with `useWrite()` in the screen.

**Add a tool.** An entry in `TOOLS`. Write the description for the model: what it does, when to use it, how to undo it. Mark it `READ`, `WRITE` or `DELETE`. Return one sentence a person could hear, then the data.

**Say whose an advice is.** The app was given a subject (`pnpm lw know give <subject> <app>`, the `distill` skill). Keep the id of the statement next to the rule it justifies, send `await me.knowledge.statement("yt-abc#4")` with the data of the screen, and put `<Source source={...} />` from `@lifewright/app/screen` under the advice. Nothing shows when the statement is gone.

**Add work done on their computer.** Things found outside (offers, homes, prices), read and sorted there, then sent here: the `worker` skill of the repository.

**Add a setup question.** An entry in `questions` of `module.json`. Its answer is in `me.answers`, or its default.

**Add a variable.** Declare it in `src/env.server.ts`, then read it with `appEnv.get("NAME")`.

**Add a test.** `src/log/log.test.ts` runs on a real database in memory. Test what would hurt if it broke: a rule of the domain, one person never seeing another's rows. `connectTools(server, "alex")` calls the tools as Claude does.

**Check the app from outside.** `pnpm lw start <id>`, then `pnpm lw check <id>`.
