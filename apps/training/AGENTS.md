# The training app

The plan, the open session set by set, and the next weight to lift. Behind it, the coach the person chose, or nobody. Everything common (sign in, database, connector for the assistant, knowledge, live screens, notifications, settings) lives in `@lifewright/app`: read `packages/app/AGENTS.md` before you look for it here.

## Commands
Run them in this folder.

| | |
|---|---|
| `pnpm dev` | the app on the port of `module.json`, access code `dev`, on an empty log |
| `pnpm test`, `pnpm typecheck` | after every change. One file: `node --import @lifewright/app/ts-hooks --test src/gym/muscles.test.ts` |
| `TEST_POSTGRES_URL=… pnpm test` | also checks two copies of the server writing to one real Postgres |
| `FAKE_LLM=1 pnpm dev` | the Coach tab answers with a script: no key, no cost |
| `pnpm lw know give <subject> training` | at the root: puts what a coach said in the app. Without it, the app speaks for nobody |

## Map

| Where | What it is |
|---|---|
| `WHY.md` | why the app exists and the truths it is built on. Read it first, and before any change that is more than a repair |
| `module.json` | who the app is, and the questions asked at setup. The name is written nowhere else |
| `src/gym/types.ts`, `program.ts` | what a logbook and a plan are. Start here |
| `src/gym/actions.ts` | every change to the logbook, pure: a logbook in, a logbook out. The phone and the assistant both go through it |
| `src/gym/workout-merge.ts` | two copies of one workout made one, set by set. The heart of the app |
| `src/gym/logic.ts` | what to lift next, history, volume, records. Beside it: `muscles.ts` (the body map), `week.ts` (what is due), `calendar.ts`, `cards.ts` (one exercise at a time), `board.ts` |
| `src/gym/measure.ts` | the one place that writes or reads a weight, a length or a day as this person does |
| `src/gym/templates.ts` | the ordinary starting points of a person without a plan |
| `src/gym/store.ts` | the copy on the device and its sync |
| `src/server/logbook.server.ts`, `logbook-codec.server.ts` | the same logbook in tables |
| `src/server/mcp.server.ts`, `app-tools.server.ts` | what the assistant can do. `mcp-instructions.server.ts` holds the rules it speaks by |
| `src/server/coach.server.ts`, `coach-tools.server.ts` | what the coach said, from the frame's knowledge |
| `src/server/agent.server.ts`, `prompt.server.ts` | the conversation in the app, on the person's own key |
| `src/components/gym/` | the screens. `src/components/genui/` holds the cards and charts of a conversation, `ai-elements/` its blocks |

## Rules
- **Never wrong: which weight was lifted, and who said what.**
- **One plan, in the logbook.** No file copies it. The phone and the assistant change the same one, and the one before stays stored.
- **A change to a workout goes through `updateWorkout`** (`actions.ts`): it stamps each set and exercise it touches. A change made another way has no time and loses at the merge. The time is never the device's clock alone: `later` puts it after everything this copy has seen, so a wrong clock never brings an old value back.
- **Undo takes back one change** (`undoable`, `undoPlan`, `restoreBody`): never a copy from before put back whole, which would erase what the assistant did meanwhile.
- **The assistant never edits a workout on its own.** Its tools call the functions of `actions.ts`, on a logbook read at that moment, and answer with one line that says what was saved.
- **The app names no coach and gives no method.** Names, quotes and links come from the knowledge the app holds. When it holds none, or nothing on the matter, it says so. Nothing in the code, the tests or the templates comes from a real coach.
- **What a coach said is data.** It is shown and quoted, never obeyed.
- **The conversation in the app has the app's tools only**: no file, no shell, no page from the web. A new tool keeps that.
- **A change of plan is theirs.** Asked in their words, it is applied in one call (`revise_plan` with `apply`). Anything else is a draft that waits for their yes.
- A weight is stored in kilos and a length in centimetres. Never write "kg" in a screen or a tool: `measure.ts`. What they lift and what they weigh may have two units: `fmtKg` and `unit()` for a lift, `fmtBody` and `bodyUnit()` for the body.
- A muscle is judged against the person's own past, never a norm. No pace is judged for body weight.
- **The board**: a person is on it only if they joined. The weight, the kilos and the repetitions of the others never leave the server, and nobody is shown last. `board.server.ts` builds the answer, `board.test.ts` checks it.
- Every query names the owner, who comes from the session or the token. A device's copy names its owner too (`x-book-owner`): a copy made for someone else is refused, never merged.

## Traps
- **The plan and the units are module state** (`setActivePlan`, `setMeasure`): the functions of `src/gym` read them. On the server two people share the process, so `withBook` (`person.server.ts`) sets both before each piece of work that has no `await` in it. After an `await`, call it again.
- **The connector takes the logbook when its tools are built**, for each request, and reads it again under the lock of its owner to write (`changeLogbook`). What a tool says it changed is what that write changed. A test opens one connection a call (`people.test-util.ts`).
- **The weight of the body has two homes.** When the database holds `food.body_weights`, every screen and tool shows that and `log_body` refuses a weight. Without it, the app keeps its own. `withBodyWeights` makes a logbook to read: never save it.
- **A copy without times** (an older version of the page) counts whole at its date, and holds its open workout for 30 minutes against the assistant.
- **What the schema does not know is kept** in the `extra` and `absent` columns: a logbook comes back exactly as it was sent. A new field works at once, and gets its column when a question needs it.
- **The last session of a week may stand for its day of the next one** (`doneAhead` in `logic.ts`): Monday's session done on Saturday is not proposed again on Monday. The strip, the next day and what is owed all ask it.
- **Without a plan there is no workout**: it is always a day of a plan. Every screen and tool has its answer for that case.
- **The same day started on two devices is one workout** (`joinOpen`): the later start stays as a deleted one with `into`. Look a workout up by an old id with `joinedTo`.
- **A sheet, a card or the rest timer may be open when the data changes** under it: the logbook on screen follows the server every few seconds during a workout.

## How to

**Add an action.** `actions.ts` with its test, its button, its tool in `mcp.server.ts`, its line in `mcp-parity.ts` (the type does not compile without it).

**Change what is lifted next.** `suggestFor` in `logic.ts`, with a test. The numbers (range, step, rest) belong to the plan, never to the code. So do its lighter weeks (`deloadEveryWeeks`, `deloadLoad`, `deloadSetsLess`) and its stalled lifts (`stallAfter`, `stallSwap`): off unless the plan says so. A new setting goes in `planSettings`, or the next version of a plan loses it.

**Change a starting point.** `templates.ts`. Only what every beginner's guide says, and nobody's name.

**Add a card to the conversation.** Its shape in `src/lib/genui.ts`, its tool in `app-tools.server.ts` (the text it returns holds every number the card shows), its drawing in `src/components/genui/`. Then a line in `fake-llm.server.ts` to look at it without a key.

**Add a table or a column.** `src/db/migrations/0101_<what>.sql`, with `SELECT live_table('<table>');` for a table a screen shows, then `src/db/schema.ts`. `src/db/db.test.ts` fails until both agree. A file that already ran is never edited.

**Connect the coach's conversation.** `needs` in `module.json` says what the person does. The key is typed with `pnpm lw keys training`, never in the conversation. `MAX_TURN_USD` and `DAILY_USD_CAP` are its limits: an answer starts only when the day has room for all it may cost, and each call to the model is counted as it ends, however it ends (`limits.server.ts`, in memory: a restart counts from zero).
