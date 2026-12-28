---
name: setup
description: Turns a fresh copy of Lifewright into one person's own life agent, by interview, and changes it later. Use when the conversation starts with "belongs to nobody yet", when the person says "set me up", "let's start", "install this", or later to change an answer ("I moved", "call yourself Ada", "my height is wrong"), to ask the questions of an app that wait, to add or remove an app that exists, to erase everything ("delete all this"), or when `pnpm lw doctor` says something about the profile is missing.
---

# Setup

Four to twelve questions, in five messages, then one app open with something true in it. Everything else waits for the day it is useful. They answer; you do the rest.

They already have a profile (an answer that changed, questions that wait, another app, everything to erase): read [later.md](later.md) instead.

## Five rules

1. **Ask before you write.** Nothing is written until they said yes to the summary (step 4).
2. **Never invent.** "I don't know" is an answer: `null` in the profile, and never asked again by itself.
3. **Never ask what you know.** What they said already fills an answer ("I don't eat pork" is `neverEat`). A question with `onlyIf` is asked only after the answer it names (`is`; without it, after any answer that says something): no loan, nothing about what is left to pay. The summary confirms both. They have notes, a CV, another assistant's memory: read it first.
4. **A few at a time, in one short message.** Where the choices are closed, a question with choices if you can ask one, your suggestion first. `why` in `module.json` is there for "why do you ask?".
5. **They can stop at any time.** Start again with `node tools/lw/lw.ts doctor`: it says what is missing.

## 1. Welcome

In their language, in a few sentences: four to twelve questions, then one app opens with their own life in it. "I don't know" and "later" are good answers. What the apps hold is kept on this computer. What they say to you, and what you read in their apps to answer them, goes to the company behind you, as in any conversation with you: name it (Anthropic for Claude, OpenAI for Codex and ChatGPT). **The screens are in English for now; you speak their language, and what they write stays in theirs.**

Meanwhile, without them, and every command from the folder of this copy, even when the conversation began elsewhere: `node tools/lw/lw.ts doctor`, and fix what it lists (Node, pnpm, `pnpm install`, the push guard). Say which assistant you are, once: `node tools/lw/lw.ts assistant <name>` (`claude`, `codex`, `opencode`, `gemini`, or your own name). Ask before you install a program, in one sentence. Then `git remote rename origin upstream` and `git remote set-url --push upstream no_push`: their life never goes back to the public project.

## 2. About them, two messages

1. **One line to confirm, with the welcome**, all from the computer: their first name (the name of the account, `git config --global user.name`), language, country, time zone, currency, kilos or pounds, first day of the week. "Théo, French, Canada, Montréal time, Canadian dollars, week from Sunday, kilos for you and pounds at the gym: right?" What the computer does not say is asked in the same line. Where both units are common (Canada, the United Kingdom, Ireland), always say the body and the gym apart, and write `units.gym` only when it is not the unit of the body.
2. Two questions together:
   - **What must always be respected**: faith, health, money, family, anything. In their words, one line each. Two examples from different lives: "I don't eat meat", "never write to anyone for me". Never leave this one out, whatever the hurry.
   - *What would you like to be different in your life a year from now?* No advice yet. A second question only when the answer does not say which app would help first.

Not asked, because it can wait: their pronouns (`null` until they say them, or until their own words do), another name than Jarvis for you (the summary offers it), the second app, the private copy.

## 3. One app, one message

`pnpm lw modules` lists what exists: only those that are not a draft. Read the `WHY.md` of the one that serves best what they just said, then `pnpm lw modules <id>` for its questions.

One message: that app alone, what it does in one sentence, why this one first, and **its questions without `"later": true`**, so that to answer is to accept. Put those that go together in one sentence ("How much do you earn, and on which day?"), and ask those with `onlyIf` in the next message, when the answer calls for them. They asked for two apps: the second one comes after section 6, and costs its own questions only. They prefer another: ask the questions of that one.

Say in the same message what does not work on the first day: **a bank can only be connected once the app is online**, which needs an account and costs a little. Headroom works without a bank, on what they tell it. A key (`needs`) is never asked now.

## 4. Say it back

Them, their principles, the app and its answers, in a few lines. You are Jarvis, unless they prefer another name. Wait for a yes, or correct.

## 5. Write and start

- `profile/profile.json`, in the shape of `packages/core/src/profile.ts`: `version: 1`; the owner's label is their first name in lower case letters; `locale` with its country (`fr-FR`); in `modules` of the person, the answers. **A question you did not ask is left out**, so that it is asked one day; one they do not know is `null`. Then `pnpm lw profile check`.
- `life/`: copy `templates/life`, fill it in their language with what they said, no more. The rest stays an open question. Remove the guidance in italics.
- Git does not know who they are: set `user.name` and `<label>@lifewright.invalid` as `user.email`, for this repository only. Commit.
- `pnpm lw start`: a few minutes the first time, say so. Docker only when they use it already or ask for it (`--docker`).
- Open the app in their browser, and send one message: the address, the code (`pnpm lw code`), and the first thing to do there (section 6).

## 6. One true thing on the screen

You do not have the tools of the app yet: they do it on the screen, you guide them with the exact words they see. **On a phone or in a narrow window, the bar at the bottom has icons without words**: "open Activity" names nothing they can find. Give the address of the screen, or say what its icon looks like; `pnpm lw modules <id>` ends with both. The smallest thing from their real life: their last meal, the link of a home they saw, one expense, today's first set, one company, one jacket. It is there when they tell you what they see.

## 7. Connect, and leave

- `pnpm lw connect <id>`: their browser opens, they type the same code and accept. The command waits for them, so tell them first, and give it ten minutes. It knows the words of Claude Code, Codex, opencode and Gemini CLI; for another assistant it gives the address, and you do it your own way. **A conversation that is open does not get these tools.** Say it: "Close me and open me again in this folder: from then on, you tell me and I write it in the app."
- `pnpm lw backup`. It stays on this computer.
- Tell them: the full path of the folder, and how to open you in it; the one sentence they will most likely say tomorrow; after a restart of the computer, that you start the app again when they ask.
- `pnpm lw doctor`: say any line that is `TO DO`. Those marked `later` are for later.
- Ask: **"Shall we do the next one now, or another day?"** Another day is a good answer. The rest is in [later.md](later.md): the next app, an app they do not want any more, the questions that wait, a private copy of their life elsewhere, their phone.

## "Is my bank data safe?"

Answer in their language, short, and only what is true today:

- **Where it is.** No bank is connected at the start. What you tell the app is in a database on this computer. Once the app is online, it is on a server that you rent, in your own account at Railway. The backups are on this computer, and in your private copy on GitHub if you make one.
- **Who reads it.** Whoever opens your session on this computer, or has your code. The company that hosts your server could, as any host. If you connect a bank, a company named Enable Banking passes the lines on, after you agreed at your bank.
- **And me.** I read what I ask the app for, and that goes to the company behind me, by its name, like the rest of our conversation. Without me, the app works and sends nothing there.
- **It cannot move money.** It has no way to pay or to transfer. It only reads.
