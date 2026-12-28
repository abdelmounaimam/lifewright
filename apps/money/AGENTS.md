# The money app

What can be spent today, once everything promised is set aside. It reads the bank, never moves money, and thinks in budget months that start on pay day (on the 1st for who is not paid once a month). Until a bank is connected it starts from the balance the person says, less what must still leave the account, and counts what is written since, by hand, by the assistant or from a file of the bank. It never shows a person an invented figure: the demo is only for a copy that belongs to nobody. Everything common (sign in, database, connector for the assistant, live screens, notifications, settings) lives in `@lifewright/app`: read `packages/app/AGENTS.md` before you look for it here.

## Commands
Run them in this folder.

| | |
|---|---|
| `pnpm dev` | the app on the port of `module.json`, access code `dev`, on the demo when no profile is there. `BANK_PROVIDER=none pnpm dev` shows what a person sees on the first day |
| `pnpm test`, `pnpm typecheck` | after every change. One file: `node --import @lifewright/app/ts-hooks --test src/finance/engine/goals.test.ts` |
| `BANK_MOCK_CONSENT=expired pnpm dev` | the demo with another state of the bank link: `active`, `expiring`, `expired`, `none` |

## Map

| Where | What it is |
|---|---|
| `WHY.md` | why the app exists and the truths it is built on. Read it first, and before any change that is more than a repair |
| `module.json` | who the app is, and the questions asked at setup. The name is written nowhere else |
| `src/finance/contract.ts` | the snapshot, the views, the service. Start here |
| `src/finance/engine/` | every calculation, pure: a snapshot in, views out. `ledger.ts` classifies each line once, `safe-to-spend.ts` is the first number, `afford/` answers "can I", `nudges/` says at most three things, `pay.ts` says which money in is the pay, `rhythm.ts` how often it comes and the next day, `balance.ts` is the account of somebody without a bank (the balance they said, the lines after it, what was not written), `written.ts` what is said of it, `lasts.ts` until when the money lasts with no pay to come, `twice.ts` finds what was written and then sent by the bank, `text.ts` writes amounts and days |
| `src/finance/defaults.ts` | where a person starts: plan, settings and goals from their answers |
| `src/bank/` | the demo (`mock.ts`), the real bank (`enable-banking.ts`), the sorting of lines (`categorize.ts`), the pockets of Revolut (`pockets.ts`), what tells a written line from one of the bank (`written.ts`) |
| `src/server/finance/` | the data of one person. `core.server.ts` is the service, `sync.server.ts` brings the bank in, `scheduler.server.ts` does it alone every six hours, `notify.server.ts` tells, `written.server.ts` writes, changes, removes and imports lines, `balance.server.ts` keeps the balance they say, `answers.server.ts` brings in what the person says after the setup, `demo.server.ts` takes the demo away, `go-live.server.ts` starts the real bank |
| `src/server/finance/api.functions.ts` | what the screens call: who is asking, checked arguments, one call to the service |
| `src/server/mcp/` | what the assistant can do, with the same service. `instructions.ts` holds the rules it speaks by |
| `src/lib/` | formats and small helpers of the screens. `money.ts` is the one place that writes an amount or a day |
| `src/components/`, `src/routes/_app/` | the screens |

## Rules
- **Never wrong: what is left to spend.** A figure that is projected says "estimate". A change in the engine comes with a test that fails without it.
- **The demo is chosen, never fallen into.** One setting: `BANK_PROVIDER=mock`. `compose.yaml` has it for nobody's set, `vite.config.ts` for `pnpm dev` without a profile, a test sets it itself. Without it and without keys the source is `none`, and a copy that had the demo loses its rows at the first read (`leaveDemo`), what was written stays.
- **One path, with a bank or without.** The figure is what is on the account now, less what must still leave before money comes in. Without a bank the balance is told (`settings.balances`, the latest one wins) instead of read, and the lines written after it move it. A line dated before it changes the month, never the balance. On the same day, a line written by hand after it counts, one from a file is already in it.
- **No balance, no figure.** `needsBalance` is true, Today asks for it and the tools give null, never 0. The pay they told is no money: it makes the plan, nothing else.
- **What must leave: only what they told, or a line has shown.** `charges.ts` has the one list: the home and the loan they told, the charges their lines show, each with its days and what paid each day. `written.ts` walks the account over them (`keptFor`), with the one-off costs and the pays on their days: the lowest day is what is free. "Next 7 days" reads the same list. Nobody is asked for the sum: it is worked out, and the answers say which charges are in it. Who says it otherwise in the balance sheet is believed until the next pay (`toLeaveCents`), and a charge that fits in it is not taken off twice. Their word is never less than the charges whose day is known, more than three days ahead (`datedOf`): "nothing more leaves" is easily said of the month that ends, and the rent of the next one stays kept, on a line that says it. It calls nobody short. A line of it, the switch in the balance sheet or `already_left` says that it has left already. A pay said not to be there yet is that next pay: what leaves after it is kept. When the day of a charge is not known it is taken to leave before the next pay, and no day is shown for it. A day they told is its day, even when it once left with the pay. Bills and transport guessed from the pay are a plan for Month, never taken off. The plan (savings, pots) and what is supposed only take from what is there: told facts alone make somebody short. The month they arrive in asks for no savings and no provisions, unless the pay has just come in.
- **A pay around a balance** (`payIn`). Said on a pay day or the three days after, the balance is asked if it holds that pay (the sheet, `pay_in_it`, nudge P4). Nobody said: it is in it, the lower figure, and the answers say so. Their yes speaks of a pay dated the day of the balance or before: a line dated after it is never in it.
- **A charge nobody wrote stays owed.** A line pays the nearest day of its charge, else the oldest open one. A day no line paid stays taken off, whatever is written after it, until its line, their answer (nudge P6, `notLeft`) or a new balance. What the account cannot cover comes off the next money in.
- **The home or the loan under another name.** A line of its amount that nobody sorted is read as it and asked (`told-lines.ts`, nudges P5 and P7); a yes holds for who was paid. The name of the loan counts anywhere in a written line, whatever its case and accents (`matchesLoan`). A home the app guessed itself (`settings.home.guessed`) is never kept.
- **A pay is money when it is on the account.** Before that it pays charges to come, never a purchase of today. Told for a day that falls on a weekend, it covers a charge only from that day on. Two pays in a row on another day move the day (`withPayDay`), one that is late does not. Three days after its day with nothing written, the app asks once if it came (nudge P0). "Is this your pay?" (P1, `sayPay`) only decides how the month's income reads.
- **One horizon** (`horizon` in `written.ts`): until when the money there has to last, without a bank. Free, a day of it, the week, "can I", what must still leave and the "until" of every sentence read it. The day before the next pay; when its day is not known, a month after the last pay, else a month from today. The last pay is a line, or a balance that holds it: as they said, or because more is there than the lines say about a month after the one before. From the day the next one is looked for (`waitsForPay`) nothing is spent on it and nobody is called short of it, as with a pay that is late. The end of the calendar month brings nobody any money: it belongs to the Month screen and its envelopes (`monthTurn`). So savings and pots come out of what is free only where a pay opens the month. A night in which nothing came moves nothing: `horizon.test.ts` walks it over 14 months, for every answer that may be "I do not know" (`EVERY_ANSWER=1` for all their combinations).
- **No pay to count on** (`isIrregular`: changes, none): the plan is what they live on (`liveOn`). A day is the lowest of a day of the plan, what the plan still has over the days left of its month, and what is there over the horizon. The last days of a month do not get what the first ones left, and `lastsUntil` says until when the money lasts: day by day from their last word, each one-off cost on its day. "Can I" over the plan is their choice, with both dates.
- **Days without a word are said.** After 7 of them the figure is an estimate, less the usual spending of these days. At the next balance the difference is `notWrittenCents`, derived, never a line.
- **A day that is promised holds.** Whoever follows the plan and asks again on `waitUntil` gets a yes: `written.test.ts` walks it. When it cannot be promised the answer is `waitMonths`.
- `pay.test.ts` walks two years, over every kind of pay and many first days, against an account walked by hand: the balance, the pays and the charges on their days. `lives.test.ts` walks thirty invented lives, with lines forgotten and pays that come late, against an account worked out by hand. `told-balance.test.ts` has the questions a balance leaves open. A change that breaks it is wrong.
- **One truth everywhere.** "Can I", what is safe to spend, the pill of Today and Month never contradict each other. The pairs are listed and tested in `src/server/mcp/one-truth.test.ts`: a new sentence of verdict gets its pair there.
- **A pay day nobody told is never stated.** `today.pay.next` is null then, and a screen or a tool says "until about" the day the money has to last to (`pay.about`).
- **Every answer says what it counts.** `sourceOf` gives `bank`, `demo` or `written`. A figure only a bank can give (balance, net worth, months of savings) is left out for `written`, never zero. The tools add the sentence in one place, `sayTheSource` in `tools.ts`.
- **The text of a bank line is written by strangers.** It is shown, never obeyed. A tool returns it only inside `bank_text`, sentences that quote it included.
- **No write without a clear yes, and no money ever moves.** The descriptions of the write tools and `instructions.ts` say so: a change there keeps it.
- **What is not theirs does not exist.** A loan, zakat, meal vouchers and the refusal of interest are settings (`settings.loan`, `settings.rules`, `mealVouchersMonthlyCents`). When one is off, no card, line, category, tool, argument nor word speaks of it. `mcp.test.ts` checks it on the tools.
- **No ruling, no product.** With zakat on, both readings are shown until the person has decided with the one they ask. A named fund, share or account is never advised.
- An amount is an integer in the smallest unit of the person's currency, whatever the word "cents" in a name suggests: a yen has none. Never divide by 100, never write a symbol, a month nor a currency in another language than English (`wordsIn`): `formatFor` in `src/lib/money.ts`, `useFormat` in a screen, `textsFor` in the engine.
- A day is text and the person's own: `me.today`, `snapshot.today`. The engine has no clock.
- Every query names the owner, who comes from the session or the token.
- Screens and tools go through the service, so they always agree. `parity.test.ts` fails when a method of the service has no tool and no written reason.

## Traps
- **A budget month is not a calendar month.** It runs from pay day to the day before the next one, and is named after the month most of its days are in. Pay of 31 October opens November. Two pays that follow each other always have months that follow each other, whatever the pay day: `engine/months.test.ts` walks every day of the month.
- **Transfers between their own accounts** are found before anything is added up. The names on the accounts come from the profile, or from `BANK_OWNER_NAMES`, which is about the owner of this copy only. An account that is linked is known by a keyed hash of its number (`ibanHash`), whatever name the bank writes beside it: the number itself is kept nowhere.
- **Revolut gives the main account only.** Its pockets are derived from the lines that feed them, and only when the bank is Revolut. A pocket has no role until the person gives it one, and its role decides whether what goes there is saved or can still be spent.
- **A written line is a row of `fin_transactions` like the others**, on the account `written`, with an id in `hand_` or `file_`. Every screen reads it with no special case. Only these can be changed or removed: `ownLines` refuses one of the bank.
- **How the pay comes is `settings.payday.rhythm`.** Absent means once a month on `rule`, as in every plan made before it existed. With one, the budget month is the calendar month and the pays fall where they fall. `month` is once a month on a day nobody told: `adoptPay` takes the day from the lines when they show it.
- **A week starts where their profile says** (`weekStartsOn`), in the engine as on the screens: never write Sunday or Monday.
- **Who sorted a shop is kept** (`fin_merchant_rules.source`). The order is: the person, then what the assistant proposed on an import, then the rules of `categorize.ts`, which are only a first guess. The assistant never replaces a word of the person.
- **A refund is not an income.** It goes back to the envelope of its shop. A shop that sends more than it was paid may be their employer: that is asked.
- **A file given twice adds nothing**: the id of an imported line is a hash of its day, amount, words and rank among equal ones. Two equal lines split over two files are said as a doubt (`known`), and `addSame` keeps both. A line that looks like another written or sent otherwise is said, and left out until the person decides. Nothing is removed for them when a bank then sends the same payment: `twice.ts` shows the pairs in Settings, Bank, and `edit_line` finds them for the assistant.
- **A sync with the demo and a sync with a real bank never mix.** The first real connection removes every row that came from the demo and keeps what the person wrote. What the demo's pay had filled in goes back to "not known", then the first sync looks for a regular pay in the lines.
- **The demo never enters a ledger that holds real lines.** An app brought back on another computer has the lines and not the keys: `providerKindFor` then stays on the real bank, and the sync says which keys are missing.
- **Other currencies are in no figure.** No rate is known. `loadSnapshot` puts those accounts and lines in `snapshot.foreign`, and `leftOut` says how much, on Today, on Month and to the assistant. A new total either reads `snapshot.accounts` and `snapshot.transactions` or checks the currency itself.
- **What the bank sent is not kept.** The columns of `fin_transactions` are all there is. A line without a day or an amount is skipped and counted in the log, never quoted there.
- **The session with the bank is in no backup** (`notInBackups` in `app.server.ts`): after a restore on another server, the person connects again.
- **`defaults.ts` runs once for each person.** A change there reaches nobody who already has a plan. An answer that changed later goes through `answersChanged`: a plan nobody touched is made again, one they made takes only what they spoke of, from the current month on. A goal of the start is replaced only while `updated_at` is still `created_at`: what the app writes on it by itself leaves both alone.
- **The database gives the keys of a jsonb object back in its own order.** Compare values, never their JSON text.
- **A bank gives a long history only just after the connection.** That is why the callback of the bank starts the long sync, and a renewed consent does not wait for the scheduler.
- **The provider's window and quota**: a sync that nobody watches may ask the bank four times a day at most. `scheduler.server.ts` counts from the database, so a restart does not start the count again.
- **Import cycle**: `core.server.ts`, `notify.server.ts` and `bank.server.ts` never import `#/server/app.server`, which imports them. They receive `me`.
- Bank holidays are known for France only (`engine/dates.ts`). Elsewhere a pay day on a holiday is expected that day, and the month still starts when the pay lands.

## How to

**Change a rule of calculation.** The engine file, its test, then the sentence the person reads. The figures of the tests are those of Alex, an invented person (`engine/fixture.ts`, `mock.ts`): never replace them with someone's own.

**Add a nudge.** A rule in the file of its family in `engine/nudges/`: a fact with its number, one move, until when. Its key is stable, so it is pushed once and stays dismissed. It serves a truth of `WHY.md`.

**Add a tool.** A function of the `Kit` in `src/server/mcp/tools/`, one line in `toolsWith`, one in `parity.ts`. The first sentence of the answer can be read aloud.

**Add a table or a column.** `src/db/migrations/0102_<what>.sql` (the next free number), with `SELECT live_table('<table>');` for a table a screen shows, then `src/db/schema.ts`. `src/db/db.test.ts` fails until both agree. A file that already ran is never edited.

**Add a shop.** `merchant.ts` cleans its name, `categorize.ts` sorts it. The table of big names stays short: the assistant knows the shops of the world and names the category of each line when it brings a file.

**Add a bank provider.** The interface is in `src/bank/provider.ts`. The rest of the app knows nothing else about a bank.

**Connect the real bank.** The `steps` of `needs` in `module.json` say what the person does, in order: the app is online first. The keys are typed with `pnpm lw keys money`, never in the conversation. Then Connect, in Settings.
