# Lifewright

**The open source life harness: a life agent you build by talking to it, with the assistant you already use.**

One assistant that knows you, and small apps that hold the facts of your life: what you eat, how you train, where your money goes, the jobs and homes you look for, what you wear. You talk to it, or you tap. Both write in the same place, and the screen moves by itself.

It is yours: it runs on your computer, what your apps hold is kept there, and it starts empty. It learns who you are by asking.

**The screens are in English for now.** Your assistant speaks your language, and what you write stays in yours.

## Six apps to begin with

Take the ones you need, leave the others. Each starts empty and asks its own questions, a few at first.

| App | What it answers |
|---|---|
| [Spotter](apps/training) | What to lift today, in the words of a coach you trust, once you add one |
| [Headroom](apps/money) | What you can spend today, once everything promised is set aside |
| [Plateful](apps/food) | What you eat against your own targets, and what your weeks add up to |
| [Callback](apps/jobs) | Which few job offers are worth an application, and what your search really gives |
| [Doorstep](apps/housing) | Every home, message and visit in one place, until you have the keys |
| [Dress Code](apps/wardrobe) | What an outfit looks like on you before you buy it, and what is worth buying. *Not finished: setup does not offer it yet* |

The one you miss, you make with your assistant, on the same base.

> Early days: this is a first version. Tell us what broke, in [an issue](https://github.com/abdelmounaimam/lifewright/issues), without your private data in it.

## Start

You need an assistant that can work on your computer: [Claude Code](https://claude.com/claude-code), [Codex](https://openai.com/codex), [opencode](https://opencode.ai) or another one that runs commands and reads files. Nothing else that you have to understand.

1. Open it and say:
   > Clone https://github.com/abdelmounaimam/lifewright into a new folder, read its AGENTS.md, and set me up.
2. Answer four to twelve questions, depending on the app and on what you say. "I don't know" is a good answer. Then one app opens with something of your own life in it, and the rest waits for the day you want it.

It installs what is missing, starts the first app and connects itself to it. With or without [Docker](https://www.docker.com): it looks at what your computer has, and you can change your mind later. What your apps hold goes with them; your assistant, notifications and a bank are then connected again.

### Which assistant

The apps, your notes and the rules are the same for all of them, and you can change one day. What was really tried, in December 2026:

| | Is given the rules and the skills | Gets the tools of an app, with its sign in | Sorts what strangers wrote (job offers) |
|---|---|---|---|
| Claude Code | yes, used every day | yes | yes |
| Codex | yes | yes | not yet |
| opencode | yes | yes | not yet |
| Gemini CLI | not tried | added, sign in not tried | no |
| Another one | not tried | its own way: they are MCP servers over HTTP | no |

The last column asks that an assistant can be run with every tool taken away, and that somebody saw it. Without it everything else works.

With Codex and opencode each of these pieces was tried alone. Nobody has told us yet of a whole setup made with one of them: say how it went in [an issue](https://github.com/abdelmounaimam/lifewright/issues). Codex keeps its commands in a sandbox, and will ask you to let those of Lifewright out of it: the apps are programs of your computer.

### Or only look at the apps, with Docker alone

An up to date Docker Desktop, or Docker Engine 28 or later with Compose 2.26 or later, and nothing else. With an older engine, the other computers of your network could reach the apps.

```
git clone https://github.com/abdelmounaimam/lifewright
cd lifewright
docker compose up
```

The first time takes a few minutes. It then says the address of each app and the code to sign in; `docker compose run --rm first-start code` says the code again, and with `--new` gives another one when a phone is lost. The apps open on your computer only, know nothing about you, and keep what you write in them. After an update of the code: `docker compose up --build`.

There is no assistant in it yet. When you want yours, do step 1 above: it asks its questions and starts a set of your own, empty.

## Thinking comes first

An assistant can build an app in an hour. That does not make it a good one. Before it builds anything, yours works out with you what result you want, what really produces it, **whose knowledge should be behind it** (a coach you follow, books you trust, an official table), how this kind of app usually fails, and how you will both know that it works. It ends with one page that you say yes to, or with "you do not need an app for this". Without that page, the command that creates an app refuses.

Six of these pages to read: [training](apps/training/WHY.md), [money](apps/money/WHY.md), [food](apps/food/WHY.md), [jobs](apps/jobs/WHY.md), [housing](apps/housing/WHY.md), [clothes](apps/wardrobe/WHY.md).

## What makes it work

- **A profile** holds who you are and what must always be respected. No app is written for one person.
- **A life folder** holds the why: your direction, your situation, your decisions. Plain text that you can read and correct.
- **Apps** hold the numbers. Each one is a set of screens for you and a set of tools for your assistant, on the same data.
- **Knowledge** comes from whom you choose. Videos, articles, books and notes become statements you can question, each with its date, its place and the exact words behind it, checked by a program. An app can hold it: a screen then shows whose an advice is, and your assistant answers from it on your phone.
- **Work on your computer** feeds an app that must look outside. Your computer reads the sources, your own assistant sorts them with no tool in hand (Claude Code only, for now), and your phone shows what is worth it. It never writes to anybody.
- **A site read for you**, when nothing official exists: with your own access, only reading, slowly, and it stops when the site says stop. The method is here, never a client.
- **A template** makes the next app, on the same base, from the page you agreed on.

## Your privacy

Your notes, your profile and your knowledge are never part of this project. They go to a private repository of yours, into your own apps, or nowhere: a guard refuses any push that would make them public. The apps listen on your computer only, until you ask for them on your phone: they then run on a [Railway](https://railway.com) account of your own, which you pay for, behind your code. There is no account to create here, and nothing is measured.

What you say to your assistant, and what it reads in your apps to answer you, goes to the company behind your assistant (Anthropic for Claude, OpenAI for Codex and ChatGPT), as in any conversation with it. No app can move your money: a bank is only read, once you connect it, and what it says is kept where the app is, on your computer or on that server of yours.

## For developers

`pnpm install`, `touch .local/developer` (so that nothing offers to set you up), `pnpm lw doctor`, then `pnpm verify`. [AGENTS.md](AGENTS.md) is the map, [templates/app](templates/app) shows a complete app in about 900 lines, and [CONTRIBUTING.md](CONTRIBUTING.md) says how to propose something.

[Apache 2.0](LICENSE)
