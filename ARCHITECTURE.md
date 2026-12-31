# Architecture

The hub only reads and carries. Each project keeps its own agents, its own
add-only logbook and its own rules. The hub never decides anything by itself.

## Parts

| # | Part | What it does | Uses AI? | Touches a project? | Built in step |
|---|------|--------------|----------|--------------------|---------------|
| 1 | Projects (outside this repo) | Run their own agents and keep their own add-only logbook | Their own | They are the projects | n/a |
| 2 | Translators | One per project. Turn that project's log lines into feed lines. Read-only | No | Read only | 2 (a sample), Stage 2 (real) |
| 3 | Feed | The shared format every project is translated into | No | No | 2 |
| 4 | Feed checker | Accepts good lines, refuses bad ones with a plain reason | No | No | 2 |
| 5 | Hub store | The hub's own add-only record of feed lines and decisions | No | No | 3, 12 |
| 6 | Real feeds | Read each project's own commands and the crew file into the store. (The demo player of step 4 was cut in step 48) | No | Read only | 4, 48 |
| 7 | Village | The pixel-art plaza, houses, characters and the house chat's words | No | No | 5 to 10, 13, 14 |
| 8 | Ask dialog | Clicking a "!" opens that ask as an RPG dialog in the widget. (The desk screen of step 11 was cut in step 51; the web hub in step 57) | No | No | 11, 51 |
| 9 | Decision writer | Writes the owner's decision to the store first, then sends it | No | No | 12 |
| 10 | Decision door | Each project's own entrance for decisions. It re-checks with its own rules and may refuse | No | Only the project's own door | 12, Stage 2 (real) |
| 11 | Floating widget | An Übersicht widget that draws the village on the desktop as a small island over the wallpaper. Every 5 seconds it runs the catch-up and village-state commands; in between it animates on its own clock. A failed run shows every house with "no news" | No | No | 21 |
| 12 | Crew hook | Claude Code's SubagentStart/SubagentStop hooks run `scripts/hub/crew-hook.mjs`, which keeps `data/crew.json`: who on the crew is running, and how their last jobs ended. Locked and written whole, so runs starting at once never clash. Ported from build-board | No | No | 42 |
| 13 | Phone app | The hub's main face: the crew, the Hall, the Classroom and every project as 3D objects you tap. Plain JavaScript and Three.js in `phone/`, no framework | No | No | 61, 153, 159 |
| 14 | Hub server | Serves the phone app from the Mac, on loopback or a Tailscale address only. Pairing, a Face ID lock, live updates and phone notifications | No | No | 61, 75 |
| 15 | Crew chats | Start one agent in one project's folder with a fixed list of what it may do. Anything past that list comes back as Allow or Deny | Claude Code, on the owner's plan | Only that project's folder | 54, 169 |
| 16 | Crew clock | Every 15 minutes: is anything due, and is there room in the plan's limit? Study, checks and improvement rounds start here | Claude Code, on the owner's plan | Its own project folders | 92, 98 |
| 17 | Classroom and notebook | What each agent is learning, the test that shows whether it helped, and the short lessons the whole crew shares | A small model on the Mac searches the notes | No | 168, 176, 177 |
| 18 | Posts | Shows a project's planned posts and carries the owner's OK or note back. The project does the posting | No | Only the project's own door | 186 |

## Flow

```
Project (own agent + own logbook)
     │  read only
     ▼
Translator ──► Feed line ──► Feed checker ──► Hub store (add-only)
                                                   │
                              ┌────────────────────┴───────────────┐
                              ▼                                    ▼
                          Village (pixels)                    Ask dialog
                  houses, manager, walkers, "!"          one ask, opened by its "!"
                                                               │
                                              owner clicks approve / reject
                                                               ▼
                                                        Decision writer
                                                     (store first, then send)
                                                               ▼
                                                     Project's decision door
                                              (re-checks with its own rules)
                                                               ▼
                                                  Answer shown in plain words
```

1. A project writes to its own logbook, as it always did.
2. A translator reads that logbook (read only) and turns each line into a feed line.
3. The checker refuses any line that doesn't match the format. The store keeps the good ones, add-only.
4. The village reads the store and shows what is happening. Nothing in the village invents status.
5. When something needs the owner, its house gets a "!" (red when urgent). The owner clicks it and the ask opens as a dialog.
6. The owner approves, or rejects with a note. The decision is written to the store first. If it can't be written, nothing is sent (H5).
7. The decision is handed to the project's own door. The project re-checks with its own rules and may refuse. The hub shows the answer.

The phone app and the desktop village are two views of the same record. The phone goes through the hub server; the village's `hub:*` commands read from disk. No project needs its own server running.

## The feed

One line per step. It says which project, which agent, which request, what step, what happened, and when. It works the same for a project with one agent or ten. The names and types below are the ones in `lib/feed/format.ts`, and a test keeps this table and the code the same.

| Field | Type | Needed | Says | Example |
|-------|------|--------|------|---------|
| project | text | always | Which project | `"boxcutter"` |
| agent | text | always | Which agent did it (`system` for plain code, like a gate) | `"builder"` |
| request | text | always | Which request or job | `"REQ-014"` |
| step | text, one word | always | What step, in one short word | `"gate_decision"` |
| what | text | always | What happened, in one plain sentence | `"Over the limit, sent to a person"` |
| status | one of the six below | always | How the village should react | `"needs_human"` |
| when | text, UTC time ending in `Z` | always | When it happened | `"2026-10-05T14:03:11Z"` |
| id | text | always | The project's own line number. No two lines of one project share it | `"41"` |
| refers_to | text | optional | The `id` of an earlier line this one is about | `"40"` |
| choices | list of `{ id, label }` | waiting lines only | What the owner may do. A `needs_human` line must list at least one; no other line may | `[{"id":"approve","label":"Approve"},{"id":"reject","label":"Reject"}]` |
| urgent | true or false | optional | The project marks it urgent | `true` |
| details | any JSON | optional | Extra information for the desk screen | `{"amount":250}` |
| demo | true or false | always | Always `false`: the hub takes only real activity, and refuses a line marked `true` (H10) | `false` |

**Status values**

| Status | Meaning |
|--------|---------|
| `working` | A normal step happened |
| `needs_human` | Waiting for the owner's decision |
| `result_ready` | Worth the owner's eyes, no decision needed |
| `done` | The request finished fine |
| `blocked` | A rule stopped it |
| `failed` | Something broke |

**Choices.** Each choice has an `id` (the short word carried to the project's door) and a `label` (the plain words on the button). The desk shows whatever a line lists. Stage 1 offers `approve` and `reject`. A choice with the id `reject` always needs a note (H7).

**What the checker refuses (H8).** A line is refused, with every problem listed in plain words, when: a needed field is missing; a field has the wrong type (the `id` `41` as a number instead of the text `"41"`, for example); a text is empty; a name starts or ends with a space; the step is more than one word; the status isn't one of the six; the time isn't a real UTC time written like the example; a field isn't in the table above (extra information goes in `details`); the choices break the rule in the table; or a line points at itself. An optional field is left out when there is nothing to say; an empty value in its place is refused. Nothing is trimmed, filled in or corrected.

**Where a feed lives.** Either a plain text file the project adds to, one JSON line per feed line, or a translator that reads the project's own logbook read-only. Both give the same lines to the same checker. (Settled in step 2, Q1.)

**How a project's logbook fits (example).** A logbook like this one has `id`, `logged_at`, `kind`, `request_id`, `refers_to` and `details`. A translator maps them to `id`, `when`, `step`, `request`, `refers_to` and `details` (the two line numbers become text), and fills in what the logbook doesn't say: `project`, `agent`, `what`, `status`, `demo`, and the `choices` on a waiting line. Its four kinds map like this: `gate_decision` (send to a human becomes `needs_human`, block becomes `blocked`, allow becomes `working`), `human_decision` (`working`), `refund_done` (`done`), and `refund_refused` (`blocked`). A kind or gate outcome the translator doesn't know is refused, never guessed. The project is not changed. Step 2 proves this with invented rows in that shape (`lib/feed/sample-translator.ts`); the real logbook is first read in Stage 2.

**A request's life.** A `needs_human` line opens it. It is closed by a later line for the same request, in the same project, that is either a decision (its `refers_to` points at the `needs_human` line) or a finish (its status is `done`, `blocked` or `failed`). If a request asks again with a new `needs_human` line, the newest one is the open one. The desk shows the open ones. (Settled in step 2, Q3.)

## What the desktop village shows

| The feed says | The village shows |
|---------------|-------------------|
| `working` | The agent works at its station; the window glows |
| `needs_human` | On the next round the manager knocks, the agent hands over the paperwork, the manager walks it to the desk, taps the owner and drops the stack. The stack grows. An exclamation mark shows above the computer |
| `result_ready` | The agent says "oh snap, master has to see this" and hands it over the same way |
| `urgent` | The agent walks out and takes it to the desk itself, smoking |
| `done` | A small celebration; the paperwork is stamped |
| `blocked` | A red alert emote over the house |
| `failed` | Sparks and smoke from the house |
| A feed the hub can't read | The house goes dark with a plain "no news" note |
| No news for an hour | Nobody is shown home; the house stays lit as a house with a project |
| No project in the house | A for-sale sign |
| Nothing going on anywhere | A small "all quiet" sign by the desk |

## Folders

```
phone/               the phone app: the stage, its rooms, sprites and icons
scripts/hub/         the hub server, the crew's chats and the hub:* commands
scripts/crew/        the crew's school: goals, tests, records
lib/feed/            the format and the checker
lib/store/           the add-only record
lib/hub/             the running hub: real feeds, the record, the clock
lib/village/         pixel engine, plaza, houses, characters, chat words
lib/desk/            what lies on the owner's desk, in the order asks are brought
lib/decisions/       the decision writer and the project doors
widget/              the floating widget's island and its install command
mcp/                 the MCP server for Claude sessions
config/              the list of projects and houses
tests/  e2e/         Vitest and Playwright
data/                the database file and the crew file (git-ignored)
private/             the owner's own notes (git-ignored)
```

The village is drawn on a plain canvas: no game library. The ask dialog and the chat box are ordinary web elements inside the widget, so they are easy to test and to reach by keyboard.

The floating widget is installed with `npm run widget:install` (optionally followed by `-- <widgets folder>`). It writes a small `agent-hub.widget` into Übersicht's widgets folder holding the command and two links back into this repo: `widget/float.js` (the island) and `dist/widget/` (the drawing code, step 20). So the widget always draws with the repo's current code; after changing the village, `npm run build:widget` updates it.

## Test standards

### Never fails

Feed checker, store, decisions, the ask dialog, and the village's state (what the village believes is happening).

- Ordinary tests: Vitest, plus Playwright for the phone app (`e2e/versions/`) and the widget (`e2e/widget-package.spec.ts`).
- Tests make up their own lines in fixtures, never shown in the app: no AI calls and no network, so tests are fast, free and give the same result every time.
- Each test names the rule it checks by ID (see `RULES.md`), for example "H5: a decision that can't be written is not sent".

### Looked at by the owner

The art: how the plaza, houses, signs and characters look and move.

- Playwright screenshot tests catch accidental changes.
- Whether it looks good is the owner's call, step by step.
