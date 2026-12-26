# Lifewright

**A life agent you build by talking to it.**

One assistant that knows you, and small apps that hold the facts of your life: what you eat, how you train, where your money goes, the jobs and homes you look for, what you wear. You talk to it, or you tap. Both write in the same place, and the screen moves by itself.

It is yours: it runs on your computer, your data stays with you, and it starts empty. It learns who you are by asking.

> Early days. Here today: the foundation, the setup, the way to build your own apps, to put them on your phone, to save what they hold and to update. Not yet: the apps that will come with it.

## Start

You need [Claude Code](https://claude.com/claude-code), and nothing else that you have to understand.

1. Open Claude Code and say:
   > Clone https://github.com/abdelmounaimam/lifewright into a new folder, read its CLAUDE.md, and set me up.
2. Answer its questions, about twenty minutes. "I don't know" is a good answer.

It installs what is missing, makes a private copy for you, starts the apps you chose and connects itself to them.

## What makes it work

- **A profile** holds who you are and what must always be respected. No app is written for one person.
- **A life folder** holds the why: your direction, your situation, your decisions. Plain text that you can read and correct.
- **Apps** hold the numbers. Each one is a set of screens for you and a set of tools for your assistant, on the same data.
- **Skills** do the work that no app can do for everyone: turning the videos of a creator you trust into knowledge you can question, looking for jobs or homes on your own computer.
- **A template** makes the next app. Say what you would like to follow: your assistant builds it on the same base.

## Your privacy

Your notes, your profile and your knowledge are never part of this project. They go to a private repository of yours or nowhere: a guard refuses any push that would make them public. The apps listen on your computer only, until you ask for them on your phone: they then run on a [Railway](https://railway.com) account of your own, which you pay for, behind your code. There is no account to create here, and nothing is measured.

What you say to your assistant goes to Anthropic, as in any conversation with Claude.

## For developers

`pnpm install`, `touch .local/developer` (so that nothing offers to set you up), `pnpm lw doctor`, then `pnpm verify`. [CLAUDE.md](CLAUDE.md) is the map, [templates/app](templates/app) shows a complete app in about 900 lines, and [CONTRIBUTING.md](CONTRIBUTING.md) says how to propose something.

[Apache 2.0](LICENSE)
