---
name: online
description: Puts the apps on the internet, on the person's own Railway account, so that they open on a phone and an assistant reaches them anywhere. Use when they say "I want it on my phone", "put it online", "can I use it away from home", "connect it to the Claude app", "to ChatGPT", when an app that is online must get a change, or when something is wrong with the apps that are online.
---

# Online

At the end, the person has: the address of each app on the home screen of their phone, notifications if they want them, and their assistant connected to the apps on every device. What the apps held on this computer went with them.

Before that, the apps must work here (`setup` skill). Nothing obliges anyone to go online: if they only use this computer, leave it.

## 1. Say what it means, and wait for a yes

In their language, in a few lines:
- **Where.** On Railway, a company that rents computers. The account, the project and the bill are theirs. Lifewright sees nothing of it.
- **What leaves this computer.** What the apps hold, and the profile. Not the `life/` folder, not the other files. Everything travels encrypted, and Railway, like any host, could technically read what it stores.
- **What protects it.** Each address is public, and only the sign in code opens it.
- **What it costs.** Railway's own price list decides: read https://railway.com/pricing now and say today's numbers, never from memory. Count 50 to 150 MB of memory for each app, 100 for the one database they share, and almost no processor. The offer without a card is a trial: it ends, and the apps stop with it.

## 2. What only they can do

- Make an account on https://railway.com, and choose the plan they agreed to. You never see the card.
- On this computer: install the command with their agreement (`npm install -g @railway/cli`), then run `railway login`. Its page opens, they accept.

## 3. Send

- Everyone who uses the apps lets go of them for these few minutes. Commit what is not (`git status`).
- `pnpm lw deploy`, or `pnpm lw deploy <id>` for some of the apps. The first time takes three minutes or so, then a minute for each app: say so before. If it stops halfway, run it again: it goes on from there.
- It closes each app here, moves what it holds, compares both sides, and only then leaves this computer's copy aside in `.data/<id>.before-online-<date>`, or in the database of Docker as `<id>_before_<number>` when the apps ran there. Do not delete it: say that it exists.
- `pnpm lw check <id>` for each app. It must say all good.
- Commit `profile/hosting.json`: it says where the apps are, and holds no secret.
- `pnpm lw backup`.

## 4. The phone

Send them the address in a way they can open on the phone (a message to themselves, a note). Then, one app at a time:
1. Open it in Safari (iPhone) or Chrome (Android), and type the code (`pnpm lw code`).
2. Put it on the home screen: on iPhone, Share, then Add to Home Screen; on Android, the menu, then Install or Add to Home screen.
3. Open it from there. In Settings, turn notifications on if they want some. On an iPhone they only exist for an app opened from the home screen.

Wait until they say that they see their data.

## 5. The assistant, on every device

It is done once for each app, on a computer, in the assistant they have on their phone. A paid plan may be needed: say it before.

**Claude**, at https://claude.ai:
1. Customize, Connectors, the + button, Add custom connector.
2. The name of the app, and its address followed by `/api/mcp`.
3. Connect: the page of the app opens, they type their code and accept.

It then works in the Claude app of their phone too. How many of these connectors a plan allows, and where the button is, changes: if the screen does not look like this, read https://support.claude.com/en/articles/11175166 and follow it.

**ChatGPT**, at https://chatgpt.com: where a connector is added by its address, and which plans may, changes often. Read https://help.openai.com/en/articles/12584461 that day, and tell them before they pay for anything: some plans cannot, or can only read. Then the same three things: the name, the address followed by `/api/mcp`, OAuth with the code. Nobody tried it yet with these apps: say so, and say what you saw.

**Another assistant**: the app is an MCP server over HTTP at the address followed by `/api/mcp`, with an OAuth sign in in the browser. If its page after the sign in is refused, it is that the app does not know the address of this assistant yet: `OAUTH_REDIRECT_ALLOW` holds them.

**You, on this computer**: your connector still points at an app that does not run here any more. `pnpm lw connect <id>` gives you the new address, and they type the code once more.

Prove it: ask them to say one thing to the assistant on the phone that writes in an app, and to look at it appear on the screen.

## Later

| What happens | What you do |
|---|---|
| an app changed, or an answer in the profile | `pnpm lw deploy <id>`. An answer alone takes a minute, without building again |
| a new version does not start | nothing is broken: the one before still runs. The command says why |
| a key of an app | `pnpm lw keys <id>`, then `pnpm lw deploy <id>` |
| "I lost my phone", or someone knows the code | `pnpm lw code --new`, then `pnpm lw deploy <ids>` with the ids it says, a minute for each. Until that is done the lost phone still opens what is online, so ask for the deploy in the same breath. Tell them too: a phone that stays offline can still show the last pages it kept, in each app, until that app is open online once; it then goes to the door and they are gone. If they hold another device that is signed in, they can start there: Settings, Sign out everywhere, in each app. Afterwards: the new code on each device, notifications on again, the assistant connected again (step 5), and its connectors removed on claude.ai or ChatGPT if the account of the phone was open there |
| they changed computer | clone their private copy, `pnpm install`, `railway login`: the codes and the rest come back by themselves |
| the command says that the app online holds rows this computer does not have | stop. Look at both with the person (the file it names, and the app here). `--replace` erases what is online: only on their clear word |
| they want to leave Railway | the steps below |

Leaving Railway, all the apps together, since they share one database:
1. Everyone stops using them: they close them on the phones and remove the connectors in their assistants. What is written online after the next step stays there.
2. `pnpm lw backup`, then take the apps out of `profile/hosting.json` and commit it.
3. `pnpm lw start`: each app has no data here, so its backup comes back by itself. They look at every app and say that all is there.
4. Before anything is deleted, look at the addresses online once more with them: nothing newer there than here.
5. They delete the project on railway.com themselves, some days later rather than the same day.

On Windows, none of this has been tried yet: say so before you start, and go one app at a time.

Never delete a project, a service or a database at Railway. It may hold the only copy of something: the person does it, after a backup you both looked at.
