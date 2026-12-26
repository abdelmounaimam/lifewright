---
name: setup
description: Turns a fresh copy of Lifewright into one person's own life agent, by interview, and changes it later. Use when the conversation starts with "belongs to nobody yet", when the person says "set me up", "let's start", "install this", or later to change an answer ("I moved", "call yourself Ada", "my height is wrong"), to add or remove an app that exists, or when `pnpm lw doctor` says something about the profile is missing.
---

# Setup

At the end, the person has: a profile, a `life/` folder that is a true first draft of their life, the apps they chose running, and you connected to those apps. They answered questions; you did everything else.

## Five rules

1. **Ask before you write.** Nothing is written until they have said yes to the summary (step 5).
2. **Never invent.** "I don't know" is a real answer: it is `null` in the profile, and an open question in `life/`.
3. **Read before you ask.** If they have notes, a CV, an export, another assistant's memory: read it first, then confirm what you understood in one go.
4. **A few questions at a time.** Use the question tool for closed choices (up to 4 at once, your suggestion first). Free answers go in one short message. Say why you ask when it is not obvious: `why` in `module.json` is written for that.
5. **They can stop at any time.** What is confirmed is kept, and this skill picks up where it stopped: start with `node tools/lw/lw.ts doctor`, and do only what is missing.

To change one thing later: read its current value, ask only about it, write it, `pnpm lw profile check`, restart the app concerned (`pnpm lw stop <id>`, `pnpm lw start <id>`), commit. Nothing else moves.

## 1. Welcome

In their language, in a few lines: what they will have at the end, that it takes about twenty minutes of questions, that everything stays on this computer and in a private place of theirs, and that they can say "I don't know" or "later" to anything.

Meanwhile, get the computer ready without them. Run `node tools/lw/lw.ts doctor` and fix what it lists: Node, pnpm, `pnpm install`, the push guard. Ask for their agreement before installing a program on their computer, and say what it is in one sentence.

## 2. A private place of their own

This copy came from the public project. Their life must never go back there.

- `git remote rename origin upstream` (updates come from there), then `git remote set-url --push upstream no_push`.
- With a GitHub account: create a **private** repository and make it `origin`: `gh repo create <name> --private --source . --remote origin`. Check it: `gh repo view --json visibility` says `PRIVATE`. A fork of a public repository is always public: never fork.
- `gh` is missing or signed out: install it, then `gh auth login --web`. They sign in in the browser, you never see the password.
- That copy holds what they wrote, what you wrote for them, and the backups of what the apps record (`pnpm lw backup`). Say it before the first backup: their meals or their money are then in that private repository too. If they do not want that, leave `backups/` out of git (`.git/info/exclude`) and say that it stays on this computer.
- No account, or not now: go on without it. Say once what it means (if this computer breaks, their notes are lost) and write it as an open question in `life/journal.md`.
- If git does not know who they are, set both for this repository only: `user.name`, and `<label>@lifewright.invalid` as `user.email`. Never make up an address at a real domain: it may be someone's.

## 3. About them

- What to call them, and their pronouns if they want to say.
- The language they want you to speak. Country, city's time zone, currency: propose them from the computer (`date`, the locale), they confirm.
- Units (kilos or pounds, centimetres or feet), first day of the week: propose the habit of their country.
- A name for you. "Jarvis" if they do not care.
- **What must always be respected**: faith, health, ethics, money, family, anything. Give examples from different lives so that nobody feels a wrong answer: "I don't eat meat", "no loans with interest", "never message anyone for me", "Sundays are for my children". In their words, one line each.
- Whether anyone else will use the apps with them. Each person has their own data and sees nothing of the others, and may use only some of the apps (`uses`). A label belongs to one person for good: never give it to someone else, they would find the data of the first one.

Then the open question, and take the time for it: *what would you like to be different in your life a year from now?* Listen, ask one or two real follow-up questions, and do not advise yet. This is what makes `life/` worth reading.

## 4. The apps

`pnpm lw modules --json` lists what exists. Offer only those with `status: "ready"`.

- From what they said they want, suggest the two or three that serve it, and say why. All of them at once is allowed and rarely a good idea: an app nobody opens is noise.
- Read the `WHY.md` of each one before you suggest it: it says what makes the app work, and whose knowledge it needs. Tell them that in a sentence, and **ask whom they trust** where the page says that the person brings the source (a coach, books, a professional). It is the answer that changes the app the most. "Nobody yet" is fine: say what the app does without it.
- For each chosen one: say in one sentence what it does, what it costs, and what only they can get (`needs`). Then ask its `questions`, all of them, with the `why` ready. A question whose answer you already know is confirmed, not asked.
- It needs a key: `pnpm lw keys <id>` opens a page where they type it, with the `steps` to get it: go through them together before you open it, some take a day or need the app online first. You never see the key, and never ask for it here.
- A module with a `worker` does its work on this computer, on their own Claude subscription: read them what `worker.does` says and get a yes.
- What they want does not exist yet: note it, finish the setup, then offer to think it through with them (the `first-principles` skill). Nothing is built during setup.

## 5. Say it back

One compact summary: them, their principles, your name, the apps and the answers, what stays open. Wait for a yes, or correct.

## 6. Write

- `profile/profile.json`, in the shape of `packages/core/src/profile.ts` (`version: 1`; the owner's label is their first name in lower case letters). Then `pnpm lw profile check`, and fix until it says the profile is right.
- `life/`: copy `templates/life` and fill it with what they told you, in their language and their words. What they did not say stays an open question, not a guess. Remove the guidance written in italics.
- Commit, and push if they have a private repository.

## 7. Start

- Two ways to run them, and you choose from what is there. Docker is not on the computer, or does not answer (`docker info`): `pnpm lw start`, and do not install Docker for this. The person already uses Docker, or asks for it: `pnpm lw start --docker`, once. It is remembered, everything else is the same, and `pnpm lw start --no-docker` comes back. Tell them in one sentence only if they know what Docker is.
- They looked at the apps before with `docker compose up`: that set belongs to nobody and stays apart. If its ports are taken, the command says how to stop it. What they wrote in it does not come along: say it, and write again with them what matters.
- `pnpm lw start` builds and starts the apps. The first time takes a few minutes: say so before.
- Open the first app in their browser and give them the code (`pnpm lw code`). Wait until they say they are in.
- Connect yourself, for each app with `"connector": true`: `claude mcp add --transport http <id> http://127.0.0.1:<port>/api/mcp`, then `claude mcp login <id>`. Their browser opens, they type the same code and accept. You see the tools of the app in the next conversation.

## 8. Leave them with something true

- Do one real thing with them in the first app (their first meal, their first expense): they learn by seeing it appear on the screen.
- Tell them the three sentences they are the most likely to say to you tomorrow, taken from their own goals.
- Tell them how to come back tomorrow: open Claude Code **in this folder** (give its full path, and show them how on their computer). Anywhere else, you do not know them. After the computer restarts, the apps start again when they ask you (in Docker, with Docker by themselves).
- `pnpm lw backup`, the first one.
- Say plainly what was put aside, and that the apps open on this computer only. To have them on a phone, there is the `online` skill: it needs an account and costs a little. Offer it, do not push it.
- End with `pnpm lw doctor`. If a line is not `ok`, it is not finished: say which.
