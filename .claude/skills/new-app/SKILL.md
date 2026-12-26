---
name: new-app
description: Builds a new app for the person, from what they want to follow or decide to a working app on their screen and in your hands. Use when they say "I'd like an app for...", "can you track my...", "build me something that...", or when something they repeat to you every week deserves screens and a memory. Not for changing an app that exists.
---

# A new app

The frame gives everything common (sign in, database, live screens, your connector, notifications, settings, icons). What is left is the idea. Most of the work is the conversation before the code.

## 1. Is it an app?

An app is worth it when there are facts to record often, a screen to look at, or a decision to help with again and again. Otherwise, a page in `life/` is better, and costs nothing to keep. If an app already does nearly that (`pnpm lw modules`), say so first. Give your honest opinion, then let them choose.

## 2. Understand it with them

Ask until you could explain it to someone else. A few questions at a time:

- What decision will be easier with it? This is the question that shapes the first screen.
- Tell me about the last time you needed it. What did you know, what was missing?
- What do you write down each time? Fast enough to do it standing up, with one hand?
- What must it never get wrong?
- Would you rather tap it or tell me? Often both: which first?
- When should it come to you by itself, if ever?

Then say it back in ten lines at most: its name (short, plain, theirs to choose), its first screen, the things it holds, what you will be able to do with it by voice, what is left out of the first version. Wait for a yes. A small first version they use beats a complete one they wait for.

## 3. Create it

```
pnpm lw new <id> --name "<Name>" --tagline "<one line for someone who never heard of it>"
pnpm install
```

`<id>` is a plain English word for what it does. The app is in `extensions/my_<id>`, and `my_<id>` is its id from now on: no update can ever take it. It already runs: `pnpm --filter my_<id> dev`. Read its `CLAUDE.md` and every file of `src/` before you change one (about 900 lines): each pattern you need is there once.

## 4. Build it, in this order

1. `contract.ts`: the things and their limits. If a word there is not a word the person used, find theirs.
2. The migration, `schema.ts`. Rename the example table to what it holds: nothing of the example stays.
3. The service: every action, for one owner. Its tests, for what must never go wrong.
4. The first screen, shaped by the decision of step 2. Empty state, skeleton, errors, one hand, dark mode.
5. The tools for you: whatever they can tap, they can say.
6. Setup questions in `module.json` for what depends on the person. No answer in the code.
7. Settings, notifications, a published view: only if step 2 asked for them.
8. `mark.svg`, the accent colour, `CLAUDE.md` of the app: what it is for, its rules, where things are.

Data they have elsewhere (a spreadsheet, another app's export) is imported by a script you run once and check with them on three real lines.

## 5. Prove it

- `npx vp check`, `pnpm --filter <id> test`, `pnpm --filter <id> build`.
- Add the id to `modules` in the profile, their answers under `people.<label>.modules.<id>`, then `pnpm lw profile check` and `pnpm lw start <id>`.
- `pnpm lw check <id>` ends with "all good".
- Look at every screen yourself, at the size of a phone, in light and in dark. If it looks wrong to you, it is.

## 6. Give it

Set `"status": "ready"`, connect yourself (`setup` skill, step 7), and use it with them once for real. Commit. After a week, ask what they did not use, and remove it.
