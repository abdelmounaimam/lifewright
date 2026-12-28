# The housing app

The search of a home to rent: the homes, the people written to, the visits, the papers, and what waits for the person today. It writes to nobody. Everything common (sign in, database, connector for the assistant, live screens, notifications, settings) lives in `@lifewright/app`: read `packages/app/AGENTS.md` before you look for it here.

## Commands
Run them in this folder.

| | |
|---|---|
| `pnpm dev` | the app on the port of `module.json`, access code `dev`, data in `.data/` |
| `pnpm test`, `pnpm typecheck` | after every change. One file: `node --import @lifewright/app/ts-hooks --test src/housing/engine/engine.test.ts` |
| `DATA_DIR=<folder> node --import @lifewright/app/ts-hooks src/housing/demo.ts <person>` | fills an empty local app with invented homes, for a look or a picture. It refuses a folder that already has some |
| `pnpm lw work housing` | reads the clients of this computer and sends what they give |

## Map

| Where | What it is |
|---|---|
| `WHY.md` | why the app exists and the truths it is built on. Read it first, and before any change that is more than a repair |
| `module.json` | who the app is, and the questions asked at setup. The name is written nowhere else |
| `src/housing/contract.ts` | what the app holds, with its limits, and what a client gives. Start here |
| `src/housing/engine/` | every rule, pure and without a clock. `same.ts` says whether two adverts are one home, `clashes.ts` whether two visits can both be made, `cost.ts` what is paid each month and on the day of the keys, `fit.ts` how a home stands against what they asked, `links.ts` what a pasted text holds, `words.ts` what a text names (an hour, a word looked for), `steps.ts` how far a contact went, `asked.ts` whether an answer they gave has left, `today.ts` what waits |
| `src/housing/rows.server.ts` | the rows of one person, and the adverts gathered into homes |
| `src/housing/views.ts` | rows in, what a screen and a tool read out |
| `src/housing/service.server.ts` | everything the app can do, for one person |
| `src/housing/api.functions.ts` | what the screens call: who is asking, checked arguments, one call to the service |
| `src/housing/mcp/` | what the assistant can do, with the same service. `instructions.ts` holds the rules it speaks by, `present.ts` what an answer looks like |
| `src/housing/eve.ts` | the notification of the day before a visit |
| `src/housing/text.ts` | the one place that writes an amount, a day, a surface or a distance |
| `worker/collect.ts` | reads the clients of this computer |
| `src/components/actions.ts` | every write of the screens, with what it says and its Undo |
| `src/components/fields.tsx` | the forms: a list of fields in, checked values out |

## Rules
- **Never wrong: the day, the hour and the address of a visit.** They are kept as they were given, with who gave them. The app completes nothing: the address of the advert is said to be the one of the advert, with its site, and a visit reads it from the advert it was made for, whatever joined the home since.
- **Nothing leaves.** Accepting, moving or declining a visit, and a message, are requests that wait for the assistant and can be taken back. It shows the exact text and waits for a yes. Until the visit itself says that it left, the first line of Today says that it did not, even when the assistant took it: a yes that everybody believes sent is a visit lost. A change of `instructions.ts` or of a tool's description keeps that.
- **What nobody said is null, and shown as "not said".** Never a zero, never an average. A total with something missing is a "total of what is said".
- **A distance is a straight line, and it says so.** A travel time exists only when someone gave it, with its means. No map service, no geocoding.
- **The words of strangers** (adverts, names, addresses, notes) are shown as text, and a tool returns them only inside `untrusted_text`, never in its first sentence.
- **Photos by address only.** The page asks the site for them; nothing is copied here.
- **The papers are names and "ready or not".** No field may ever take a paper or an official number.
- Every query names the owner, who comes from the session or the token. A day is text and the person's own: `me.today`.
- Screens and tools go through the service. `mcp/tools.test.ts` fails when a write has no tool.
- Green, amber and red only say a state: `StatusPill`.

## Traps
- **A row of `homes` is one advert, not one home.** An advert that shows a home already there has `joined_to`. Everything about a home (contact, visit, travel time) may point to any of its adverts: `rootOf` finds the home, `load` has already done it.
- **"Same" needs proof beyond the figures**: the same photos, text, or door and floor, on two different sites. The same rent and surface alone is a question, "may be there twice". So is a rent alone on one site beside a rent with charges a little higher on the other. Two adverts of one site are never joined alone: a site shows ten equal flats of one building. Joining two homes is worse than showing one twice, so every doubt asks: an address or a floor written in two ways, and an advert that is as surely two homes (`surelyIs`). A home the rule had joined is taken apart when a later advert puts it in doubt; one that a person joined is not.
- **A home that may be one they wrote for** is not written to without `again`: `maybeSame` says when they wrote.
- **An answer stays when two homes become one.** The one that was kept or refused stays, and the other becomes its link.
- **What a person wrote is never overwritten by a site.** `given` says who gave each fact. The worker fills the others, and a fact emptied by hand stays empty.
- **What is pasted is kept whole**, in `pasted`: `paste` finds its links, keeps the words around them with each one, and makes one home of a message without a link. The app reads nothing in it. The home stays `unread` until a fact is written, by the assistant or by hand, and its words are then shown under "What you pasted". A list carries them only while it is unread. No tool writes `pasted`.
- **An answer that names an hour is not a visit.** `namesHour` only asks the question: the day and the hour are written by who read them, with the words above the form. A visit offered for a time that has passed is refused: its year was read wrong.
- **A visit is a row, not a step.** "Visit offered" and "Visited" are read from the visits. With several people written to about one home, a visit goes to the last one something had happened with.
- **A contact without a step is a message that is ready**, not one that left.
- **A field a tool leaves out arrives as `undefined`**, and means "do not touch". Null means "not known after all". `named()` in the service drops the first.
- **The rent**: `rentAll` is with charges, `rent` without. A rent without a word on charges goes in `rent`, and the screen says "charges not said".
- **A request closes itself** when what it asked is done, whoever did it, and only then: a new hour does not close the no they asked for. Removing a visit or its home withdraws it, and bringing them back asks again.
- **Writes of one person go one after the other** (`alone` in the service): two devices, or a double call, find what the first one wrote. A method that only reads goes in `READS`.
- **`before` is what an Undo writes back**, whole: the facts, who gave each, and the adverts that were joined. The screens and `put_back` of `update_home` give it to `putFactsBack` as it came.
- **What was accepted stays in "Next" until its end**, what was offered until its hour.
- A surface is in square metres in the database and in the tools. Only a screen in the United States shows square feet.

## What a client gives

No client comes with the app, and it says so. The person makes one with their assistant, for themselves: the `site-client` skill, which looks at the official ways first. `worker/collect.ts` finds every `clients/<site>/client.ts` that has a read called **`homes`**, without arguments, and runs it. That read returns a list, and each home of it has:

| | |
|---|---|
| `id` | the site's own, the same from one day to the next. The app puts `<site>:` before it |
| `url` | the page of the advert |
| `title`, `place`, `address`, `lat`, `lng` | as the site writes them. An approximate point is left out |
| `rent`, `charges`, `rentAll`, `bills`, `deposit`, `fee` | numbers, in the person's currency. `rent` is without charges, `rentAll` with them |
| `surface`, `rooms`, `floor`, `furnished`, `energy`, `availableOn` | square metres, a number, a word, true or false, a word, a day `2026-01-31` |
| `has`, `hasNot` | short words: a lift, a bath. `hasNot` only when the page says there is none |
| `landlord` | `private` or `agency` |
| `photos`, `description` | `https` addresses, and the text of the page |

Only `id` and `url` must be there. What the page does not say is left out or null, never guessed. A field that is not in this list is refused. A photo that is not an `https` address, a photo after the 30th, a word that is too long and the end of a very long text are left out, and the home stays. The exact limits are `clientHomeSchema` in `contract.ts`.

- The read returns all it saw, without sorting: the app compares each home with what they ask today, and a rent raised in Settings shows at once what it lets in.
- An empty list counts as a quiet day only when every line of the client's `doctor` is ok. A home that is not in the shape is counted and said. A read that throws is said beside the site, and the others go on.

## How to

**Add a fact of a home.** `FACT_KEYS` and `factShapes` in `contract.ts`, a column (below), a field in `components/home-forms.tsx`, a line in `present.ts`. If it can tell two homes apart, `engine/same.ts` with its test.

**Change when two homes are one.** `engine/same.ts`, and a case in `engine.test.ts` for each side: one that must join, one that must not.

**Add a table or a column.** `src/db/migrations/0101_<what>.sql`, with `SELECT live_table('<table>');` for a table a screen shows, then `src/db/schema.ts`. The first test of `housing.test.ts` fails until both agree. A file that already ran is never edited.

**Add an action.** A method of the service, a line in `api.functions.ts`, an entry with its Undo in `components/actions.ts`, a tool, and its line in `mcp/parity.ts`.

**Add something that waits for the person.** `engine/today.ts`: its place in the order is how much it costs to be late.
