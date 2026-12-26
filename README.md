# Lifewright

**A life agent you build by talking to it.**

One assistant that knows you, and small apps that hold the facts of your life: what you eat, how you train, where your money goes, the jobs and homes you look for, what you wear. You talk to it, or you tap. Both write in the same place, and the screen moves by itself.

It is yours: it runs on your computer, your data stays with you, and it starts empty. It learns who you are by asking.

> Early days. Here today: the foundation, the setup, the way to think through and build your own apps, to put them on your phone, to save what they hold and to update. Not yet: the apps that will come with it.

## Start

You need [Claude Code](https://claude.com/claude-code), and nothing else that you have to understand.

1. Open Claude Code and say:
   > Clone https://github.com/abdelmounaimam/lifewright into a new folder, read its CLAUDE.md, and set me up.
2. Answer its questions, about twenty minutes. "I don't know" is a good answer.

It installs what is missing, makes a private copy for you, starts the apps you chose and connects itself to them. With or without [Docker](https://www.docker.com): it looks at what your computer has, and you can change your mind later. What your apps hold goes with them; Claude, notifications and a bank are then connected again.

### Or only look at the apps, with Docker alone

An up to date Docker Desktop, or Docker Engine 28 or later with Compose 2.20.3 or later, and nothing else. With an older engine, the other computers of your network could reach the apps.

```
git clone https://github.com/abdelmounaimam/lifewright
cd lifewright
docker compose up
```

The first time takes a few minutes. It then says the address of each app and the code to sign in; `docker compose run --rm first-start code` says the code again. The apps open on your computer only, know nothing about you, and keep what you write in them. After an update of the code: `docker compose up --build`.

There is no assistant in it yet. When you want yours, do step 1 above: it asks its questions and starts a set of your own, empty.

## Thinking comes first

An assistant can build an app in an hour. That does not make it a good one. Before it builds anything, yours works out with you what result you want, what really produces it, **whose knowledge should be behind it** (a coach you follow, books you trust, an official table), how this kind of app usually fails, and how you will both know that it works. It ends with one page that you say yes to, or with "you do not need an app for this". Without that page, the command that creates an app refuses.

Five of these pages to read: [training](apps/training/WHY.md), [money](apps/money/WHY.md), [food](apps/food/WHY.md), [jobs](apps/jobs/WHY.md), [housing](apps/housing/WHY.md).

## What makes it work

- **A profile** holds who you are and what must always be respected. No app is written for one person.
- **A life folder** holds the why: your direction, your situation, your decisions. Plain text that you can read and correct.
- **Apps** hold the numbers. Each one is a set of screens for you and a set of tools for your assistant, on the same data.
- **Knowledge** comes from whom you choose. Videos, articles, books and notes become statements you can question, each with its date, its place and the exact words behind it, checked by a program. An app can hold it: a screen then shows whose an advice is, and Claude answers from it on your phone.
- **Work on your computer** feeds an app that must look outside. Your computer reads the sources, your own Claude sorts them with no tool in hand, and your phone shows what is worth it. It never writes to anybody.
- **A site read for you**, when nothing official exists: with your own access, only reading, slowly, and it stops when the site says stop. The method is here, never a client.
- **A template** makes the next app, on the same base, from the page you agreed on.

## Your privacy

Your notes, your profile and your knowledge are never part of this project. They go to a private repository of yours, into your own apps, or nowhere: a guard refuses any push that would make them public. The apps listen on your computer only, until you ask for them on your phone: they then run on a [Railway](https://railway.com) account of your own, which you pay for, behind your code. There is no account to create here, and nothing is measured.

What you say to your assistant goes to Anthropic, as in any conversation with Claude.

## For developers

`pnpm install`, `touch .local/developer` (so that nothing offers to set you up), `pnpm lw doctor`, then `pnpm verify`. [CLAUDE.md](CLAUDE.md) is the map, [templates/app](templates/app) shows a complete app in about 900 lines, and [CONTRIBUTING.md](CONTRIBUTING.md) says how to propose something.

[Apache 2.0](LICENSE)
