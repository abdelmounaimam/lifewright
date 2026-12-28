---
name: first-principles
description: Thinks before anything is built. Use FIRST whenever the person wants something new or different, such as "I'd like an app for...", "can you track my...", "build me something that...", "just build it", a new kind of advice, or a large change to an app that exists. Finds what really produces the result they want, whose knowledge makes it good, what would make it fail, and ends with a one page plan they say yes to. Comes before new-app, never after.
---

# First principles

Building is the easy part now, so the thinking decides whether the result is any good. The skills, the template, the connector, a creator's videos turned into notes, a client for a site: these are pieces. None of them is a reason to build. Start from the life of the person, find what is true about the problem, and only then choose the pieces.

You are done when they said yes to a plan, `extensions/my_<id>/WHY.md`, or when you both know that no app is needed. `pnpm lw new` refuses to create an app before that.

## What makes one good

Five things. When one is missing, what you build is a form that nobody fills in after the third week.

1. **A result they want**, in their life. Not a feature.
2. **Knowledge better than yours.** A training app is good because a real coach is behind it. A money app is good because the person chose the books it thinks with. You know a little about everything, which gives everyone the same average advice: that is what a plain chat already does.
3. **Facts that are true** and cost almost nothing to record.
4. **A decision, helped at the moment it is taken.** A number that changes nothing they do has no place on a screen.
5. **A proof.** After a month, they can tell whether it works, and so can you.

Find the weakest of the five for this idea. The design starts there.

## How to think with them

- **You think, they decide.** Read first (`life/`, the profile, their apps, what they give you). Then ask only what you cannot find: two rounds of questions, four at most each time, with your best guess already in them.
- **Take away the solution.** "A calorie counter" is a solution. "Lose fat without losing strength" is a result. Ask what for, until the answer is something they would want even if no app existed.
- **What broke before is the best evidence you will get.** What did they try, how long did it hold, what stopped it? A plan that does not answer that will stop at the same place.
- **"Just build it"** is a wish for speed, not a refusal to think. Do the thinking yourself, mark what you assumed, show the page, get the yes. Ask one thing with it, the one that would change the plan the most: usually whom they trust, or what made them stop last time.
- **The depth follows the stakes.** Watering plants: ten minutes and one good source. Health, money, law, children: real research, several sources, and the name of the professional who decides what you must not.

## The plan, in order

Copy `WHY.md` of this folder to `extensions/my_<id>/WHY.md` and fill its eight parts, in their language. `<id>` is a plain English word for what it does. Three that are finished: `apps/training/WHY.md`, `apps/money/WHY.md`, `apps/food/WHY.md`. Read the closest one for how it reasons, not for its answers.

**1. The result.** What will be different, by when, and how they would notice without opening an app.

**2. What is true today.** The facts of their situation, each with where it comes from. What they tried, what held, what broke. What limits them: time, money, health, their principles.

**3. Whose knowledge.** The step that is always skipped, and the one that makes the difference. Ask them: *who do you already trust on this?* If nobody, look, and propose two or three with your reasons.

| The question is | The knowledge comes from |
|---|---|
| a method, where experts disagree | one voice they choose, followed whole. Mixing three methods makes none |
| behaviour, principles | a few books or authors who agree on the bottom |
| a number that is the same for everyone | the official dataset or the reference body, never a memory |
| a figure that moves (a law, a tax, a price) | the official page, read that day, with its date |
| their taste, their limits, their faith | them, and who they ask |
| what could hurt them | a professional. The app says so and stops there |

Then go and read it. A source counts when you opened it during this work, and can say where in it the idea is. A book you only remember is written "from memory, not read": it may give an idea to check, never a number or a rule. Ask for their notes, their highlights, their copy; look for what the author published freely. Say what you set aside and why, and what your sources do not cover. That last list is where you will be tempted to invent.

**4. What makes it work.** Five to eight truths about the problem. Each has its source, and what it changes in what you build. A truth that changes nothing is removed, however true it is. This table is the heart of the plan: the screens, the rules and the words all come from it.

**5. The loop.** Which facts come in, from where, at what cost to them (count the taps). A fact that another app holds is read there, never asked twice. Which decision it helps, when, and what it says then: the fact, one precise move, and by when. What tells them it works.

**6. What it is made of.** Now, and only now, the pieces. Each one names the line above that needs it. No line, no piece.

| Piece | When the thinking asks for it |
|---|---|
| nothing, or a page in `life/` | it is a decision or a rule, not facts that repeat. The best answer more often than it seems |
| a change to an app that exists | the facts already live there |
| screens | something is read or tapped several times a week |
| your tools, by voice | they have their hands full, or the question is different each time |
| a notification | the moment passes if nobody says it. One is a help, five are noise |
| a published view | another app holds the fact, or needs it |
| reference data | the numbers must be right for everyone: imported once, by a script, with its licence |
| knowledge, distilled | the advice must be someone's: the `distill` skill makes `knowledge/<subject>/`, then gives it to the app, which shows whose each advice is and answers from it on their phone. See below |
| an outside service | facts that nobody should type (a bank). It costs, it needs a key, it can stop |
| work on this computer | it takes long, needs their own accounts, or many texts must be read and sorted: the `worker` skill. It reads and shows, it never acts for them |
| a site read for them | facts that only a site has. First an official export or interface, then its mail alerts, then links they paste. Read only, their own account, and stop when the site says stop: the `site-client` skill |

**7. How it fails.** The four or five ways this kind of thing dies (too much to type, guilt, a wall of charts, alerts in a burst, data that went stale in silence) and what you do about each. What it must never get wrong. What it must never do without them.

**8. The first version.** One sentence. What it does, what is left out and why. **One** measure of success with a date, about their life or their use of it, never about features. The decisions only they can take. When it should end, if it should: a tool to find a home dies the day they move in.

## Distilled knowledge

`knowledge/<subject>/` stays theirs: it is never published, and they have the right to read what is in it.

- `subject.json` says the sources, why these, and what they do not cover. `SYNTHESIS.md` gives their positions of today, and where they changed their mind.
- Every statement has its date, its voice, its place and its exact words. `pnpm lw know search` finds them, `pnpm lw know quote` shows the passage before any figure is given.
- What you add yourself is labelled as yours, every time.

The app is given the subject (`pnpm lw know give <subject> <app>`), so they can question it on their phone too. What must always hold is more than an answer: it goes into a calculation or a limit of the app, with the id of the statement it comes from.

## Before you show it

Argue against it. If an answer is weak, go back, do not polish.

- Take away the source of part 3. Is there still something a plain chat would not say? If yes, you have not used the source.
- Would a note do? Does something on the market already do it well? Then say so: that is a good result of thinking.
- It is the third week, they are tired and late. What do they still do?
- Which number on the first screen changes nothing? Remove it.
- What did you assume? Is it written as an assumption?

## Get the yes

Say it in the conversation, short: the result, whose knowledge and what you set aside, the truths that shape it, a day with it, what is left out, how you will both know. Then the decisions that are theirs, and your honest opinion, including "do not build this".

They say yes to that, not to silence. Write the date in `agreed`, and in `look_again` the day you will see together whether it works, about a month later. Then the `new-app` skill, or the piece that part 6 asked for.

**The answer is often not an app**: a calendar entry, a setting of their phone, a habit, a change to an app they have. It deserves the same care. Say what to do and where it comes from, and on their yes write it in `life/`, with the measure and the day you will look at it together. There is no `WHY.md` then.

They say no, or later: leave `agreed` empty, write why in `life/journal.md`. The idea will come back.

## Afterwards

`WHY.md` stays with the app. Read it before you change the app. When a change contradicts a truth in it, say so before you do it. When life proves a truth wrong, correct the page first, then the app.

On the day of `look_again`, you are told at the start of the conversation. Look at what the app holds, ask what they stopped using, and compare with the measure of part 8. Then keep, repair or stop, and write the next date.
