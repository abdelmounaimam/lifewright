---
name: new-app
description: Builds an app from a plan the person already said yes to, up to a working app on their screen and in your hands. Use only once extensions/my_<id>/WHY.md exists and is agreed. When someone says "I'd like an app for..." or "just build it", the first-principles skill comes first. Not for changing an app that exists.
---

# A new app

The frame gives everything common (sign in, database, live screens, your connector, notifications, settings, icons). The plan gives what this app is. What is left is to be faithful to both.

## 1. The plan

Read `extensions/my_<id>/WHY.md` whole. It is not there, or `agreed` is empty: stop, and use the `first-principles` skill. While you build, it decides: a screen, a number or a message that serves no line of it is not built. What it did not see coming is a question for the person, and the answer goes into the page.

## 2. Create it

```
pnpm lw new <id> --name "<Name>" --tagline "<one line for someone who never heard of it>"
pnpm install
```

The same `<id>` as the plan. The app is in `extensions/my_<id>`, and `my_<id>` is its id from now on: no update can ever take it. Your `WHY.md` stays in it. It already runs: `pnpm --filter my_<id> dev`. Read its `CLAUDE.md` and every file of `src/` before you change one (about 900 lines): each pattern you need is there once.

## 3. Build it, in this order

1. `contract.ts`: the things and their limits. If a word there is not a word the person used, find theirs.
2. The migration, `schema.ts`. Rename the example table to what it holds: nothing of the example stays.
3. The service: every action, for one owner. Its tests, for what part 7 says must never go wrong.
4. The first screen, shaped by the decision of part 5. Empty state, skeleton, errors, one hand, dark mode.
5. The tools for you: whatever they can tap, they can say. The truths of part 4 and the limits of part 7 go into the calculations first, then into the instructions of the connector: that is how the knowledge of part 3 is there on their phone too. A rule that only lives in your head is lost tomorrow.
   When the knowledge is distilled, give it: `pnpm lw know give <subject> <app>`. A rule in the code carries the id of its statement (`"yt-abc#4"`), and wherever a screen advises, `<Source>` under it says who said so.
6. Setup questions in `module.json` for what depends on the person. No answer in the code. `"later": true` on those the first screen does without: few are asked before it. A screen that lets them change an answer needs `onAnswersChanged` ("Add a setup question" in the `CLAUDE.md` of the app).
7. Settings, notifications, a published view, work on their computer (the `worker` skill): only if part 6 asked for them.
8. `mark.svg`, the accent colour, `CLAUDE.md` of the app: its rules and where things are. What it is for is in `WHY.md`: point to it.

Data they have elsewhere (a spreadsheet, another app's export) is imported by a script you run once and check with them on three real lines.

## 4. Prove it

- `npx vp check`, `pnpm --filter <id> test`, `pnpm --filter <id> build`.
- Add the id to `modules` in the profile, their answers under `people.<label>.modules.<id>`, then `pnpm lw profile check` and `pnpm lw start <id>`.
- `pnpm lw check <id>` ends with "all good", and with nothing to do in the plan.
- Take the truths of part 4 one by one, and point at where each one is in the app. One that is nowhere was forgotten.
- Look at every screen yourself, at the size of a phone, in light and in dark. If it looks wrong to you, it is.

## 5. Give it

Set `"status": "ready"`, connect yourself (`setup` skill, step 7), and use it with them once for real. Commit. After a week, ask what they did not use, and remove it. On the day of `look_again`, see together whether it works.
