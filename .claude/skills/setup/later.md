# After the first app

The five rules of [SKILL.md](SKILL.md) hold here too. `pnpm lw doctor` says what is missing.

## An answer changed ("I moved")

1. Read what the profile says and what the app shows now, and ask only about what changes. "I moved" may touch the country, the time zone, and the answers of several apps: say which, they choose.
2. Write it in `profile/profile.json`, `pnpm lw profile check`, then `pnpm lw stop <id>` and `pnpm lw start <id>` for each app concerned. An app that is online: `pnpm lw deploy <id>`.
3. **Read it back in the app**, with its tool, or on its screen with them, and say it: "Doorstep now looks in Lyon and Villeurbanne." The latest word wins, over what was set in the app too. An app that still shows the old one is a fault: say so, change it in the app, and never say that it is done.
4. Commit.

## The questions that wait

The first lines of a conversation name them. The day they open the app or speak of it, offer them once, two or three at a time, the ones that serve what they are doing. Before you ask, read what the app has: they may have set it there. An answer or `null` goes in the profile, as above.

That day also, ask **whom they trust** for this subject where the `WHY.md` of the app says that they bring the source (a coach, a book, a professional): it is the answer that changes an app the most. "Nobody yet" is fine. A source to put in: the `distill` skill.

## The next app

Steps 3 to 7 of the setup, for this app alone. Add it to `modules` of the profile. More than three at once is noise.

- It needs a key: go through the `steps` of `needs` together, then `pnpm lw keys <id>` opens a page where they type it. You never see it. Some steps need the app online first: say so before they begin.
- It has a `worker`: it works on this computer, on their own Claude subscription. Read them `worker.does` and get a yes.
- What they want does not exist: the `first-principles` skill.
- They looked at the apps before with `docker compose up`: that set is apart, and what they wrote in it does not come along. Say it. If its ports are taken, the command says how to stop it.

## Someone else in the home

Each person has their own data and sees nothing of the others, and may use only some of the apps (`uses`). A label belongs to one person for good: given to someone else, it would open the data of the first one.

## How far a home is (Doorstep)

The app measures a straight line between two points and looks up nothing. You find the point of `dailyPlace`, with them:

1. Ask first: "To find it on the map I send the name of this place, and nothing about you, to <the service>. All right?" A public place or a street is enough: never the door number of someone's home.
2. France: `https://data.geopf.fr/geocodage/search?limit=3&q=<street, town>`, the official service (IGN). A place known by its name, a hospital or a school: add `&index=poi`. It writes the **longitude first**. Elsewhere: the official service of the country if you know one, else OpenStreetMap, `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&q=<street, town>`, with the header `User-Agent: Lifewright`, one request a second at most, and say that the data is "© OpenStreetMap contributors".
3. Say the name and the town that were found, and the street when there is one, and wait for their yes. Nothing found, or two that look alike: ask, never guess.
4. `update_search` with `dailyPlace`, `dailyLat` and `dailyLng` together. Without the tools, they type the two figures in Settings.

A home needs its own point too: from its advert, or its street looked up the same way with the same agreement (`update_home`). No travel time comes out of this.

## A private copy elsewhere

Without one, a broken computer means that their notes are lost. Offer it once the first app is used; no account is fine, and is an open question in `life/journal.md`.

- `gh auth login --web` (they sign in in the browser), then `gh repo create <name> --private --source . --remote origin`, and check that `gh repo view --json visibility` says `PRIVATE`. Never a fork: a fork of a public repository is public.
- Say before the first push what it holds: what they said, what you wrote for them, and the backups of what the apps record, their meals or their money. If they do not want these there, `backups/` goes in `.git/info/exclude` and stays on this computer.

## On their phone, or a bank

The apps open on this computer only. The `online` skill puts them on the internet: an account, and a little money each month. Offer it when they miss it, do not push it.
