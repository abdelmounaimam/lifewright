---
name: update
description: Brings a newer version of Lifewright into the person's copy. Use when a line at the start of the conversation says that nobody looked for a new version for a month, when they ask "is there anything new", "update yourself", or when an update was refused.
---

# Update

`life/`, `profile/`, `knowledge/`, `backups/`, `clients/` and `extensions/` are not part of the project: an update cannot touch them.

1. `pnpm lw update` says what is new, one line per change. Nothing is changed yet.
2. Say to the person, in plain words, what changes **for them**: two or three sentences, not the list. A fix they will never see does not need to be told. Ask whether you may do it.
3. Commit what is not committed, then `pnpm lw update --yes`. It saves what the apps hold, brings the version in, tries it with the profile and with the apps they made, starts the apps again and sends those that are on the internet. A few minutes.
4. `pnpm lw doctor`, and `pnpm lw check <id>` for one app. `pnpm lw assistant`: if it does not know which one you are, tell it. Say that it is done.
5. A new module or a new question in one they use: offer it, through the `setup` skill.

## When it is refused

Unless the message says otherwise, the copy is what it was, and the apps run with the data they had. The message says which of these it is.

- **"both changed: ..."** Someone changed a file of the project in this copy. Look at what they wanted (`git log -p -- <file>`), tell them, and decide together: keep their change, or the new version. Then merge by hand on a branch (`git switch -c update`, `git merge <version>`), run `pnpm install`, `npx vp check`, the tests, and only then bring the branch back in.
- **An app they made does not pass.** The frame changed under it. Same branch: read the changes of `packages/app/AGENTS.md`, correct the app in `extensions/`, run its tests.
- **"The apps on the internet do not all have it".** This computer has the new version and keeps it. Those online still run the one before, which works. Read why, and send them again with `pnpm lw deploy`.
- **Something else.** Do not insist and do not work around it. Say that the update waits, and what is known.
