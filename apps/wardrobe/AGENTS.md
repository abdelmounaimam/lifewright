# The app for clothes

A rack of pieces a person chose, outfits made of them, a picture of the person wearing one, friends who say which is best, and the list of what is worth buying. Everything common (sign in, database, connector for the assistant, live screens, notifications, settings) lives in `@lifewright/app`: read `packages/app/AGENTS.md` before you look for it here. The conversation loop is `@lifewright/chat`.

## Commands
Run them in this folder.

| | |
|---|---|
| `IMAGE_MOCK=1 FAKE_LLM=1 pnpm dev` | the app with pictures it draws and answers it holds: no key, no cost. Access code `dev`, data in `.data/` |
| `node --import @lifewright/app/ts-hooks src/demo/fill.ts dev` | fills `.data/` with an invented wardrobe, the app stopped. A second name dresses the first |
| `pnpm test`, `pnpm typecheck` | after every change |

Never run a test or a trial with a real key: a picture is paid by the person. `IMAGE_MOCK=1` and `FAKE_LLM=1` go through everything but the two services, and `providers.test.ts` answers in their place.

## Map

| Where | What it is |
|---|---|
| `WHY.md` | why the app exists and the truths it is built on. Read it first, and before any change that is more than a repair |
| `module.json` | who the app is, the keys it can use, the questions asked at setup. The name is written nowhere else |
| `src/*/contract.ts` | what each part holds, its limits, what is sent. Start there. No server code in them: the browser reads them |
| `src/rack/` | the pieces. `address.server.ts` opens an address of the web safely, `page.server.ts` reads the page of a shop, `rack.server.ts` is the service, `sizes.ts` and `search.ts` are pure |
| `src/profile/` | the person: photos, body, sizes, taste, and what they chose. `figure.ts` draws the figure of the proportions |
| `src/pictures/` | a picture, from the price to the file. `prices.ts` has every model and price, `money.server.ts` the month, `refuse.ts` what is never drawn, `prompt.ts` the words, `providers.server.ts` the two services, `generation.server.ts` one picture, `queue.server.ts` who is next, `markers.server.ts` where each piece is |
| `src/outfits/` | outfits, collections, the list to buy |
| `src/friends/` | links to vote (`votes.server.ts` for the owner, `visitor.server.ts` for a stranger), and someone of the copy who dresses someone else. `access.server.ts` says who may work on whose rack |
| `src/stylist/` | the conversation: `rules.ts` what the model is told, `tools.server.ts` what it can do, `run.server.ts` one answer, `fake.server.ts` the written answers |
| `src/*/*.functions.ts`, `src/routes/api/` | what the screens call, checked, with who is asking |
| `src/server/mcp/` | what the assistant can do, with the same services. `parity.ts` names the tool of every function |
| `src/components/`, `src/routes/` | the screens |
| `src/demo/` | an invented wardrobe, drawn by the app |

## Rules
- **No picture without its price agreed.** Whatever makes one takes `agreedUsd`, and the service refuses when it would cost more. The stylist of the app never makes one: the person's tap does.
- **Dollars are written by `usd`, days by `useFormat`**, one form for everyone. A price is said to the cent (`usdLeft` never rounds up what is left) and agreed to the cent (`isMore`); what is counted keeps every figure.
- **The latest word wins.** The app keeps what they change over an answer of setup; `answersChanged` drops it when they tell their assistant something newer. A new question that Settings can change goes in `CHOICE_OF` or `SIZE_OF`.
- **null is "not said yet"**, never "nothing" nor zero. The screens say `NOT_SAID`, the stylist and the assistant hear it (`not_said_yet`), and an empty field is written as null (`src/lib/answers.ts`). A question of `module.json` has no default, or the app could not tell an answer from a silence.
- **The first visit asks only what setup knows nothing of** (`toAsk`), a step that was passed stays passed (`passed`, on the server), and the welcome shows what is known to be corrected. What serves the pictures alone (who they are, 18 or over, what a month may cost) is asked at the first picture, once: `FirstPicture`, which `useMaking` opens. A new button that makes a picture goes through `make`.
- **Nothing is paid before they said what a month may cost**: no picture, no photo looked at, no screenshot read. The services refuse, whatever the screen.
- **Nothing goes past the limit of the month.** A picture is counted from the moment it waits. The count and the row are written under one lock a person (`moneyOf(me).lock()`), so a hundred taps change nothing. What was billed is written the moment the service answers. When the service may have billed and does not say how much (a cut, an answer without its count), the provider gives `usd: null`: the expected price is counted, marked uncertain, and the person hears that it may have been paid. `costOf(outfit)` adds what an outfit cost, its markers too.
- **A cut is never tried again alone.** A line cut after the question left, or a server that stopped, may have been billed: the price is counted as uncertain, it is said, and the person asks again.
- **"I am 18 or over, and the photos I add are of me"** is checked in the services, before a photo is read and before a picture is asked for. No tool says it in their place.
- **The person is drawn as they are.** `prompt.ts` says it for each kind of photo, and its test holds it. Nothing slims, tones or lightens anyone.
- **What is never drawn is decided in one place**, `refusal` of `refuse.ts`, on every text that goes into the prompt. `inputOf` makes the object that is sent, `makePicture` has it judged just before the call, and the same check runs earlier so that the person hears it before waiting. A new text in the prompt goes through `inputOf`, or it is not checked. A list of words always lets something through: `ALWAYS` closes every prompt with one adult, dressed, no nudity, their own face and body.
- **A photo that is not of an adult is never kept.** It is judged before it is written, and nothing on the screen or in a tool passes over the answer.
- **A photo of themselves that is removed is erased**, with every row that names it, and one still being checked at that moment is not kept. `PHOTOS_GONE` holds the words: gone from the app, still in the backups already made. Never say more than that (`packages/app/AGENTS.md`, Pictures).
- **One page, read once, plainly.** `page.server.ts` walks it forward once, up to a ceiling of size: never a pattern over the whole text of a page, one that goes back costs minutes. A page that refuses gets no second way: a screenshot does it. Every address is checked, each redirect too, and the connection goes to the address that was checked.
- **A stranger with a link** sees the pictures that were chosen, and the names and colours of the pieces. Never a price, a shop, its address or its photo, never a name nobody typed. A link that is closed answers one sentence. Votes are counted by network, and a home in IPv6 is one network (`networkOf`).
- **Someone who dresses someone** sees their rack, side and sizes, and the pictures of what they made. Never a measurement, a photo of the person, a private note, nor what an owned piece cost: `mayPicture` decides for pictures, `pieceFor` for the rest. They add, and they change, remove or bring back only what they added themselves (`mayChange`, `mayRemove`). Before a new field leaves for them, ask whether it helps to dress someone. When the owner ends it, what still waits is taken out of the queue, and `makePicture` asks for the permission again just before the photos are read.
- **The stylist's day is read from its rows** (`stylist_runs`), so a restart does not start it again. An answer left in the middle is counted too: the `finally` of `run.server.ts` closes the loop, which gives its count.
- **The words of shops and strangers** go to the assistant inside `untrusted_text`, on one line.
- **The stylist shows only what exists**: a piece of the rack, a link that a search gave or that the person pasted.
- Every query names the owner. Someone else's rack goes through `whose(me, forOwner)`.
- Every write has its way back, on the screen and in the tools, and what is not there is said, never passed over.

## Traps
- **Inside a transaction, use `me.within(tx)` and nothing else.** A function that asks `server.getDb()` there waits for ever on the database of a computer, which does one thing at a time.
- **An outfit is a snapshot.** Its pieces keep the name, colour, price and photo of the day. `here` says whether the piece is still on the rack.
- **The same bytes are one file.** Two drawn pictures of the same clothes have the same id: a test that compares them needs two different drawings.
- **A database id in a row keeps a file.** The frame looks for the id of a picture in every column: never write one where it is not needed.
- **The price of a model changes.** `prices.ts` only, with the day it was read. A model set by hand (`IMAGE_MODEL`) is counted at the prices of that file.
- **Postgres refuses the character NUL.** Every column of text and JSON goes through `storable` (`src/lib/plain.ts`), which takes it out. A new one is made the same way in `schema.ts`.
- **iPhones give HEIC to a page that asks for any image.** Ask for `image/jpeg,image/png,image/webp`.

## How to

**Add something the person can do.** A method of a service, one line in its `*.functions.ts`, a tool, one line in `parity.ts`. `mcp.test.ts` fails when a function has no tool and no written reason.

**Give the stylist a voice.** `pnpm lw know give <subject> wardrobe`. It then searches what that person said, and quotes it with its link.

**Add a table or a column.** `src/db/migrations/0101_<what>.sql`, with `SELECT live_table('<table>');` for a table a screen shows, then `src/db/schema.ts`. A file that already ran is never edited.

**Test on Postgres.** `DATABASE_URL=postgres://… pnpm test` with an empty database for each file: the tests that count taps and votes only prove it there.
