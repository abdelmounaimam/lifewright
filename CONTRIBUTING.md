# Contributing

Work on a copy that is not your life: a fork is public. `mkdir -p .local && touch .local/developer` marks it. `pnpm install` and every `pnpm lw` command put in place the guard that refuses to push personal folders, in this clone only. Your own git hooks go on running after it; if this clone has a `core.hooksPath` of its own, it is left alone and the command says how to have both.

- **An app** starts with its `WHY.md`, written with the `first-principles` skill in `apps/<id>/`: whose knowledge, which truths, how it fails. A proposal is that page, before any code. Then `pnpm lw new <id> --name "..." --tagline "..." --core`. It must be useful to someone who shares neither your country, your faith, your body nor your bank. What depends on the person is a question in `module.json`.
- **Nothing personal**, yours or anyone's: `pnpm scan` looks for it, and reads your own words from `.local/private-terms.txt`.
- **Nobody else's content**: no transcript, no text taken from a creator, no copy of a site's data. A skill may help someone collect for themselves what they have the right to read.
- **A file, a drawing or a table that comes from elsewhere** has a licence that allows it here, a line at its top that says where it is from and that it was changed, and its notice in `THIRD_PARTY_NOTICES.md`.
- **No collector for a site that refuses them.** A skill that reads a site uses the person's own access, at a human pace, only reads, and stops when the site says stop.
- **An app more in `apps/`** needs no line in the Docker files: `pnpm lw new --core` writes `compose.yaml` again. If you added its folder another way, run `pnpm lw compose` (a test says so when it is forgotten). What an image may be made from is in `.dockerignore`, which lets nothing through but what it names.
- **It is for any assistant.** The rules are in `AGENTS.md`; the `CLAUDE.md` beside it only leads there. A skill is written in `.agents/skills`, then `pnpm lw skills` writes the page by which Claude Code finds it. Say "the assistant", and name a product only for a fact about that product. A support that nobody tried is not written as one.
- **Another program that judges what strangers wrote** (`tools/lw/engines.ts`) is offered once `node tools/e2e/judge.ts <it>` passed with an account and a real model. Codex and opencode are written and wait for that.
- `pnpm test:docker` for a change in the Docker files, in `tools/lw/run.ts`, `containers.ts`, `move.ts` or `deploy.ts`. It needs Docker, takes a few minutes, and removes what it made.
- `pnpm verify` passes before you ask for a review. It runs what the continuous integration runs, but for Docker.
