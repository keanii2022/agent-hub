# Plan

Every step of the hub, oldest first. One step per session. The step marked **current** is the one to work on.

- **Stage 1:** the pixel-art village, on made-up data.
- **Stage 2:** real projects, the desktop widget, chats with the crew.
- **Stage 3:** the lean hub, and the hub on the phone.
- **Stage 4:** the calm hub, and the crew's school.
- **Stage 5:** the 3D home. This is where it is now.

Part numbers match `ARCHITECTURE.md`. Rule IDs match `RULES.md`.

**How to use this file**

- A step is finished only when its "done when" is true, with proof shown (for example, test output).
- To tick a step: change its Status to `done`, tick its box, and mark the next step `current`.
- Statuses: `not-started`, `current`, `done`. Only one step is ever `current`.

## Stage 1: the village

**Milestones**

- **First look = steps 1 to 8.** One command opens the hub: the plaza, the human at his desk, the houses, all alive from scripted data.
- **The desk works = steps 9 to 12.** The manager's rounds, paperwork on the desk, the desk screen, and decisions.
- **Full village = steps 13 to 16.** Inside the houses, urgent walkers, controls, and a safe public README.

Stage 1 makes no paid AI calls and no network calls. All data is scripted and marked demo.

---

- [x] **Step 1: Skeleton**
  - **Status:** done
  - **Goal:** Start the project: git, Next.js with TypeScript, Vitest, Playwright, one sample test for each, and one command (`npm run hub`) that starts the hub. Nothing else.
  - **Done when:** both sample tests pass; `npm run hub` opens a page that says "Agent Hub"; `.env` and `private/` are excluded from git (checked with `git check-ignore`); no AI or game packages are installed.
  - **Scope:** repo root files (`package.json`, `tsconfig.json`, Next.js and Playwright config, `.gitignore`, `.env.example`, README stub), `app/` with one blank page, `tests/`, `e2e/`. The planning files in this folder go into the first commit, after the owner approves the diff.
  - **Dependencies:** none.
  - **Out of scope:** feed, store, art; creating the GitHub repo (stay local until the owner says push; it will be public).

- [x] **Step 2: Feed format** (parts 3 and 4)
  - **Status:** done
  - **Goal:** Write the shared feed format as code: types, plus a checker that accepts good lines and refuses bad ones with a plain-words reason. Settle open questions Q1 to Q4 and Q7 in `RULES.md`. Include one test where invented rows shaped like approval-desk's logbook (its four kinds) are translated into feed lines, to prove the format fits a real logbook.
  - **Done when:** good example lines pass; each kind of bad line (missing field, wrong type, bad time, unknown status) is refused with a plain reason (H8); tests show the same format works for a project with one agent and one with ten; the invented approval-desk-shaped rows translate into valid lines; the feed table in `ARCHITECTURE.md` matches the code.
  - **Scope:** `lib/feed/` (format, checker, sample translator for invented rows), `tests/feed/`, the feed section of `ARCHITECTURE.md`, open questions in `RULES.md`.
  - **Dependencies:** step 1.
  - **Out of scope:** reading approval-desk's real database or files; any storage; any art.

- [x] **Step 3: Hub store** (part 5)
  - **Status:** done
  - **Goal:** The hub's own add-only record, in SQLite (Node's built-in one, as approval-desk does). It keeps the feed lines the hub has seen. Same idea as approval-desk's logbook: lines can be added, never changed, deleted or overwritten. Lines the checker refuses are not stored.
  - **Done when:** adding a line works; changing, deleting and overwriting a line all fail (H4); a refused line is not stored; adding the same line twice stores it once.
  - **Scope:** `lib/store/`, `tests/store/`, `data/` (the database file, git-ignored).
  - **Dependencies:** step 2.
  - **Out of scope:** the decisions table (step 12); any screen.

- [x] **Step 4: Scripted demo data and player** (part 6)
  - **Status:** done
  - **Goal:** Invented, scripted feeds in the shared format: an approval-desk-style house with one agent, and a team house with three agents (its project name is settled in Q5). A player feeds them into the hub's store on a clock. When the hub opens, it first fills in the recent past so the village is already busy, then keeps playing new events. Every line is marked demo.
  - **Done when:** starting the hub loads the demo; running it twice gives identical data; every line is marked demo (H10); a read-only route lists recent events; the tests run with the network off (H11).
  - **Scope:** `lib/demo/` (scripts and player), one read-only route under `app/api/`, `tests/demo/`.
  - **Dependencies:** steps 2 and 3.
  - **Out of scope:** reading real projects; any art.

- [x] **Step 5: Pixel engine** (part 7, base)
  - **Status:** done
  - **Goal:** Draw the pixel screen with a plain canvas: a small fixed-size screen scaled up sharp, a dusk colour palette, a small pixel font, drawing helpers, an animation clock, and pause. Built fresh in this repo; ideas come from approval-desk's village prototype, no files are copied unless the owner decides so (see `DECISIONS.md`).
  - **Done when:** a test page draws the palette, sample text and a sample sprite; it stays sharp (no blur) at 2x and 3x; a Playwright screenshot test passes; pause stops the animation.
  - **Scope:** `lib/village/engine/`, one throwaway test page (`app/lab/`), `tests/` and `e2e/`.
  - **Dependencies:** step 1.
  - **Out of scope:** the plaza, houses, characters, any feed data, any game library.

- [x] **Step 6: Plaza and the human desk** (part 7)
  - **Status:** done
  - **Goal:** The main community area: ground, paths, trees, plants, and clutter (broken robot arms, cigarette butts). The human desk sits in the middle, with the human (the robot's human cousin) always at his computer, typing. The home page shows it.
  - **Done when:** `npm run hub` shows the plaza with the human at his computer; the human animates (typing, small idle moves); the computer can be reached by keyboard and by click (it does nothing yet); a screenshot test passes.
  - **Scope:** `lib/village/plaza/`, `lib/village/characters/human`, `app/page.tsx`, `e2e/`.
  - **Dependencies:** step 5.
  - **Out of scope:** houses, the manager, the desk screen, any feed data.

- [x] **Step 7: Houses and signs** (part 7)
  - **Status:** done
  - **Goal:** Houses placed around the plaza from one list (project name, sign style, outside props). Each has a Vegas-style neon sign with its name, in a style that fits the project, and props that fit it (for example a box and a box cutter left outside for boxcutter). A path runs from the desk to every house. Houses can be for sale (empty, with a sign). Adding a house means adding one entry to the list, plus props if they are new. Settle Q5.
  - **Done when:** the plaza shows the approval-desk house, a team house, and two for-sale houses, each reached by a path; each sign shows its name; a test adds a fifth house by editing only the list.
  - **Scope:** `lib/village/houses/`, `config/houses`, `tests/`, `e2e/`.
  - **Dependencies:** step 6.
  - **Out of scope:** reacting to the feed (step 8); insides of houses (step 13).

- [x] **Step 8: The village comes alive from the feed** (part 7)
  - **Status:** done
  - **Goal:** Houses react to the hub's record. Windows glow when an agent is working. The number of residents follows the feed, and can change. A house with no news for a while goes dark with a plain "no news" note, and one broken project never stops the others (H9). Every house on demo data shows a DEMO tag (H10).
  - **Done when:** playing the demo makes windows glow and go dark on schedule; changing the agent count in a script changes the residents; a house whose feed fails goes dark while the others keep running; the DEMO tag is visible; tests check the village state, not just pixels.
  - **Scope:** `lib/village/state/` (feed to village state), house drawing updates, `tests/`, `e2e/`.
  - **Dependencies:** steps 3, 4 and 7.
  - **Out of scope:** anyone walking around; the desk screen.

- [x] **Step 9: The manager's rounds** (part 7)
  - **Status:** done
  - **Goal:** The manager character walks the paths from the desk to each house in turn, knocks, waits, moves on, and walks back to the desk. The route comes from the house list, so a new house joins automatically. At this step nothing is handed over yet.
  - **Done when:** the manager visits every occupied house in order and returns; for-sale houses are skipped; a test shows a new house joins the route with no code change.
  - **Scope:** `lib/village/characters/manager`, route logic, `tests/`.
  - **Dependencies:** steps 7 and 8.
  - **Out of scope:** handover, paperwork, the exclamation mark, urgent walkers.

- [x] **Step 10: Handover and the paperwork stack** (part 7)
  - **Status:** done
  - **Goal:** When a house has something waiting for the owner (a request that needs a decision, or a result that is ready), the agent hands it to the manager at the door ("oh snap, master has to see this"). The manager walks it to the desk smoking, taps the owner on the shoulder ("here you go, master"), and drops a big stack. The stack grows with the number of waiting items. An exclamation mark shows above the computer until the desk is opened.
  - **Done when:** scripted "needs a decision" and "result ready" events play the full sequence; the stack size follows the waiting count; the exclamation mark shows, then clears when the desk is opened; tests check the sequence state.
  - **Scope:** village animation and state in `lib/village/`, `tests/`, `e2e/`.
  - **Dependencies:** step 9.
  - **Out of scope:** the desk screen (step 11); decisions (step 12).

- [x] **Step 11: Desk screen** (part 8)
  - **Status:** done
  - **Goal:** Clicking the computer, or pressing a key, opens the desk screen: a normal web page (not the pixel canvas) listing everything waiting from all projects, with who sent it, what it is, and how long it has waited. It also has a log of all events with filters by project and agent. Plain words only (H12). Look only; no decision buttons yet.
  - **Done when:** Playwright opens the desk from the computer and from the keyboard; it lists waiting items from at least three projects; the filters work; the log is in order; no rule codes appear on screen.
  - **Scope:** `app/desk/`, `lib/desk/`, `e2e/`.
  - **Dependencies:** steps 3, 4 and 10.
  - **Out of scope:** approve and reject (step 12); real projects.

- [x] **Step 12: Decisions from the desk** (parts 9 and 10)
  - **Status:** done
  - **Goal:** Approve, or reject with a note, from the desk; and mark a ready result as "seen". A decision is written to the hub's record first, then handed to the project's door. In Stage 1 the door is a stand-in per demo project that re-checks with its own scripted rule and may refuse. The hub shows the project's answer in plain words. Settle Q7.
  - **Done when:** Playwright tests pass for: approve accepted by the stand-in (the stack shrinks, the house reacts); reject without a note refused (H7); stand-in refuses and the reason is shown (H2); a second decision on the same request refused (H6); a record that can't be written means nothing is sent (H5).
  - **Scope:** `lib/decisions/`, a decisions table in `lib/store/`, buttons on the desk screen, `tests/`, `e2e/`.
  - **Dependencies:** step 11.
  - **Out of scope:** any real project; changing approval-desk; how decisions travel to real projects (Q6, Stage 2).

- [x] **Step 13: Inside the house** (part 7)
  - **Status:** done
  - **Goal:** Clicking a house opens its inside: the agents at work at their stations, showing their current step from the feed. Two or more agents get a bunk bed and a worn-out, hard-working look. Any number of agents (1 to 10) lays out sensibly. A for-sale house is empty. There is a way back to the plaza.
  - **Done when:** houses with 1, 3 and 10 agents all lay out; each agent's current step comes from the feed; the for-sale inside is empty; Esc or a back button returns to the plaza; it works by keyboard; screenshot tests pass.
  - **Scope:** `lib/village/interiors/`, `tests/`, `e2e/`.
  - **Dependencies:** step 8.
  - **Out of scope:** approval-desk's detailed scene (Stage 2); agents walking out (step 14).

- [x] **Step 14: Urgent walkers** (part 7)
  - **Status:** done
  - **Goal:** When the feed marks an item urgent, the agent leaves the house, walks the path smoking, taps the owner's shoulder, and drops its paperwork without waiting for the manager. Settle Q8.
  - **Done when:** an urgent scripted event triggers the walk; non-urgent items still go through the manager; the stack and exclamation mark behave as in step 10; a house shows that its agent is away while walking; tests check the sequence state.
  - **Scope:** `lib/village/characters/` and village state, `tests/`, `e2e/`.
  - **Dependencies:** steps 10 and 13.
  - **Out of scope:** new houses, new data formats.

- [x] **Step 15: Controls and access**
  - **Status:** done
  - **Goal:** A speed button and a pause key. Every clickable place is reachable by keyboard. A plain-words summary of the scene for screen readers. A check that no rule codes or ids show on screen (H12).
  - **Done when:** Playwright tests pass for: every clickable place reachable by keyboard; pause freezes the village; speed changes it; a text scan of every screen finds no rule codes.
  - **Scope:** controls and labels across `app/` and `lib/village/`, `e2e/`.
  - **Dependencies:** steps 11, 12, 13 and 14.
  - **Out of scope:** new features.

- [x] **Step 16: Safety check, README and demo**
  - **Status:** done
  - **Goal:** A check that fails if a secret or a banned kind of name is in a tracked file (H13). A README with screenshots and a short demo.
  - **Done when:** the check passes, and fails on a planted fake secret; a fresh copy runs from the README alone (`npm install`, `npm run hub`); the owner has read the README and confirmed nothing private is in it.
  - **Scope:** `README.md`, `scripts/check-public.ts`, screenshots.
  - **Dependencies:** all earlier steps.
  - **Out of scope:** new features; pushing to GitHub (the owner does that).

- [x] **Step 17: Clipboard on the human desk**
  - **Status:** done
  - **Goal:** A clipboard on the human desk that shows the owner's build board: one bar per project with done/total and the current step, read from each project's PLAN.md. The hub only reads; nothing on the clipboard changes a plan.
  - **Done when:** the clipboard opens from the desk by click and by keyboard; its numbers match the PLAN.md files in a test with a scripted plan folder.
  - **Scope:** `lib/village/clipboard.ts`, `app/`, `e2e/`.
  - **Dependencies:** steps 6 and 11.
  - **Out of scope:** editing plans from the hub.

- [ ] **Step 18: First real house: approval-desk**
  - **Status:** dropped (2026-12-09: approval-desk leaves the hub, see step 48)
  - **Waiting on:** approval-desk's own agent (its step 5), which needs API credits. The translator is built and merged; only the proof with ten real logbook entries is missing. Pick this up as soon as approval-desk has entries.
  - **Goal:** A read-only translator that turns approval-desk's logbook into the hub's feed format, so the first house shows a real agent at work.
  - **Done when:** the translator runs against approval-desk's seeded database and the village plays its last ten logbook entries; a test proves the translator never writes.
  - **Scope:** `lib/feed/translators/approval-desk.ts`, tests.
  - **Dependencies:** steps 2, 3 and 8.
  - **Out of scope:** any change inside approval-desk.

---

# Stage 2 plan

The village leaves the browser tab. It floats on the Mac desktop as a widget,
updates by itself, and takes the owner's decisions right there. Agents report
in through an MCP server and wake up only when the owner presses a button.

**What stays true in Stage 2**

- The hard rules in `RULES.md` do not change. Agents can report and read. They never decide.
- **Nothing wakes by itself.** No schedules. An agent runs only when the owner presses its house's run button.
- **Paid AI calls happen only on that button.** Tests never make one.
- **No server to start.** The widget and the MCP server are small one-shot programs that share the hub's record, the way build-board's two halves share plan files.
- **The web hub stays.** It is the version a stranger can run from the README. Web and widget draw with the same code.
- The widget is its own thing. It shares no code with build-board. Since step 29 it reads build-board's live crew file, read only (the owner asked on 2026-12-08).

**Milestones**

- **Floating village = steps 19 to 21.** The village sits on the desktop and moves by itself.
- **Hands-off loop = steps 22 to 24.** Decide from the widget, agents report in, one button wakes an agent.
- **Real village = steps 25 to 28.** Real houses, each with its own inside, a real door into approval-desk, and a README for all of it.

**Risks worth knowing**

- The village animates all the time; build-board mostly sits still. Step 21 is the proof that Übersicht keeps up. If it doesn't, the widget shows a slower village rather than none.
- Übersicht can freeze after sleep. Build-board's restart helper is the known fix.
- The web hub and the widget can both be open on one record. Step 19 has to prove they never write a line twice.

---

- [x] **Step 19: The hub without a server**
  - **Status:** done
  - **Goal:** Two one-shot commands that do what the running hub does. "Catch up" adds anything new to the record (the scripted days up to now, real feeds read again). "Village state" prints what the village should show right now. Both use the same code as the web hub, and nothing keeps running afterwards.
  - **Done when:** for one frozen moment, the command prints the same village state the web hub serves, checked by a test; catching up twice adds nothing twice; a test runs the web hub's code and the command on one record at the same time and no line is written twice.
  - **Scope:** `scripts/hub/`, a shared entry in `lib/` that the web hub and the commands both call, `package.json` scripts, tests.
  - **Dependencies:** steps 3, 4 and 8.
  - **Out of scope:** the widget; any change to how the village looks.

- [x] **Step 20: Drawing code the widget can load**
  - **Status:** done
  - **Goal:** Package the village's drawing code (engine, plaza, houses, characters, insides) as plain JavaScript a desktop widget can import. It is built from the same source the web page uses. No second copy to keep in step.
  - **Done when:** one build command makes the package using only tools already in the stack; a test draws the frozen plaza from the package and it matches the web picture pixel for pixel.
  - **Scope:** the build script, the package's output folder (git-ignored), tests.
  - **Dependencies:** steps 5 to 10, 13 and 14.
  - **Out of scope:** Übersicht; any change to the look.

- [x] **Step 21: The floating village widget**
  - **Status:** done
  - **Goal:** An Übersicht widget that draws the village on the desktop with a see-through background, so it floats on the wallpaper. Every few seconds it runs step 19's commands; in between it animates on its own clock. Installing it is one command. Before it is drawn, the owner picks what "floating" looks like (an island, loose houses, how big, which corner).
  - **Done when:** after the install command the village is on the desktop within a minute; a new line in the record shows up without touching anything; if a command fails the village shows its "no news" look instead of going blank; the owner has seen a screenshot and likes the look.
  - **Scope:** `widget/`, the install command, the stack list in `CLAUDE.md` (Übersicht added; the owner asked for the widget on 2026-11-13), `ARCHITECTURE.md`.
  - **Dependencies:** steps 19 and 20.
  - **Out of scope:** clicking anything (step 22); build-board's files and its look.

- [x] **Step 22: The desk in the widget**
  - **Status:** done
  - **Goal:** Click the paperwork or the computer and the desk opens inside the widget: everything waiting, urgent first, demo marked DEMO. Approve and Reject work there, and Reject asks for a note. A decision goes through the same decision code as the web desk, by a one-shot command.
  - **Done when:** step 12's rule tests also pass against the command; approving in the widget sends the house back to work within one refresh; reject without a note is refused; a decision that cannot be written is not sent.
  - **Scope:** `widget/`, `scripts/hub/` (the decide command), tests.
  - **Dependencies:** steps 12 and 21.
  - **Out of scope:** real projects' doors (step 27).

- [x] **Step 23: MCP server**
  - **Status:** done
  - **Goal:** A small MCP server, written by hand with no new packages, so any Claude session can read the village and report in. Three tools: what each house is doing, what is waiting for the owner, and "report" (add one line for the project the session is working in). A report goes through the feed checker like any other line. There is no tool that approves, rejects or decides.
  - **Done when:** listing the tools from the shell shows exactly those three; a bad report is refused with a plain reason; a report for a project with no house is refused; a test proves no tool can write a decision; a reported line shows in the village on the next refresh; the README has the one-line hookup command.
  - **Scope:** `mcp/`, tests, `README.md` (hookup line only).
  - **Dependencies:** step 19.
  - **Out of scope:** schedules; anything that lets an agent decide.

- [x] **Step 24: The run button**
  - **Status:** done
  - **Goal:** A house's entry in the list can name one way to wake its agent: the project's own command, or "open a Claude session in that folder with this prompt". Its house gets a run button in the widget. One press, one run. The button shows when the agent last ran and does nothing while a run is still going. The hub only starts the project's own door; it never changes the project.
  - **Done when:** tests show one press starts one run and a second press during a run starts none; a house with no way to wake it has no button; a test proves no path starts a run without the owner's press; the whole loop works with an invented stand-in agent that reports through step 23.
  - **Scope:** `config/houses.ts`, `widget/`, `scripts/hub/` (the run command), tests.
  - **Dependencies:** steps 21 and 23.
  - **Out of scope:** schedules; paid runs in tests.

- [x] **Step 25: Real houses and an "add a house" helper**
  - **Status:** done
  - **Owner decision (2026-12-08):** BoxCutter's own agents (Reese, Tess, Otto) are retired; the global crew works there now (Maya researches leads, Big Bro drafts outreach into Notion). So the BoxCutter building is a workplace the crew walks to (steps 29 and 30); crew runs in the boxcutter-business folder should count as BoxCutter. Re-plan this step before building it.
  - **Re-planned (2026-12-08):** BoxCutter's real activity is the global crew's work there, plus Claude sessions working in the boxcutter repo. Crew runs whose folder is `~/Ventures/boxcutter-business` or `~/Projects/boxcutter` (and anything under them) count as the BoxCutter building, read from build-board's crew file (step 29) and session reports (step 23). No translator reads inside boxcutter itself.
  - **Goal:** The BoxCutter building shows real work and loses its DEMO tag once it has some. A helper command (`npm run house:add`) adds a building by asking for the folder, the name, the sign style and any extra folders that count as it, and writes only the list entry.
  - **Done when:** a crew run or session report in either BoxCutter folder lights the BoxCutter building; with no real lines it keeps the DEMO tag; a test proves the hub never writes to either folder; the helper adds a house in a test by changing only the list; no real boxcutter data is in any tracked file or screenshot.
  - **Scope:** `lib/feed/translators/`, `config/houses.ts`, `scripts/` (the helper), tests.
  - **Dependencies:** steps 23 and 29.
  - **Out of scope:** any change inside boxcutter, boxcutter-business or any other project.

- [x] **Step 26: Every house gets its own inside**
  - **Status:** done (built and tested; still pending: the owner has seen them and likes them)
  - **Owner decision (2026-12-08):** one village. approval-desk's own village look becomes the inside of its building here; its refund agent works inside as staff, never crew, and gets no cottage. Nothing changes in approval-desk's repo.
  - **Goal:** Each house's inside comes from its own look sheet in the list: the vibe, single bed or bunks, what is lying around, its props. approval-desk goes first, rebuilt from its village prototype. The stations, cards and who-is-working logic stay shared. The owner is asked for each house's sheet; none is guessed.
  - **Done when:** the two real houses each show their own inside, on the web and in the widget; a new look is one entry in the list; screenshot tests cover each inside; the owner has seen them and likes them.
  - **Scope:** `lib/village/interiors/`, `config/houses.ts`, screenshot tests.
  - **Dependencies:** steps 13 and 20.
  - **Out of scope:** the shared station and card logic; approval-desk's own prototype files.

- [x] **Step 27: A real door into approval-desk**
  - **Status:** done
  - **Q6 settled (2026-12-08, owner said start it):** a command the hub runs. approval-desk gets a one-shot command (`npm run hub:decide -- <json>`, built in approval-desk's own step) that checks the decision with its own rules, records it in its own database and logbook, and prints yes or no with a reason. The hub never writes approval-desk's files; approval-desk does its own writing. If the command can't run or times out, the door is down.
  - **Goal:** A decision made at the desk reaches approval-desk for real. approval-desk checks it again with its own rules and may say no. The door itself is built inside approval-desk, in its own session there, with the owner's OK. This step is the hub's half: swap the stand-in door for the real one, and settle open question Q6.
  - **Done when:** Q6 is answered in `RULES.md`; an approval made in the hub shows up in approval-desk's logbook; a decision approval-desk refuses comes back as a plain "no" on the desk; with the door down, the decision is not marked as sent.
  - **Scope:** `lib/decisions/`, `RULES.md` (Q6), tests.
  - **Dependencies:** steps 12 and 18, and approval-desk's own door step.
  - **Out of scope:** building anything inside approval-desk from this repo.

- [ ] **Step 28: Stage 2 README and safety check**
  - **Status:** replaced by step 52
  - **Goal:** The README covers the widget, the MCP hookup and the run button, and says plainly what costs money and when. The safety check also covers the new folders. Fresh pictures.
  - **Done when:** the safety check is clean with the owner's banned-names list in place; the widget installs from the README alone; the owner approves the README.
  - **Scope:** `README.md`, `docs/screenshots/`, `scripts/check-public.ts`.
  - **Dependencies:** steps 21 to 24.
  - **Out of scope:** new features.

- [x] **Step 29: Real residents from build-board's crew list**
  - **Status:** done
  - **Goal:** When one of the owner's crew agents is working in a project, that project's house shows a resident at work, read from build-board's live crew file. The hub only reads the file; build-board does not change.
  - **Done when:** a test with a scripted crew file lights the right house for working, and not for done, failed or stuck; a missing or broken crew file leaves the village as it was; a test proves the hub never writes the crew file; a project with no house is ignored; no real crew data is in any tracked file or screenshot.
  - **Scope:** `lib/feed/translators/`, `config/houses.ts` (the crew file path setting), tests.
  - **Dependencies:** steps 19 and 24.
  - **Out of scope:** any change to build-board; showing build-board's progress bars (the clipboard already does that).

- [x] **Step 30: Crew homes and the walk to work**
  - **Status:** done
  - **Goal:** Project buildings are workplaces, not homes. Each crew member (hexx, carmina, mello, jig, maya, sora, mars, neo, big-bro, benjamin) has a small cottage with a name sign in a row along the back edge of the island. When the crew list says one is working in a project, they leave home and walk to that project's building; when the job ends they walk home. A stuck one waits outside the building. The owner picked the cottage row on 2026-12-08.
  - **Done when:** the frozen plaza shows ten cottages with signs, on the web and in the widget; a test with a scripted crew file shows a crew member walking from their cottage to the right building and back when the job ends; a stuck one stands outside; a job in a project with no building leaves them home; screenshot tests are updated; residents from step 29 now come from the cottages instead of appearing inside.
  - **Scope:** `lib/village/`, `config/houses.ts` (the crew list), screenshot tests, `e2e/`.
  - **Dependencies:** step 29.
  - **Out of scope:** each house's inside (step 26); build-board.

- [x] **Step 31: A lighter widget**
  - **Status:** done
  - **Goal:** The widget costs the Mac as little as possible. Measured on 2026-12-08: each refresh starts Node four times through npm, about 0.37 s of processor time every 5 s (around 7% of one core, all day).
  - **Done when:** a refresh starts Node once, without npm; it refreshes every 20 seconds; the animation pauses when nothing in the village is moving and resumes on news; a new line still shows within one refresh (test); the measured cost per refresh is written in DECISIONS.md next to the old one.
  - **Scope:** `widget/`, `scripts/hub/`, tests.
  - **Dependencies:** step 21.
  - **Out of scope:** the look.

- [x] **Step 32: Roles on the cottage signs**
  - **Status:** done
  - **Goal:** Each cottage sign shows the crew member's role under their name, so the row reads like a street of who does what: Hexx Builder, C Tester, Mello Reviewer, Jig Skeptic, Maya Researcher, Sora Designer, Mars Publicist, Neo Sensei, Big Bro Chief of Staff, Benjamin Accountant. The owner asked on 2026-12-08.
  - **Done when:** every sign shows name and role, readable at the widget's size and on the web; no sign overlaps its neighbour; screenshot tests are updated.
  - **Scope:** `lib/village/`, `config/houses.ts` (roles in the crew list), screenshot tests.
  - **Dependencies:** step 30.
  - **Out of scope:** cottage shapes and colours.

- [x] **Step 33: Main Street for life work**
  - **Status:** done
  - **Goal:** A street across from the project buildings for work that isn't coding. Post office: Big Bro sorts email and drafts wait on the counter for the owner's stamp. Big Bro Pager's code is the post office's back room: it keeps sorting while the laptop is off, so a pager on the wall blinks when it has found something. Notice board: posts Mars drafted, pinned until approved. Library: Maya's research. Bank: Benjamin. The owner asked on 2026-12-08.
  - **Done when:** the four places stand on the street; a crew member doing life work walks from their cottage to the right one; coding work still goes to project buildings.
  - **Scope:** `lib/village/`, `config/houses.ts`, screenshot tests.
  - **Dependencies:** steps 30 and 32.
  - **Out of scope:** reading real Gmail or Notion from the widget.

- [ ] **Step 34: A parking lot for parked projects**
  - **Status:** dropped: folded into step 49 (2026-12-10)
  - **Goal:** Parked projects (content pipeline and anything else not active) sit as trailers in a parking lot at the edge of the village. The owner drags a building into the lot to park it, or drags a trailer back onto the street to make it active again, like build-board's chest. Only active projects are buildings. The owner asked on 2026-12-08.
  - **Done when:** parking and unparking take one drag, survive a restart, and the street re-flows with no gaps; a test covers both ways.
  - **Scope:** `lib/village/`, `config/houses.ts`, the hub state file, tests.
  - **Dependencies:** step 33.
  - **Out of scope:** deleting a project's folder or repo (never).

- [x] **Step 35: Move, resize and zoom the widget**
  - **Status:** done
  - **Goal:** The owner can drag the widget anywhere on the desktop and pick its size (small, medium, large) from a corner handle; both stick after a restart. Clicking the village (anywhere but the computer and the paperwork) grows the widget big and eases the camera in on the plaza so it feels lively; Esc or a shrink button eases back. The owner asked on 2026-12-08 after finding that clicks did nothing.
  - **Done when:** drag, size and zoom work in Übersicht on the owner's Mac; position and size survive a refresh and an Übersicht restart; reduce motion skips the ease; tests cover the saved state and the zoom maths; the installed widget is updated with `npm run widget:install`.
  - **Scope:** `widget/`, `scripts/hub/` (install), tests.
  - **Dependencies:** steps 21 and 31.
  - **Out of scope:** build-board's widget; house insides in the widget (step 26).

- [x] **Step 36: Resize the widget from any edge**
  - **Status:** done
  - **Goal:** The owner can grab any of the widget's four sides or four corners and drag it as big or as small as he likes, instead of stepping through three sizes with a corner button. The village is a picture, so it keeps its shape. Moving and the close look stay as they are. The owner asked on 2026-12-08.
  - **Done when:** every side and corner resizes with the right cursor, from about 160 pixels wide up to the whole screen; the size survives a refresh and an Übersicht restart; the widget never catches clicks outside the island; tests cover the resize maths, the limits and the saved state.
  - **Scope:** `widget/`, tests.
  - **Dependencies:** step 35.
  - **Out of scope:** build-board's widget (its own repo); installing the widget (done from the main checkout after merge).

- [x] **Step 37: A whiteboard in every building**
  - **Status:** done
  - **Goal:** Inside each building, a whiteboard lists the main things still to do for that project: the next 3 to 5 unticked steps of its own PLAN.md (number and short name), the current one marked. No plan found, it says "No plan yet". The owner asked on 2026-12-08.
  - **Done when:** every building's inside shows its whiteboard on the web hub and in the widget; the lines come from the step 17 plan reader; tests cover plan to board lines, the no-plan case, and that the hub never writes to a project; screenshot tests are updated with invented plans only.
  - **Scope:** `lib/village/clipboard.ts`, `app/api/clipboard/plans-on-disk.ts`, `lib/village/interiors/`, the village answer (`app/api/village/`, `scripts/hub/village-answer.ts`), `e2e/plans/`, tests.
  - **Dependencies:** steps 17, 25 and 26.
  - **Out of scope:** writing to any plan; restyling the rooms (the owner will send reference images).

- [x] **Step 38: Any project can bring its own asks to the desk**
  - **Status:** done
  - **Goal:** The desk shows real asks from projects beyond approval-desk, the same way Q6 works: each project ships two one-shot commands. `hub:asks` prints what is waiting on the owner as JSON lines (id, title, what, choices, optional link). `hub:decide -- '<json>'` takes the owner's pick and prints `{accepted, reason}`. A house lists both commands and the folder to run them in. The hub runs them with a timeout and never touches the project's files or services (H3). The owner asked on 2026-12-09 ("make it real").
  - **Done when:** a house with commands shows their asks on the desk and in its room's pinboard, marked real (no DEMO tag); a pick runs the project's decide command, and a no or a down door shows like approval-desk's; a command that fails, times out or prints junk counts as down and darkens nothing else; tests use fake commands only.
  - **Scope:** `config/houses.ts`, `lib/decisions/` (a command door next to `approval-desk-door.ts`), `lib/demo/real-feeds.ts` and a command translator in `lib/feed/translators/`, `scripts/hub/`, tests.
  - **Dependencies:** step 27.
  - **Out of scope:** the projects' own commands (steps 39 and 40); Gmail drafts (Big Bro's mail stays in Gmail, Keani sends it there).

- [ ] **Step 39: Big Bro's job drafts at the desk** (lands in `~/Projects/big-bro-pager`)
  - **Status:** built 2026-12-15 (big-bro-pager `hub/desk.mjs`, the post office names it); live 2026-12-15 with the Notion key in the Keychain (`agent-hub-notion-desk`)
  - **Goal:** big-bro-pager gets `hub:asks` and `hub:decide`. Asks are Job Leads rows at Draft ready. Choices match the Notion flow: Approve (To apply), Make changes (Needs changes, the owner's note goes in My notes), Reject (Passed). The Notion token is read from the macOS Keychain, never from a file.
  - **Done when:** the post office's pinboard and the desk show real Draft ready jobs; a pick changes the row's Status in Notion; tests mock Notion.
  - **Needs the owner:** a Notion connection with access to Job Leads only, and one Keychain command they run themselves.
  - **Hub side first (found in step 38):** the desk and widget show a note box only for `reject`; they should show one for any choice with `needsNote` ("Make changes"). Main Street places (the post office) need to accept `commands` like houses do.

- [ ] **Step 40: BoxCutter's drafts at the desk** (lands in `~/Projects/boxcutter`)
  - **Status:** built 2026-12-15 (boxcutter `hub/desk.mjs`, the BoxCutter house names it); live 2026-12-15 on the same Notion key
  - **Goal:** Same two commands for BoxCutter's Ready for Keani drafts in Notion, using the same Keychain token (the connection also gets that one board).
  - **Done when:** BoxCutter's room and the desk show its real drafts; a pick moves the draft in Notion; tests mock Notion.

- [x] **Step 41: Rooms restyled from the owner's references**
  - **Status:** done
  - **Goal:** Each room becomes a lived-in corner view (two walls and the floor at an angle, cluttered, pixel-dithered) after the owner's three references in `private/room-refs/` (gitignored, never committed). Owner's split (2026-12-09): blue messy room (`1.webp`) for approval-desk, night room with the old TV (`2.png`) for boxcutter, pink sunny room (`3.png`) for one for-sale house, which becomes a "coming soon" placeholder for the owner's next project. The post office is not a bedroom: its inside is Big Bro's mailroom (sorting shelves, mail sacks, a pager on the counter) in the same corner style. Desks, pinboard and whiteboard stay, restyled to match; the whiteboard moves onto a wall.
  - **Out of scope:** copying the references pixel for pixel. They set the mood, the rooms are drawn fresh.

- [x] **Step 42: agent-hub owns the crew; build-board retires**
  - **Status:** done
  - **Goal:** everything build-board still does moves into agent-hub, so build-board can be archived, not hidden. Owner (2026-12-10): "pull the logic from the original build board and implement it into the agent".
  - **Moves in:** the crew hook (SubagentStart/SubagentStop → crew file, with build-board's lock, atomic write, stopped/stuck/failed rules from its CLAUDE.md) as an agent-hub script; the crew file moves to agent-hub's data folder (HUB_CREW_FILE default follows); build-board's MCP tools (crew, board, steps, tick) join agent-hub's MCP server where they aren't there already.
  - **Needs the owner (one yes):** repoint the two hooks in `~/.claude/settings.json` and swap the build-board MCP entry for agent-hub's. Then build-board is zipped and moved to the Trash; its repo stays on GitHub.
  - **Gotcha:** never `input type="password"` anywhere (Secure Event Input mutes the owner's key sounds).
  - **Done when:** a crew agent starting and stopping shows in the village with build-board's folder gone, and the four tools answer from agent-hub.

- [x] **Step 43: Zoom out the widget's village**
  - **Status:** done
  - **Goal:** Every house and the bottom signs fit when zoomed in; right now boxcutter and the signs get cut off. Owner: "agent hub is too zoomed in".

- [x] **Step 44: A pixel ledger under the village**
  - **Status:** done (widget only; the web hub can't start git, so no ledger there)
  - **Goal:** Docked under the village, in its font and colours: every project with its step bar (done/total) and commits today. Projects without a house (demo-day, year-2029, phone-setup) still get a row. No crew list: the village characters are the crew, and hovering one shows its name.
  - **Dependencies:** step 42.

- [x] **Step 45: build-board's tools move into agent-hub's MCP server**
  - **Status:** done
  - **Goal:** `board`, `steps` and `tick` move into agent-hub's MCP server, so the owner can still track and tick from chat.
  - **Dependencies:** step 42.

- [x] **Step 46: Asks become a game moment in the village**
  - **Status:** done (widget click still opens the old desk; step 46b)
  - **Goal:** No separate desk screen. An agent with an ask gets a yellow "!" over their head in the village; click them and they walk up. Quick ask: an RPG dialog box at the bottom over the dimmed village with the agent's pixel portrait, a type icon (envelope = email reply, briefcase = client outreach, coin = money, megaphone = public post), a preview of at most 2 lines in big text, and chunky rubber-stamp buttons about twice the mockup's size: green go, orange edit, red no. Stamp words match the type: SEND/EDIT/HOLD, SEND/EDIT/SKIP, CANCEL IT/KEEP BOTH, POST/EDIT/NOT YET. Clicking the preview unrolls a parchment letter (FROM, SUBJ, the full draft) with the same stamps. Our own village art, palette and sign font; no dashboards, diffs, risk meters or explainer paragraphs; a tiny DEMO tag; demo asks hidden once real ones exist. Owner: "this styling is shit" (old desk).
  - **References:** `docs/references/desk/dialog-quick-ask.png` and `letter-full-read.png` (mockups, style only). They and `docs/screenshots/before-merge/` stay untracked, never committed.
  - **Dependencies:** step 39 (note box for "Make changes" lands there first).

- [x] **Step 47: Close-up rooms**
  - **Status:** done
  - **Goal:** Going inside should feel up close and personal, not the same viewing distance as the plaza. Owner on step 41: "the rooms look humongous and the agents look so little". The camera moves in: a smaller, cozier room filling the view, agents and desks several times bigger, clutter packed around them like the references.
  - **Dependencies:** step 41.

## Stage 3: the lean hub

Owner, 2026-12-09: "i think i dove too deep". The hub is for the main projects being worked on. approval-desk, the demo agents (the refund walker, the "jobs done" crowd), the desk screen and seeing inside rooms are cut. What stays: the village, one house per main project, a chat with each house's Claude, the "!" when an agent needs the owner, and the ledger. Cut code is deleted, not hidden; git history keeps it.

- [x] **Step 48: Cut the demo village**
  - **Status:** done
  - **Goal:** approval-desk's house, every demo agent, demo walker and demo ask, and the DEMO tags leave the village, the widget and the MCP tools. The village shows only real activity; with nothing going on it shows a small "all quiet" sign instead of fake life. The "everything is scripted" line in Stage 1 no longer holds.
  - **Done when:** no demo line reaches the village, widget or MCP; an empty hub shows "all quiet"; tests use invented data only inside tests.
  - **Scope:** `lib/demo/`, `config/houses.ts`, `lib/village/`, `widget/`, `mcp/`, tests, screenshots.
  - **Out of scope:** approval-desk's own repo (untouched).

- [x] **Step 49: The owner picks the houses**
  - **Status:** done
  - **Goal:** The list of houses isn't fixed. The empty lot gets a "+" sign: click it and pick any project folder from a pixel list (folders under the owner's projects folders, never a scratch folder). Each house gets a "move out" option (right-click or a small sign), which takes it off the street; the street re-flows with no gaps. Moving out never touches the project's folder or repo. The choice is saved in the hub's own state file, survives a restart, and the ledger follows the same list. This folds in the old parking lot idea (step 34) without trailers.
  - **Starting houses:** agent-hub, boxcutter, big-bro-pager, demo-day, year-2029 (the owner can change them in the widget).
  - **Done when:** adding and moving out a house each take two clicks, survive a restart, and re-flow the street; a moved-out project keeps its chat history for when it moves back in; tests cover both ways.
  - **Scope:** `lib/village/`, `config/houses.ts` (looks only, not the list), the hub state file, `widget/`, tests.
  - **Out of scope:** deleting or moving any project folder (never).
  - **Dependencies:** step 48.

- [x] **Step 50: Click a house, talk to its Claude**
  - **Status:** done
  - **Goal:** Rooms go. Clicking a house opens a small pixel chat box over the village, talking to that project's Claude: the project's plan at the top (steps done of total, current step, next three), then the conversation. Typing sends the message with `claude -p --resume <that house's session> --output-format stream-json`, run in the project's folder with no shell; the reply streams in while the house's agent walks around working. Each house keeps one ongoing conversation; reopening it shows the history. Owner, 2026-12-10: "if im watching them do work i wana be able to talk to them directly in the widget, kinda like a shell for claude".
  - **Permissions:** the widget can't show approval prompts, so each house runs with a fixed rule: read and edit inside its own project folder only; no push, no deleting, nothing outside the folder. Anything bigger, the reply tells the owner to open the app. The rule is written in `config/houses.ts`, per house.
  - **History:** saved where every Claude Code chat is saved (`~/.claude/projects/<folder>/<session>.jsonl`), nothing new invented. Each chat box has an "open the full view" button that runs `claude --resume <session>` in a terminal, or opens it in the Claude app if the app can import it (test this first).
  - **Gotcha:** the chat input is a plain text field, never `type="password"` (Secure Event Input mutes Thock).
  - **Done when:** from the widget the owner can send a message to a house's Claude, watch the reply stream in, close it, reopen it with the history there, and open the full view; a command that would leave the folder is refused; the interiors code (steps 26, 41, 47 and the room polish) is deleted; tests use a fake `claude` command.
  - **Scope:** `widget/`, `lib/village/`, `config/houses.ts`, a new `scripts/hub/house-chat.ts`, tests, screenshots.
  - **Out of scope:** the web hub's chat (it can't start processes); keyboard voice input.
  - **Dependencies:** step 49.

- [x] **Step 51: Asks only through the "!"**
  - **Status:** done
  - **Goal:** The desk screen leaves the web hub and the widget. Clicking a "!" opens the RPG dialog in both (was step 46b). Urgent asks get a red "!". The "!" clears right after an answer instead of waiting up to 20 seconds for the next check. The asking agent is the project's own agent, not "system".
  - **Done when:** an ask can be read and answered from the widget and the web hub with no desk screen; H6 still holds (never sent twice).
  - **Dependencies:** step 48.

- [x] **Step 52: README for the lean hub**
  - **Status:** done (owner, 2026-12-12: README brought up to date on main, mailboxes and phone included; the older step/52-w rewrite is left behind)
  - **Goal:** README and screenshots show the lean village, the "!" dialog, the house chat, the ledger and the MCP tools. Replaces step 28; the safety check still runs.
  - **Done when:** check:public is clean; the owner approves the README.
  - **Dependencies:** steps 48 to 51.

Still open from before: 39 and 40 (real Big Bro and BoxCutter asks, wait on the Notion connection; they now land on the "!" instead of the desk) and 42 (one widget, waits on the settings edit).

---

## Now

### 107. approval-desk's house is a heart (Keani 2026-12-14)
- **Status:** done
- **Goal:** approval-desk is the heart of the hub, so its house in the village is a building shaped like a heart. This is also the test that the crew clock builds something on its own, start to finish.
- **Scope:** lib/village/houses/builds.ts (a new "heart" build: same body size and outline rules, the door in the same place, windows inside the heart), config/houses.ts (approval-desk's looks use the heart), and their tests. Hand-over screenshot of the village into docs/screenshots/runs/.
- **Out of scope:** other houses, the phone hub, anything public.
- **Dependencies:** none.

### 108. The heart stands alone (Keani 2026-12-14)
- **Status:** done
- **Goal:** the heart is the heart of the hub, so it isn't lined up with the other houses: it gets its own lot at the top middle, above the desk, with open grass either side. The street holds one house fewer while it stands.

### 109. Swap any house, even on a full street (Keani 2026-12-14)
- **Status:** done
- **Goal:** with the heart standing alone the street holds 5, so a full street must still change houses: hold a house on the phone (or right-click it on the widget) to move it out or swap it for a project off the street, on the same lot.

### 110. Crew runs use safe commands, the heart heads the phone's road (Keani 2026-12-14)
- **Status:** done
- **Goal:** unattended clock runs stop getting skipped on everyday commands: tests and builds (piped through filters), looking around, moving files inside the house, committing, and pushing the run's own parallel/ branch. Anything reaching outside the house's folders, forced, or onto main still asks. Subagent worktrees under the main checkout count as the house's own. On the phone, the heart stands alone at the head of the road with nothing across from it.

### 111. Money crew back, the hub's middle sits together (Keani 2026-12-14)
- **Status:** done
- **Goal:** The heart's own lot quietly dropped the 6th house (money-crew). Now the money crew lives next door to the heart, a full street fills the grass by the heart instead of losing a house, and on the phone the hall, the heart and the money crew's hideout share the top row. The approval desk's name is a gold neon APPROVALS board on its front, like the hall's and the hideout's.

### 112. The crew talks in versions of Keani's voice (Keani 2026-12-14)
- **Status:** done
- **Built:** Chatterbox (local, free) clones Keani's voice from 11 short clips: moods (Hexx excited, Big Bro boss, Neo chill, Mello serious) and Keani's plain voice (everyone else). Accents were tried and cut. Each voice uses the take Keani picked by ear: punchy, calm or plain. In the real voice, questions, hype lines and lists read off their own clips (questions/hype/options) so the tone fits, and "..." and dashes get real pauses. Pitch shifting was dropped; it sounded scary. Clips live in data/voice-models/owner, never in the repo. scripts/hub/voice_clone.py stays loaded and speaks one line at a time; if it fails, that member falls back to their Kokoro voice. First line ~8 s while it loads, then ~3 s a line. The "You: ..." voices show up in the phone's voice picker.
- **Goal:** Each crew member speaks in their own take on Keani's voice (pitch, pace, tone shifted per agent), built from one short recording Keani makes. Replaces the step 78 Kokoro voices.
- **Needs from Keani:** a 30 to 60 second recording of them talking normally. The clone stays on this Mac; no voice file goes in the repo.
- **Depends on:** nothing.

### 104. See what a run built (Keani 2026-12-14)
- **Status:** done
- **Goal (Keani 2026-12-14):** after a /parallel run or an improvement round the owner sees a screenshot or render of what changed, on the phone, next to the run's summary, before anything is merged. /parallel now saves one in docs/screenshots/runs/; the hub should show the newest per house.
- **Scope:** the phone house sheet reads the newest picture in the house's docs/screenshots/runs/ (and the round's worktree) and shows it with the run's last words; tests.
- **Out of scope:** making the screenshots; anything public.
- **Depends on:** 103.

## Later (not now)

Decided when each starts. The rules in `RULES.md` stay the same.

- **A schedule for boxcutter:** the one house that may wake by itself, because it is the real business. Needs a spending limit first.
- **Runs with the laptop shut:** agents that live in the cloud instead of on the Mac.
- **More houses:** the owner's other projects, each with its own look sheet.
- **Extras:** sound, a day palette.

---

- [x] **Step 53: The house chat docks beside the village**
  - **Status:** done
  - **Goal:** the chat box felt cramped at 42% of the close look. It opens as its own tall panel docked outside the island (the side with more screen room), full island height, so the whole village stays in view and the chat has room: plan lines unclipped, a multi-line text box, readable history.
  - **Also:** the restart button is a ↻ corner handle; agent-hub has no house of its own (it is the village).
  - **Done when:** the widget tests pass with the docked panel, and on a small screen the panel still fits (falls back to overlaying the island).

- [x] **Step 54: The house chat talks to the crew, not to a plain Claude**
  - **Status:** done
  - **Goal:** owner (2026-12-10): "if im talking in the agent hub chat box i dont wana talk to claude i wana talk to my agent team, so based on what i say i want the different agents to answer to me". Each message goes to the crew agent whose job fits it (the descriptions in ~/.claude/agents/), or straight to the agent the owner names ("mello, look at this"). The reply shows under that agent's name and role, e.g. "Hexx · builder". Each agent keeps its own conversation per house.
  - **Also:** the Now/Next plan lines in the chat header show whole (no "…"); the text box fills the panel's width, dark like the panel.
  - **Done when:** in the widget, "build the login page" is answered by Hexx, "is this plan any good" by Jig, "mello, review it" by Mello, each labeled; tests cover the routing without a real claude.

- [x] **Step 55: Crew chat that can actually work**
  - **Status:** done
  - **Goal:** fix what the 2026-12-10 second opinions (Gemini, Nemotron, Muse Ember) and the first real run found. Owner: "based on all of the second opinions - i want you to fix all of it".
  - **Approvals in the panel:** the chat runs claude with a permission prompt tool on agent-hub's MCP server, so anything outside the allow-list, and Claude Code's own safety checks (the home folder's name ends in a dot, which made every read ask), shows up in the chat panel as Allow / Deny for the owner to answer. Nothing is auto-allowed that wasn't before; the owner decides each one by hand.
  - **One shared thread per house:** every agent sees what the others said in that house.
  - **Instant routing:** name, then keywords, then Hexx, with no model call; who's answering shows the moment the message is sent.
  - **Replies survive closing:** Esc/× only hide the panel; a Stop button stops a reply.
  - **The right agent walks over:** while a reply runs, the answering crew member is the one at the house, not a generic worker.
  - **Done when:** a real message that needs a read outside the allow-list shows Allow/Deny in the panel, and Allow lets the agent finish.

- [x] **Step 56: Reach the hub fast, fewer surprises**
  - **Status:** done
  - **Goal:** the widget sits under every window and takes a click to read. A hotkey (macOS Shortcuts, set by the owner) shows the desktop and opens the close look; moving a house out asks first or can be undone; × and ↻ get visible labels on hover.

- [x] **Step 57: Cut the web hub**
  - **Status:** done
  - **Goal:** the owner on the localhost:4040 web page: "Cut it fully". The Übersicht widget, the `hub:*` commands and the MCP server stay; the Next.js page, its routes, and everything only it used go.
  - **Done when:** no web page or Next.js is left, and the tests, the widget's browser test, the type check, `check:public` and `npm run widget:install` all pass.

- [x] **Step 58: Quiet chat sounds**
  - **Status:** done
  - **Goal:** owner: "chat sounds would be nice, like very discreet early day AIM sounds". Original sounds made in code (no copied sound files): a soft blip on send, a gentle two-note chime when a reply lands, a soft double knock when an approval is waiting. Quiet by default, with a mute toggle in the panel that's remembered.

- [x] **Step 59: Louder, adjustable sounds; panel fixes**
  - **Status:** done
  - **Goal:** owner: "make them louder and adjustable". A volume control in the panel, louder default. Also: the speaker button shows as an empty box, and the "Next:" line still cuts off with "…".

- [x] **Step 60: The chat fits how the owner works**
  - **Status:** done
  - **Goal:** owner: "do research on my workflow, the way i work and the normal things i ask for, then incorporate a way to implement them into the chat". Built from a study of the owner's past requests. Known misses from a real chat: "test it on my phone, start a tunnel" went to C instead of Hexx; a follow-up got "No response requested."; an approval timed out unseen.

  - **60a (routing and alerts):** follow-ups stay with the last agent unless another is named or it's clearly another's job; phone/tunnel/server/restart go to Hexx; fix "No response requested."; paste or drop a screenshot into the chat (no words: Sora, or Hexx if it reads as a bug); macOS notifications when a reply ends or an approval waits; git push asks the owner instead of being refused.
  - **60b (buttons and status):** one-tap Next step / What's left / Commit + push / Resume; a phone-link button that reuses a running tunnel and pins the link with a QR code; a status strip (step, pushed or not, server up); Simplify / Elaborate under each reply.

  - **60d (Parallel button):** owner: "add it cos then i will link this to my phone". A Parallel button in the house chat starts /parallel on that house's plan. For that run only, worktrees, commits and merges don't ask; pushes still ask once per wave; force pushes stay refused. Helpers show in the village and the strip says how many are working.

- [x] **Step 61: The hub on the phone** — PRIORITY
  - **Status:** done (built out over steps 61–91; on the phone over Tailscale)
  - **Priority (owner, 2026-12-11, voice call):** build this now, ahead of everything else. Don't wait for Tailscale: build and test the phone version in the iPhone simulator (Xcode Simulator, Safari) against the hub running locally on the Mac. Leave the Tailscale hookup as the last piece; the owner installs Tailscale on the Mac and phone when he gets home, then it gets plugged in and tested on his real phone. Never expose it through a public tunnel (the hub can approve commands on the Mac). Commit locally; don't push or merge without the owner.
  - **Goal:** owner: "can it be a phone version of the hub? ... like an actual game app with chat etc". A game-style mobile web app (installable to the home screen), not the desktop village shrunk down: tap a pixel house card, then that house's crew chat with Allow/Deny, the step 60 buttons and status strip, sounds, and who's answering. Served from the Mac over Tailscale only, private, never public. Reuses the hub:chat commands and approvals.
  - **Needs the owner:** install Tailscale on the Mac and phone and sign in.
  - **Run (owner, 2026-12-11):** don't stop until done: 61a build it in the iPhone simulator, 61b testers try to break it, 61c fix all of it, 61d reviewers look at usability and feng shui, 61e build those changes, 61f suggest more and build those too. Tailscale waits.
  - **Depends on:** 60.

- [x] **Step 62: The crew at work, and a look pass**
  - **Status:** done
  - **Goal:** owner: "show 3 hexx and make the walking a bit faster and make it look like they are working on the house … come up with different visual tasks, enough so where it doesnt get boring. include stuff like cigarette smoking and tired faces. do an entire pass on the hub and make it look better". Run as parallel waves.
  - **62a Crew at work:** each working copy is its own resident (three Hexx means three); a faster walk; at the house they do visible work on a varied loop (hammering on the roof, a ladder and a paint roller, sawing planks, carrying boards, reading the blueprint, sparks from welding, sweeping up, a coffee break, a smoke break with a drifting cigarette trail, yawning, sweat drops, a tired face that gets worse the longer the run goes, stretching). No two workers do the same thing at once.
  - **62b Village look:** houses, plaza, street, signs and light: a polish pass that keeps the pixel style; a house being worked on looks busy (scaffold, chimney smoke, light in the window).
  - **62c Panel look:** the chat panel, status strip and buttons say more with icons and less with words; a newcomer gets it at a glance.
  - **Depends on:** 60.

- [x] **Step 63: Break it, then fix it**
  - **Status:** done
  - **Goal:** testers try to break the village, the chat panel and the install; fixes land after.
  - **Depends on:** 62.

- [x] **Step 64: Could someone else run this?**
  - **Status:** done
  - **Goal:** owner: "if i was to give this to someone to manage my agents - they should be able to catch on quickly without the hub overexplaining things in words". Reviewers suggest usability and style changes; the owner picks what gets built.
  - **Depends on:** 63.

- [x] **Step 65: Go meta**
  - **Status:** done (meta/hub-next, local only)
  - **Goal:** owner: "open work trees and create your own better versions of the projects weve been working on, not from scratch but take mine and just go meta". After 62–64, a worktree branch `meta/hub-next` takes this hub and builds the better version the reviews point to. Committed locally, not merged or pushed until the owner has seen it.
  - **Depends on:** 64.

- [ ] **Step 66: The hub on a wall tablet**
  - **Status:** parked (owner, 2026-12-12: no tablet yet)
  - **Goal:** owner (2026-12-11, voice call): a touchscreen on the wall dedicated only to the hub, so it doesn't live on the computer or the phone's home screen and becomes its own workflow. The laptop and phone are for thinking, planning and context building; the wall is where building happens: Parallel, approvals, Resume, and checking on runs all live there. Plan: a cheap Android tablet or an old iPad on a wall mount, always plugged in, locked to the step 61 phone page in kiosk mode (a Raspberry Pi with a touchscreen works too but is more tinkering). Builds still run on the Mac, so the Mac stays plugged in and awake (caffeinate) or overnight runs die.
  - **Needs the owner:** the tablet and mount.
  - **Depends on:** 61.

- [x] **Step 67: Always improving, across every project**
  - **Status:** done (clock starts a round when nothing is left to build; logs in each branch's IMPROVEMENTS.md)
  - **Goal:** owner (2026-12-11, voice call): the owner's plan gets a locked definition of done; once it's on the wall, new ideas go into the next plan, not this one. When the crew finishes the owner's definition of done on a project, they keep going on their own in a separate worktree branch per project (e.g. `meta/<project>-next`), never touching main or anything deployed: build, try to break it, fix the breaks, polish, think, suggest, build again. They look at the whole finished thing, not tiny one-off features, and make their own better version. The crew moves between projects: they go into one project together, do a full round there, then move on to another project and see what's going on over there, across every project the hub knows, not just the hub itself. There is no fixed order (the owner's example of starting with one project was only an example); the crew picks where a round would help most. No mini approvals and no schedule or meetings (owner has an ADHD mind; routines don't work for him): each improvement branch keeps a running log, a few plain lines per round on what changed and why, so whenever the owner walks up to the wall or asks "what's going on, what are you working on", the answer is right there. The owner's approved version is always main; he merges, cherry-picks or tosses an improvement branch when he wants. Commit locally only; never merge or push without the owner. The point: the owner stops spending his time on improvements so he can study and start other projects. The vision is clockwork (owner: "I'm paying $100 a month, so I need these things to be constantly working when I'm not working on it"): within the step 68 budget the crew is always working. A project is only picked up once its definition of done is hit and it isn't waiting on the owner. Clockwork needs: the Mac kept awake; something that restarts the crew automatically when each 5-hour window resets (not a scheduled task tied to an open session, which is why last night's hourly resume never fired); and side work set up so it never waits on an approval (an unanswered approval expiring after 15 minutes is what stopped last night's run).
  - **Scope:** new `scripts/hub/improve-round.ts` (which project gets a round, the `meta/<project>-next` worktree, the round's prompt, the running log), `scripts/hub/crew-clock.ts` (build falls back to a round when no house has a ready step), `tests/hub/improve-round.test.ts`, `tests/hub/crew-clock.test.ts`.
  - **Out of scope:** merging or pushing an improvement branch (the owner's call); the phone view of the logs.
  - **Depends on:** 92 (the clock starts the rounds and restarts them each window).

- [x] **Step 68: A token budget for the crew**
  - **Status:** done (crew stops taking new work at 60% of the 5-hour window; meter on the phone Ledger and the wall ledger)
  - **Goal:** owner (2026-12-11, voice call): the hub must never use all of the owner's usage. It gets a fixed share of each 5-hour window (start at about 60%, tweak once it's lived with), uses as much of that share as it can, then pauses and picks back up when the window resets. The rest (about 40%) stays free for the owner's own Claude use: context building, planning and everything else. The crew is not running nonstop past its share. Show the share used on the wall (e.g. a small meter by the ledger).
  - **Depends on:** 60.

- [x] **Step 69: Mailboxes**
  - **Status:** done
  - **Goal:** owner: each house has a mailbox; once a day, or on the send button, the crew (a cheap Haiku run on the owner's plan, no API credits) drops a short letter: what the project is, what you can do with it, what it can't do yet, "Your turn" (steps waiting on the owner), and progress. The letter pops out of the mailbox as an airmail card.
  - **Done when:** letters arrive daily and on the button, a failed crew run keeps the last good letter, frozen projects never get a crew run, and the owner has lived with it for a few days.

- [x] **Step 70: Phone chat gets its screen back**
  - **Status:** done
  - **Goal:** owner (2026-12-12): the phone should carry the Mac workflow. Usability pass found the chat log gets ~20% of a small iPhone. While reading or typing, fold the room picture to a strip and the status to one line; follow the keyboard (visualViewport) so the box never hides; one quick row (Next, To do, ⋯) with Link, Commit + push and Parallel in a tray away from the thumb; a "new reply ↓" pill; older long replies fold with "more"; quick rows hide while an approval card shows; the plan opens as done / now / next rows, not one cut-off line; "Make space" gets a broom glyph (it reads as Push today); Simplify / Elaborate / Teach me and the status's small words get real contrast.
  - **Scope:** phone/phone.js, phone/phone.css, phone/index.html, phone/chat-look.js, tests/hub/phone-*.
  - **Done when:** on a 17e-sized screen a reply shows 15+ lines while reading, and the box stays above the keyboard.
  - **Depends on:** 61.

- [x] **Step 71: Run the street from the phone**
  - **Status:** done
  - **Goal:** the phone can reach any project, as the widget can: the for-sale lot shows with a "+" that lists folders to move in (the street's own `foldersToMoveIn`, never a path typed on the phone); a long-press on a house sign asks "Move X out?"; houses keep a fixed spot (status shows on the house, not by re-sorting); the road says how many houses need you; inside a chat, a strip of tiny houses (or swipe) switches project without going back.
  - **Scope:** phone/street.js, phone/street-look.js, phone/phone.js, phone/index.html, phone/phone.css, scripts/hub/phone-api.ts (GET street candidates, POST move-in / move-out behind the paired token), tests/hub/phone*.
  - **Depends on:** 61.

- [x] **Step 72: Alerts when the app is closed**
  - **Status:** done (web push through tailscale serve; checked on the iPhone)
  - **Goal:** an approval waiting on the phone denies itself after 15 minutes, so the phone has to hear about it while closed: the hub's notices go to a second sender (owner picks: ntfy over the tailnet, or web push to the Home Screen app), with a nudge at 5 and 12 minutes. Only the house name travels, never the command text, and the sender can't approve anything.
  - **Depends on:** 61. Needs the owner's pick of sender.

- [x] **Step 73: The rest of the widget on the phone**
  - **Status:** done (mail and send-to, ledger and whole plan, asks, run and pictures; asks show how long they've waited, since asks have no deadline)
  - **Goal:** mailbox letters (read, and send the bots after a yes), the ledger (every project's progress and today's commits), decision asks ("!" with its countdown, full draft shown before anything is sent), the whole plan in a sheet, the run button, a screenshot from the photo picker on send, and "who got it / send to…". Each is a read or a fixed action route behind the paired token; nothing takes a command string from the phone.
  - **Depends on:** 70, 71.

- [x] **Step 74: Dev server preview and a hub that stays up**
  - **Status:** done (preview on :8443 through tailscale serve; hub kept up by a login agent, `npm run hub:install -- --uninstall` removes it)
  - **Goal:** the status line's server link opens the house's dev server on the phone through a hub pass-through (paired cookie, only that house's own port, localhost only), since dev servers listen on localhost and the bare Tailscale address fails. The hub restarts itself if it dies (a launchd agent, Tailscale-only bind kept) and the owner knows the Mac must stay awake. /pair lands on / so pairing doesn't stack Safari tabs.
  - **Depends on:** 61. The launchd agent lives outside the repo, so it needs the owner's yes.

- [x] **Step 75: Face ID lock on the phone app**
  - **Status:** done (passkey lock enforced by the hub; asks on every open and after 15s away; padlock on the street bar; checked on the iPhone)
  - **Goal:** opening WORKFLOW asks for Face ID, with the phone passcode as fallback, through a passkey (WebAuthn) registered once while paired. The hub enforces it: every API call and the preview pass-through refuse until a fresh passkey check, so it is a real lock, not a screen cover. It asks again after the app has been closed for about 5 minutes. Pairing a new device needs the pair code plus registering its own passkey; losing the passkey falls back to re-pairing from the Mac.
  - **Depends on:** 74.

- **Run rules (owner, 2026-12-11):** keep agents running until the 5-hour limit, shared with the BOX REVAMP chat under the 3-at-once cap (agent-hub takes 2 slots, boxcutter 1); when the limit resets, resume and finish what's open, then go to step 65.

- [x] **Step 76: Fun hub (game feel, living robots, build soundtrack)**
  - **Status:** done (live 2026-12-13)
  - **Branch:** fun-hub (worktree .claude/worktrees/fun-hub), kept apart from the working hub until Keani tries it.
  - **76a Soundtrack:** a sound picker from Off / Chill / Focus / Ultra Build. Original music made in the browser (no copied game music), louder and faster the busier the crew is, with hits for edits, tests, commits and asks.
  - **76b Living robots:** the room's crew member acts out what the crew is really doing (reading, typing, running commands, waiting on you, done, asleep), plus moods and little extras.
  - **Look (Keani 2026-12-13):** hacker / matrix / dystopian / broken-future: CRT scanlines, glitch flickers, neon green and hot magenta on near-black, cracked signs. While the crew is typing, a pulse lights up the whole chat, not one dot.
  - **Burnt-out robot (Keani 2026-12-13):** between jobs the room's robot smokes, drinks and gets drunk, yells at itself in a cracked mirror, and shows loneliness (slumped with a rain cloud, staring out the window, checking an empty phone). The longer the house sits idle, the further it sinks; real work snaps it out of it.
  - **76c Game feel:** the stats box turns into a HUD (level, XP bar, streak flame), pop-ups for saves and pushes, unlockable badges, chunky buttons that press in. Calmer when the phone asks for reduced motion.

- [x] **Step 77: The community hall**
  - **Status:** done (live 2026-12-13)
  - **Branch:** fun-hub, next to step 76.
  - **Goal (Keani 2026-12-13):** a community hall sits in the middle of the street, on the phone and in the widget. Tap it and every crew member walks out of their house and into the hall. Inside is one group chat with the whole crew (Maya, Hexx, C, Mello, Jig, Mars, Sora, Neo, Big Bro, Benjamin), not tied to any project: rubber-ducking while studying, general questions, new project ideas. It's a real conversation, not prompt → one merged answer: the crew members with something to add answer in their own voices, react to each other, and Keani jumps in whenever. Each bubble shows the robot, name and role, so Keani learns who's who.
  - **How the room talks:** one reply plays the room. It's given every crew member's name and role (from their agent files) and the hall's recent talk. Two to four of them speak per round, short and casual; anyone Keani @names always speaks. At most two rounds of back-and-forth, then, when something needed deciding, a "Landed on" line says what they agreed. No bickering forever.
  - **Tokens:** short lines; one Claude Code session per topic, so the context stays small; "New topic" starts a fresh one.
  - **Access:** read-only across ~/Projects plus web search, like asking around. No edits, no commands, no Notion or mail. Hall data stays in the hub's data folder.
  - **Keeping track:** "Keep this" saves the topic as a readable note. "That's a project" drops an idea on the hall's ideas list. Past topics can be reopened.
  - **Pick it up anywhere:** the phone and the widget show the same hall live. In the desktop app or a terminal, `/hall` in agent-hub loads the current topic and its notes and carries on in the room's voice. The terminal's full view also resumes the exact session.
  - **77a Engine:** the hall's API, the room reply, topics, keeps and ideas. **77b Phone:** the hall house, the walk-in, the room screen. **77c Widget and desktop:** the hall in the widget, plus `/hall`.
  - **Depends on:** 76's look (fun-hub).

- [x] **Step 78: Voice chat in the hall**
  - **Status:** done (group voice call with Kokoro voices; pictures in the hall; live 2026-12-13)
  - **Goal (Keani 2026-12-13):** every crew member gets their own voice, and Keani can voice chat with the hall: talk instead of typing, and hear the crew answer one by one in their own voices.
  - **Engine (Keani 2026-12-13):** free and local on the Mac. Kokoro makes the crew's voices: each one human-sounding and clearly different, and Keani can audition and swap them in voice setup. Whisper turns Keani's speech into text.
  - **Only Keani's voice:** voice setup records a few short phrases into a voiceprint, kept on the Mac. Speech that doesn't match is ignored (the TV, other people). It's a filter, not a lock: Face ID stays the real lock.
  - **Strangers (Keani 2026-12-13):** when a voice doesn't match, the crew doesn't answer what was said. Three or four lines from different crew members roast the stranger one after another, in their own voices and in character ("ummm who are you?", "get a load of this guy", "ayooo who's mans", "where Yani at? get Yani back in here", "we not talking to u, we shuttin down"). The lines rotate, so it isn't the same bit every time. One roast round only, then the room goes quiet. If the stranger talks again, or Keani's voice isn't heard within 30 seconds, the app locks and needs Face ID to reopen (the step 75 lock).
  - **Depends on:** 77.

- [x] **Step 79: The money crew**
  - **Status:** done (own house on the street, weekday schedule on the charger; live 2026-12-13)
  - **Goal (Keani 2026-12-13):** the crew works while Keani is at work, building income that earns on its own and grows into a real stream: books on Amazon written from what Keani and the crew talk about, original designs, products, dropshipping. The shared target is the crew's own machine, so when Keani grows, the crew grows.
  - **Lanes (Keani 2026-12-13):** not a fixed list. Books, shirt designs on a Shopify store and dropshipping are examples Keani threw out, not a menu. The crew stays curious: if they were people with a computer, how would they make money? They explore that, pitch their own ideas in the hall, and pick lanes with Keani in conversation. Each lane that works becomes one more online business in the set. Then they streamline it: once a lane works, the crew turns it into a repeatable pipeline (idea, make, list, post, track) so the next book, design or product takes less effort than the last, and Keani's taps stay few.
  - **Setup energy:** the crew treats setting up a new store or lane as the fun part. They plan it end to end (name, look, first products, prices, launch post) and have it ready to switch on, so Keani's part is the yes and the sign-up.
  - **When:** scheduled runs every 2 hours on weekdays during work hours, on the Mac while it's on the charger. Each run picks up the lanes' to-do lists and moves one thing forward.
  - **What the crew does on its own:** research what sells (Maya), outline and draft books from hall talks and Keani's ideas (Neo and Mars), make original designs and covers (Sora), build store pages and listings as drafts (Hexx), test the numbers (Jig), keep the books on money in and out (Benjamin), and post a short "what moved today" note in the hall.
  - **What waits for Keani's yes:** making any account, spending any money, publishing a book or listing, putting anything public, and anything that sends messages. Those land on the hub's "needs you" desk as one tap each, with the draft attached. Account sign-ups, tax and bank details stay Keani's own.
  - **Keeping it honest:** every lane shows real numbers only (sales, costs, profit). Books and listings follow each store's rules, including saying when AI helped write them.
  - **Budget:** scheduled runs use the same 5-hour limit as everything else, so each run stays small; how many runs a day is tuned once we see the cost.
  - **Hard lines:** nothing about Keani's job, employer or coworkers, ever. Original work only, no copied books, art or brands.
  - **Depends on:** 77 (the hall is where ideas come from and where the crew reports).

- [x] **Step 92: The crew clock**
  - **Status:** done (clock built; turning it on waits on the owner's yes)
  - **Goal (Keani 2026-12-14):** one clock runs the crew's whole day inside the step 68 share, in this order: (1) build: finish remaining plan steps, then step 67 rounds (build in parallel, break, fix, research and suggest what to add and what to cut that over-saturates); (2) outreach (steps 93–94) at its set times; (3) money crew (step 95) for the rest of the window. It restarts by itself when each 5-hour window resets, never waits on an approval (an unanswered one is skipped, not blocking), and replaces the money crew's own 2-hour schedule (that stays off).
  - **Needs the owner:** a yes for the launchd agent (it lives outside the repo, like step 76's).
  - **Turn it on:** `npm run crew:clock:install -- --write` to read the plist first, then `npm run crew:clock:install` (loads it and turns off `money:schedule`); `-- --off` stops it.
  - **How it hands off:** build = `/parallel` (talk-to-house's runParallel) in a house whose plan has a ready step and isn't waiting on the owner, else a step 67 round once that exists; outreach = the step 93/94 commands when they exist (skipped until then); money crew = `money:run`; pulse = `crew:pulse` (step 96) every 2 hours. Every start goes through the step 68 gate. An approval a clock run asks for that nobody answers is denied after its time runs out, never approved, and the clock moves on.
  - **Scope:** new `scripts/hub/crew-clock.ts` (the pick and the loop), `scripts/hub/crew-clock-agent.ts` (launchd plist writer, like `scripts/money/agent.ts`), `tests/hub/crew-clock.test.ts`, `package.json` scripts (`crew:clock`, `crew:clock:install`), a one-line note in CLAUDE.md or PLAN.md for how to turn it on.
  - **Out of scope:** loading anything into launchd (the owner's yes); the money crew's own 2-hour agent stays as is (the install command turns it off when it turns the clock on).
  - **Done when:** with the Mac awake, the clock starts work at a window reset, stops at the share, and picks the right kind of work for the time of day; tests drive it with a fake clock and fake launcher.
  - **Depends on:** 68.

- [x] **Step 93: Job leads and BoxCutter leads, once a day**
  - **Status:** done
  - **What changed:** `crew:outreach` (scripts/crew/outreach.ts) tops each board back up to 20 waiting drafts with two unattended runs (Big Bro's /jobhunt, BoxCutter's Maya + Big Bro batch) and writes their rows to Notion with the desk key; owner ticks "Insert content" on the desk connection.
  - **Goal (Keani 2026-12-14):** at about 9am the crew finds 20 job leads for Keani and 20 leads for BoxCutter, drafts what goes with each, and updates Notion the same way Big Bro's Job Leads flow already works. Keani only approves, denies or edits (through steps 39 and 40 on the hub desk).
  - **Depends on:** 39, 40 (both wait on the owner's Notion connection), 92.

- [x] **Step 94: Email replies, twice a day**
  - **Status:** done in big-bro-pager (`src/Replies.js`, desk lists "Reply drafted" rows); runs once the owner pushes it to Apps Script and runs setup()
  - **Goal (Keani 2026-12-14):** at about 9am and 3pm Big Bro checks email for replies to leads, drafts responses and updates the matching Notion rows. Nothing is sent without Keani's yes on the desk.
  - **Depends on:** 92, 93.

- [x] **Step 95: The money crew's school and shelf**
  - **Status:** done (shelf in the money crew folder, 500 MB cap, Shelf sheet in the phone's More menu)
  - **Goal (Keani 2026-12-14):** in its clock time the money crew works the current paths, preps accounts for Keani to open (the crew never makes accounts or types passwords; Keani does the last click), and keeps learning whatever helps the team (art, writing, cold calling, and whatever else they decide is worth it). Everything learned lands in one knowledge shelf: saved research, short summaries of what they learned, and their own work (designs, book drafts, Blender scenes). The shelf has a size cap; raw dumps are dropped once summarized so it never fills the disk. Keani steers direction.
  - **Scope:** `scripts/money/*`, `lib/money/*`, new `scripts/hub/phone-shelf.ts` (read route), new `phone/shelf.js` + `phone/shelf.css`, a one-line route hook in `scripts/hub/phone-reads.ts` and one import in `phone/phone.js`, tests under `tests/` for the shelf.
  - **Done when:** the shelf is readable from the phone hub and stays under its cap.
  - **Depends on:** 79 (the clock in 92 starts `money:run`; the shelf doesn't need the clock).

- [x] **Step 96: The pulse, every 2 hours**
  - **Status:** done (pulse card in the phone's More menu; amber dot when something is wrong)
  - **Goal (Keani 2026-12-14):** a light check every 2 hours: RAM, heat, disk, failed logins and unknown network connections, plus what the crew moved since the last pulse. It lands as one card on the phone hub (newest on top, old ones folded away), not new folders or emails. Something wrong is flagged at the top.
  - **Scope:** new `scripts/hub/pulse.ts` (the checks, read-only system commands, no sudo), new `phone/pulse.js` + `phone/pulse.css`, a one-line route hook in `scripts/hub/phone-reads.ts` and one import in `phone/phone.js`, `package.json` script `crew:pulse`, `tests/hub/pulse.test.ts`.
  - **Out of scope:** scheduling it (92's clock runs `crew:pulse`); anything that changes system settings.
  - **Depends on:** 68 (the clock in 92 runs it; the pulse doesn't need the clock).

- [x] **Step 97: The hall call feels like a call**
  - **Status:** done, waiting on the owner to try a call
  - **Goal (Keani 2026-12-14):** the crew cut Keani off at every pause, took long to answer, sounded choppy, and spoke in run-on sentences; the crew's memory summary also showed up in the chat as if Keani had said it.
  - **What changed:** a pause has to last 2 seconds before Keani's turn ends (was under 1); half a thought gets a "Go on." instead of an answer; usually one member answers, a second only to add something new; short sentences, each spoken on its own with a breath after it, and a clear beat between speakers; the CLI's compaction summary is never shown as a message (house chats too).

- [x] **Step 98: The clock looks after every project**
  - **Status:** done
  - **Goal (Keani 2026-12-14):** every project has loose ends; the crew's first job on the clock is to go through all of them, tick what's really built, and /parallel the rest.
  - **What changed:** the clock builds in every project folder with a plan, not just the street's houses (the street still shows the same houses); frozen ones never (HUB_FROZEN_PROJECTS is carried into launchd); a project with any step still to build counts, even when the step before it waits on the owner; projects take turns, and one isn't resent for 6 hours; plans in notes/ are read too. /parallel now checks each plan against the code first and ticks what's built, and never runs anything that costs money.

- [x] **Step 99: The hall can hand off a job**
  - **Status:** done
  - **Goal (Keani 2026-12-14):** on a hall call, asking for work sends it to the right project's chat, and it only starts after the owner taps yes on the phone. Today the hall only reads and talks.
  - **What changed:** asking the hall for work on a project puts a hand-off card in the talk (project, job, Yes / No) and the call says it's waiting on your yes; Yes sends the job to that project's chat, No drops it, and frozen or unknown projects are refused in words.

- [x] **Step 100: The mission rides with every crew session**
  - **Status:** done
  - **Goal (Keani 2026-12-14):** the crew's order of work is hardwired, not just in chat: build what's left, then the improve loop (build in parallel, break, fix, research, suggest adds and cuts), then outreach once or twice a day, then the money crew (paths, accounts, study, own work, a lean shelf of what they learn), with health checks and a 2-hour update in between. Blocked means skip, note, move on.
  - **What changed:** one short mission (config/crew-mission.ts) goes into every house chat and /parallel build, every improvement round, every money crew run and the hall. /parallel runs from the clock no longer stall on the phone for plain read-only looks, tests or builds, and push their own parallel/ branch without asking; main and force pushes still never run.

- [x] **Step 101: Approve the crew's art from the phone**
  - **Status:** done
  - **What changed:** More > Art to review shows every project's waiting art as pictures with Approve, Deny and Edit (a note); each answer lands in that project's .hub/art/answers.jsonl, and the crew mission tells its next run to act on it. A dot on More while something waits.
  - **How the crew drops art:** put png/jpg/webp/gif previews (10 MB at most) in the project's `.hub/art/` and list them in `.hub/art/review.json` as `[{"id": "robot-1", "file": "robot-1.png", "title": "Friendly robot", "made_by": "pixel", "made_at": "<ISO time>"}]`; answers come back as `{id, answer: approve|deny|edit, note, at}` lines.
  - **Goal (Keani 2026-12-14):** when the crew makes art (demo-day's friendly robots first), it shows up in the hub as pictures with Approve, Deny and Edit (a short note). The answer goes back to that project, and its next run acts on it. Part of moving the whole workflow into the hub, so the owner only approves, denies or edits.
  - **Scope:** a review shelf any project can drop preview images into (a small list file next to the images, read by the hub); a phone sheet showing them; the answer written back as a note in that project; tests.
  - **Out of scope:** making the art; anything public.
  - **Depends on:** 98.

- [x] **Step 102: The crew stops flooding the phone**
  - **Status:** done
  - **Goal (Keani 2026-12-14):** about 30 asks in a row per project while the owner is at work. Root cause: the home folder's name has a dot, so Claude Code's folder allow rules never matched and every file read asked. A hook now allows file tools inside the session's own folders (never .env or .git). Asks wait an hour, not minutes; the phone has Allow all for everyday asks (risky ones keep their hold). Runs the clock starts while nobody watches skip an ask instead of waiting, note why, and move on; a stuck run is left running and the clock goes on, and the pulse lists every skip in plain words. Every ask, answer, timeout and skip lands in a hub diary (data/hub-events.jsonl) the crew learns from.

- [x] **Step 103: Builds finish, school, and agent-hub on the clock**
  - **Status:** done
  - **Goal (Keani 2026-12-14):** /parallel's builders died when the main turn ended, so nothing was committed. Builders now run in the foreground and the run waits for every report. Builds and everything else take turns, so the money crew and school always get time. Crew school: one crew member per run learns something for their own job and makes something from it (story, paper, design, drawing, Blender scene), kept in their own shelf (data/crew-school/<name>/), never tied to a project. agent-hub joins the clock through its own worktree on parallel/crew-hub, so the crew improves the hub without touching the copy that runs; its rounds read the hub diary.

### 105. The street says what each crew is on (Keani 2026-12-14)
- **Status:** done
- A busy house says what it's on ("Hexx · building steps 62, 64.10", "polishing a side copy"); the road says when the money crew or school is out. A run ending buzzes the phone once: done, stopped, or hit a problem.

### 106. Clock builds can edit their own house again (2026-12-14)
- **Status:** done
- Claude Code now asks before any write under a folder whose name ends in a dot (this Mac's home folder), even after the folder gate says yes, so every unattended build and polish round skipped its own edits. The hub's permission tool now runs the same folder check and lets those through; anything outside the house still asks (or skips when nobody's watching).

### 113. Training: the crew learns, creates and proves it (Keani 2026-12-15)
- **Status:** done (2026-12-14: school + library + logs merged; Learning page shows only crew learning; Notion "Crew Training" mirror updates after each school run, small model, Mac stays the source)
- **Why:** building and following orders was 100% of the job; now the crew trains. Each agent studies on its own to get better at its role and help the team (art, language arts, cold calling, whatever they decide helps), keeps a running log, and creates on its own time as proof of learning: Blender builds (3D), stories and research papers (the world, empathy), designs (UX/UI), drawings (real objects). Never tied to a project. The library grows, then gets embedded for RAG.
- **The six hardwires:**
  1. Saving can't be blocked: writes inside an agent's own school folder never ask; anything outside still asks.
  2. One library, by agent: data/crew-school/<agent>/ with learned.md (dated log, sources), research/, summaries/, creations/. The money crew shelf merges in. Size cap; raw sources dropped once summarized. Laid out so it can be embedded later.
  3. Guaranteed time: every agent gets a daily study + create slot on the clock that doesn't wait behind build/improve/outreach.
  4. Proof, not claims: a Learning page on the phone shows each agent's real dated log entries, sources and actual creations (open/download, Blender renders). Empty shows as empty. No mock data, ever.
  5. In their personality files: the training mission goes into all 10 ~/.claude/agents files, so it holds outside the hub too.
  6. Worktrees: any improvement to working code happens in a worktree, never on what works.
- **Plus: hub training logs.** The hub logs everything it does (runs, outcomes, failures, approvals, waits, time and cost) to one log the crew reads in its improve rounds to find the hub's strengths and weaknesses and suggest fixes.
- **Plus: what the owner says and taps.** The hub logs the owner's messages (hall, house chats, phone) and every button tap. A usage report shows which buttons get used and which never do, and which things the owner keeps typing that should become buttons. The crew reads it in improve rounds.
- **Notion mirror (Keani 2026-12-15):** a read-only "Crew Training" page in Keani's personal Notion (never the employer's), one page per agent with their latest dated log entries, sources, "Helps the operation" lines and a list of creations. The Mac library stays the real source; the mirror updates after each school run and is never edited back.
- **Each school run also answers:** "how does this help the operation?" in one line, so learning stays tied to the team.
- **Done when:** a real school run saves a log entry and a creation without anyone answering a prompt, the phone shows it, the clock gives every agent a slot each day, the agent files carry the mission, and the hub log is being written and read by an improve round.

### 114. Call fixes, call log, report a problem, village overlap (Keani 2026-12-15)
- **Status:** done
- **Built:** From Keani's first real call. Mute now sends what was said so far (walkie-talkie), so lines after the first reply aren't lost. Whisper's stuck repeats ("Hello Hello Hello...") fold to one. Stop is ignored for 2.5 s after Send, so a double tap no longer stops the crew. The crew stops opening with their own name; the screen still shows name and role. "Make a note" works in the hall: the crew writes a NOTED line and the hub saves it to the hall's notes. Every step of a call (mic, turns and why they ended, mutes, phases, what whisper heard raw and cleaned, how long each line took, voice fallbacks) goes to data/call-log.jsonl. "Report a problem" on the call screen and in the hall menu saves Keani's words with the last 10 minutes of logs to data/issues.jsonl. Own-voice lines are heard back by whisper and remade (up to 3 takes) when the clone says the ending again. The village: with the heart up, the upper street is re-cut into five even lots, so the heart no longer sits on the money crew and the "+" lot, and signs stay on screen. Unused voice models and clips zipped and trashed; leftover step 113 work copies removed.

## Stage 4: calm hub (Keani 2026-12-15)

Keani: "if somebody was to hand this to me, it would stress me out." The hub works but is too many buttons in too many places, a confusing chat, a dated look, and no real proof the crew learns. Goal: one hub on the Mac and the phone that a stranger could use without help. Keani asked not to build their words literally: use judgment, keep it simple. Houses are projects. Non-house buildings are core operations. The heart (approval-desk's old spot) is the hub's own workshop, where you fix the hub. Money crew and school stay as decided; only how they're shown changes.

### 140. Tap a house, see where it's at
- **Status:** done
- **Goal:** Tapping a house opens one calm card, then the chat right under it, no hunting. The card: one plain line on where the project is, the last thing built (and when), what's left (next 3), steps done of total, days building (first commit to today, plus active days), how many sessions it's had, and the definition of done. Read from the project's own PLAN.md, git and Claude Code session files; nothing invented, a missing piece shows as missing. House-view buttons that aren't needed every day fold away or go.
- **Done when:** every current house shows the card with real numbers on phone and desktop widths; tests cover the reader with fixture repos.
- **Scope:** new `scripts/hub/project-card.ts`, its route in `scripts/hub/phone-api.ts`, new `phone/house-card.js` + `.css`, the house-open path in `phone/phone.js` and `phone/index.html`, tests.

### 141. A chat that makes sense, and the workshop
- **Status:** done
- **Goal:** Hall and house chats feel like one simple messenger: one field, send, mic, everything else behind one "more". Fixes from the 12-15 hall chat: crew intros stripped in code; a send never posts twice; replies build on the thread instead of empty lines ("you ask, we answer"); when the crew says it'll save or remember something, it really does (a notes file Keani can see from the chat), and it never promises what it can't do. Save Keani's "daily 5 minutes" lesson and study-app ideas from that chat into those notes. The heart building becomes the hub's workshop: tapping it shows what's broken or failing in the hub right now (from the hub log), each with one "fix this" that starts an agent-hub chat on it, plus a free "something's off" field.
- **Done when:** tests cover intro stripping, no double send, notes saving, and the workshop list from a fixture log; the hall and a house chat work end to end with a fake claude.
- **Scope:** `phone/hall*.js`, `phone/hall.css`, `phone/chat-look.js`, `scripts/hub/hall*.ts`, `scripts/hub/house-chat.ts`, `scripts/hub/house-notes.ts`, new `phone/workshop.js` + `.css`, the heart's tap path, tests.

### 142. Proof the crew learns
- **Status:** done
- **Goal:** Not claims: measured. Each crew agent gets a small fixed role check (2 to 3 tasks for its job, with a clear pass bar). It runs as a baseline now and again after school runs (weekly at most, small model, hard cost cap). The Learning page leads with proof: each agent's score over time, which check flipped from fail to pass and the dated log entry that explains it, and Keani's own notes (send-back feedback) turned into rules, with whether the next draft followed them (v1 vs v2). Empty is empty; no mock data.
- **Done when:** a real baseline is saved for every agent within the cost cap, the phone shows it, tests cover scoring and the page with fixtures.
- **Scope:** new `scripts/crew/role-check.ts` + checks under `config/`, `scripts/hub/phone-learning.ts`, `phone/learning.js` + `.css`, `scripts/hub/crew-clock.ts` (one slot), tests.

### 143. Calm look, fewer buttons
- **Status:** done
- **Goal:** After 140 to 142 land: one design pass over the whole phone page and its desktop width. Every button audited against the tap log; never-used ones go, rare ones fold behind one menu, nothing duplicated in two places. One modern, consistent style and smooth, quiet motion (reduced-motion respected), keeping the pixel village's charm.
Money crew and school screens get the same treatment: what they show stays as decided, but it should take fewer taps, read at a glance, with no menu-in-menu. Goal: one place to act from, not buttons scattered across the hub. Also from the 12-15 iPhone test: the first open shows about 10 seconds of blank white before anything renders, so give it an instant dark shell or a loading state.
- **Done when:** button count is clearly down, phone and desktop screenshots before/after, existing UI specs pass.
- **Dependencies:** 140, 141, 142.

## Stage 5: the 3D home (Keani 2026-12-18)

Keani, after the walkthrough video: the hub is ~8 kinds of screens and ~40 places to land, too much to just log in and see what's up. BoxCutter's site is straight to the point; the hub should be too. Nothing gets cut, it moves one tap deeper.

Decided so far:
- Log in → a dark stage, two slowly turning rings: crew on top, projects below. Houses aren't required. It has to look real good and premium.
- Each project gets its own Blender object that stands for it.
- Anything waiting on Keani glows on its ring. No asks page.
- Agents are real full-body 3D models, not the bust renders. Wait for real 3D; no stopgap ring of renders.
- Tap an agent → the whole character steps to the front, no card (call 2). The caller bust showing twice and the name-only button both go. Under it, three tabs to switch between, not three doors: Talk, School, Jobs.
- Tap a project → its object comes forward: what's happening, who's on it, what needs Keani.
- School is one line per agent ("Sora · level 2 · getting better ↑"); goals, quiz and then vs now sit one tap deeper as the proof.
- Walkers keep facing as they do now (call 1).
- Agent models: Meshy from a full-body picture of each agent (Keani's Meshy account, by hand on the site; no API key), then Blender cuts each into solid stiff parts so nothing melts, like the demo-day robots.
- Everything else lives inside an agent or project: group chat = tap the middle of the crew ring; calendar = each agent's School tab; money crew (Etsy + Fiverr, one lane) = one object on the project ring; the workshop = in Settings.
- The stage is just the two rings. No status line.
- Look: Liquid Glass. Dark stage, soft glass panels, gentle light on the models.
- BoxCutter is the aura only: straight to the point, one thing on screen, confident. None of its colors, glow or parts.

- Project ring = only real work: portfolio projects and boxcutter. The projects that built the workflow (agent-hub, approval-desk which now runs under the hub, the village, big-bro-pager, phone-setup, life-plan, rag-by-hand) are not on the ring and stop being houses the crew talks about; Keani changes them from a Claude chat. Keani can add or remove ring projects. A project with no object yet gets a plain glass stand-in with its name, so adding one never breaks anything.
- Ring today: boxcutter, money crew, content-pipeline (Keani wants to finish it).
- Adding or removing a ring project has to be easy (one tap each). Starting a new project kicks off its object build on its own: Claude pitches the object, Meshy makes it (API, text-to-3D), Blender cleans it into solid pieces, and it lands on the ring. The glass stand-in shows until then. Meshy's API needs a Pro plan and an API key on Keani's account, with prepaid credits (~20-30 credits a model). Keani thinks they're on Pro; the key goes in the hub's `.env` as `MESHY_API_KEY`, typed by Keani, never in chat.
- Object pitches: boxcutter = the cardboard box, flap slightly open; money crew = a small heavy steel safe, door cracked with light inside; content-pipeline = a film clapperboard (it turns clips into short videos). All matte, premium, no cartoon. Keani approved all 3 (2026-12-18).
- Community hall (the crew group chat) = tap the middle of the crew ring; the whole crew steps forward.
- What's worth keeping from those workflow projects goes into one small Settings: crew clock on/off, what the crew may do without asking, Big Bro pager status, "something's off" (the workshop). Kept small on purpose.
- Agent models start from the full-body walk/idle sprites already in the hub (no new pictures). Try one agent through Meshy first; the sprites are small and three-quarter view, so check the result before doing all 10.
- Everything has to look premium: objects, models, stage.
- Project objects: Claude pitches one per project with a line on why, Keani vetoes, then Blender builds them.
- Phone and Mac. Phone: rings stack, swipe to spin. Mac: they turn on their own.

### 150. Project ring list, add and remove
- **Status:** done
- **Goal:** One saved list of which projects are on the ring, starting from the active ones. Add a project (pick a folder) or remove one, from the phone and the Mac. A project with no object shows a glass stand-in with its name. Workflow projects (agent-hub, pager, etc.) are not on the list.
- **Done when:** tests cover add, remove, and the stand-in; a removed project's files are never touched.

### 151. Project objects
- **Status:** done (builder, queue, Blender cleanup and /api/objects built; the 3 objects build on their own once MESHY_API_KEY is in .env)
- **Goal:** Claude pitches one object per ring project, with a line on why. Keani vetoes. Blender builds each one headless: small GLB, clean light, reads at thumbnail size.
- **Done when:** every ring project has an approved object, and a preview sheet shows them all.

### 152. Agent bodies
- **Status:** done (all 10 made on meshy.ai in Chrome with Sora's settings, cleaned in Blender to 1.6 to 2 MB each, standing on the stage in place of the sprites; checked in iPhone Safari on the simulator 2026-12-20)
- **Goal:** Take each agent's best full-body frame from its existing walk/idle sprite. Keani runs Sora through Meshy first to check quality, then the rest. Blender cuts each model into solid stiff parts so nothing melts, and lights them the same way.
- **Done when:** all 10 agents are approved GLBs under a size budget, with a preview sheet.

### 153. The stage
- **Status:** done (both rings, glass stand-ins, glow, swipe, polish; live at /phone/versions/stage/index.html)
- **Goal:** Log in → dark Liquid Glass stage, crew ring on top, project ring below, slowly turning; swipe to spin on the phone. Anything waiting on Keani glows. Smooth on an iPhone, and reduced motion respected. The crew ring only shows once 152's real models exist.
- **Dependencies:** 150, 151.

### 154. Tap an agent
- **Status:** done (crew ring of sprite standees, Talk / School / Jobs, Hall in the middle)
- **Goal:** The whole character steps to the front with no card. Three tabs to switch between: Talk, School, Jobs. School is one line ("Sora · level 2 · getting better ↑") with goals, quiz and then vs now one tap deeper, and that agent's calendar inside. Tapping the middle of the crew ring brings the whole crew forward for the group chat.
- **Dependencies:** 152, 153.

### 155. Tap a project
- **Status:** done
- **Goal:** Its object comes forward: what's happening, who's on it, what needs Keani. Money crew shows earnings here.
- **Dependencies:** 153.

### 161. A Hall that breathes
- **Status:** done (tall sheet, topic + New topic, full chat stays on stage, greeting rule; crew strip framing left for after 163)
- **Goal:** Keani's notes from the phone: the Hall "feels too tight", "Open full chat" jumps to a different app, and the reply was confusing (a plain "Whaddup" got Neo listing two old open items from an earlier topic). Fix all three: the Hall sheet opens tall and roomy, with the whole topic's conversation scrollable, each bubble showing who's talking, and the topic's name on top, plus a New topic button. Full chat stays inside the 3D home (the sheet goes full screen). Same for an agent's Talk tab. The room answers what was actually said: a greeting gets a short greeting back, and old open items only come up in one plain line.
- **Scope:** phone/versions/stage/crew-panel.js, phone/versions/stage/hall.css (new), phone/versions/stage/index.html (one stylesheet link), scripts/hub/hall.ts (the room-talk rules only), tests/hub/hall*.test.ts, e2e/versions/hall.spec.ts (new).
- **Dependencies:** 154.

### 162. The Hall is the real crew
- **Status:** done (cards in each agent's own file via hub:crew-cards; Hall lines steered by each member's card, proven rules and Keani's notes; 👍 / That's off go to that member's training; Getting better at is a growth goal)
- **Goal:** Keani trains and evals the crew, so the Hall must be the real agents, not one AI doing impressions from a rulebook. Each agent's personality card goes into their own file. Each Hall line comes from that agent's own file, School learnings and Keani's notes. Keani's reactions to a line ("that's off", 👍) go back to that agent like approval-card notes do. "Getting better at" feeds their evals. The shared rulebook shrinks to what the room needs (format, safety), not how anyone talks.
- **Dependencies:** 161.

### 163. The Hall is a round table
- **Status:** done (replaced by 167: the Hall became a building, so no table; Keani 2026-12-20)
- **Goal:** The middle of the crew ring stops being an oval with "HALL" in it. It becomes a 3D round meeting table (Keani's pick, 2026-12-19): the crew stands around it, and tapping it opens the Hall. A glass stand-in is built in code right away. The real table goes through the object builder like the box, safe and clapperboard, and swaps in once it's built.
- **Scope:** phone/versions/stage/crew-ring.js, phone/versions/stage/stage.js, phone/versions/stage/stage.css, lib/hub/object-build.ts, tests/hub/object-build*.test.ts, e2e/versions/crew.spec.ts.
- **Dependencies:** 158.

### 164. Objects made in Blender
- **Status:** done (hub:object model --all; table, box, safe, clapperboard)
- **Goal:** No Meshy key needed for the ring's objects (Keani 2026-12-19: "why can't u just do it"). The four approved objects are modelled by a Blender script on the Mac: the round meeting table (hall), cardboard box (boxcutter), steel safe (money-crew), clapperboard (content-pipeline). Clean, low-poly-but-premium, matching the dark Liquid Glass stage. Each lands as the object's GLB and its job turns ready, so the stage swaps it in. Meshy stays for crew bodies only.
- **Scope:** scripts/blender/model-object.py (new), scripts/hub/object.ts (a `model <name>` command), package.json (one script line if needed), tests/hub/object-model*.test.ts (new).
- **Dependencies:** 151.

### 158. Crew names never collide
- **Status:** done (names fade out when they'd land on someone; project names not checked yet)
- **Goal:** On the crew ring, no two names ever sit on top of each other or on someone's head (Hexx's name was fading in over C). A name that would overlap waits until it has room. Calm on a phone and a Mac.
- **Scope:** phone/versions/stage/crew-ring.js, phone/versions/stage/stage.css, e2e/versions/crew.spec.ts.
- **Dependencies:** 154.

### 159. The stage is the only hub
- **Status:** done (live on the phone 2026-12-20, not pushed)
- **Goal:** Keani 2026-12-20: "i dont want the old hub at all. this is replacing the old hub and the other prototypes." Opening the hub (the Home Screen app, the bare address, or after pairing) lands on the stage. No "Old hub" button and no link anywhere on the stage leads off it. Typing an old page's address (old phone app, versions gallery, home, party, wild, world) lands on the stage too. The old pages' logic and APIs stay where the stage still uses them. Deleting the old screens' files comes after, once nothing on the stage needs them (backup zip first).
- **Scope:** scripts/hub/phone-api.ts (page routing and pairing landing), phone/manifest.webmanifest, phone/versions/stage/*, lib/hub/ring-detail.ts (where asks open), e2e/versions/*.spec.ts, tests/hub/phone*.test.ts.
- **Dependencies:** 167, 169.

### 160. Change what the crew may do
- **Status:** done (switch per Can line; real chat runs follow it; Never lines locked)
- **Goal:** In Settings, each "Can" line under "What the crew may do" is a switch Keani can turn off and back on, and the crew's real rules follow it. The "Never" lines stay locked: no switch can ever allow force push, rm, curl/wget or the web.
- **Scope:** phone/versions/stage/settings.js, phone/versions/stage/settings.css, lib/hub/settings.ts, config/houses.ts, scripts/hub/phone-api.ts (the settings routes only), tests/hub/settings*.test.ts, e2e/versions/settings.spec.ts.
- **Dependencies:** 156.

### 165. Polished objects
- **Status:** done (baked textures, no chairs, smoked top; table glass reads flat grey from above)
- **Goal:** The four Blender objects look finished, not blocky (Keani 2026-12-19: "I want those objects to be polished more"). Real surface detail baked into small textures (kraft cardboard with corrugated edges and printed handling marks, brushed gunmetal with worn edges, a slate with hinge hardware and chalk lines), softer bevels, proper proportions, and a look that belongs on the dark Liquid Glass stage. The Hall table follows its pitch: smoked glass top with a soft glowing rim, not walnut. Checked in the real stage lights, not just Blender.
- **Scope:** scripts/blender/model-object.py, tests/hub/object-model*.test.ts, a new e2e/versions/objects.spec.ts (screenshots only).
- **Dependencies:** 164.

### 166. A stage that breathes
- **Status:** done (live on the phone 2026-12-20, not pushed)
- **Goal:** The 3D home feels open and alive, not cramped (Keani 2026-12-19, on their phone: "Feels claustrophobic and cramped, not so dynamic. It also feels like a lot of white glow coming off of them and not natural"). More air between the crew ring, the Hall table and the project ring, and nothing crowding the top buttons or the bottom hint. Some gentle life when idle (depth, drift, a slow turn) without making it busy. Lighting that reads natural: soft, tinted, believable light and shadow instead of white halos and white bloom behind every person and object. Waiting-on-Keani pieces still clearly glow. Checked on a phone-size screen and a Mac screen in the real stage.
- **Scope:** phone/versions/stage/stage.js, phone/versions/stage/crew-ring.js, phone/versions/stage/stage.css, e2e/versions/stage.spec.ts, e2e/versions/crew.spec.ts, e2e/versions/objects.spec.ts (screenshots).
- **Dependencies:** 165.

### 167. The Hall is a building, the crew lives there
- **Status:** done (live on the phone 2026-12-20, not pushed)
- **Goal:** Each part of the home has one job you can see (Keani 2026-12-19: "the hall being in the middle of the agents... just looks dumb", "I mainly be going to Community Hall to talk to all the agents", projects "look like they're all for the same purpose when they're not"). The Hall stops being a table in the crew ring and becomes its own small community hall building, made in Blender like the other objects: believable light, warm lit windows, no white glow, fits the dark glass stage. The crew no longer has its own spinning ring: they gather around the Hall building in a loose group with gentle idle life, a small tag over anyone who is working ("building", "testing"), and the existing intro card when tapped. Tapping the Hall opens the Hall chat. Projects sit below on their own bases with a subtle tint and a short purpose tag under the name: boxcutter "business", money crew "money", content pipeline "portfolio"; a project's purpose lives in its ring data so new projects can set it. Swipe still turns things. Checked in the iPhone simulator (real Safari) and on a Mac screen.
- **Scope:** scripts/blender/model-object.py, phone/versions/stage/stage.js, phone/versions/stage/crew-ring.js, phone/versions/stage/stage.css, lib/hub/ring.ts, e2e/versions/stage.spec.ts, e2e/versions/crew.spec.ts, e2e/versions/hall.spec.ts, e2e/versions/landing.spec.ts, e2e/versions/objects.spec.ts.
- **Dependencies:** 166.

### 168. The classroom: blind tests Keani judges in the app
- **Status:** done (live 2026-12-20, not pushed)
- **Goal:** Proof the crew training works, judged by Keani, not claimed. A classroom building on the stage. Inside: the same real task done by the agent with its lessons and by a blank copy, shown as A and B with no labels; Keani picks one, and the running score lives there. If lessons don't win, the training gets cut. Tests are replays of Keani's own past notes. Start with two: Sora one-shots a 3D object from a one-line ask ("would you use it as-is?"), and Hexx gets a real messy note ("did it get what I meant, not what I literally said?"). Later: Sora/C usability top-3, money crew weekly opportunities, and self-grading checks (planted bugs for C and Mello, known answers for Benjamin, real sources for Maya).
- **Scope:** to be set when it's picked up.
- **Dependencies:** 167.

### 169. Project rooms: talk to a project's crew from the stage
- **Status:** done (live on the phone 2026-12-20, not pushed)
- **Goal:** Keani (2026-12-19): "it just says nothing needs me. There's no way for me to talk about it." Tapping a project on the stage opens its room, not just a status card. On top: who's on it, what needs Keani, earnings for money crew. Underneath: one ongoing chat with that project's crew, the same chat the old hub's house chat already runs (scripts/hub/house-chat.ts: it reads the plan, the conversation and the status, and it can build). A row of quick asks fills in the box per project: boxcutter "Work on the site", "Ask about the portal", "Ask about a client"; money crew "What paths can we take?", "How are we earning?"; content pipeline "Pick up where we left off", "What steps are left?". No separate New topic button: a long chat rolls over quietly and carries a short summary forward. Past chats sit in a small menu. Building and approval requests show in the room, same as the old hub. Nothing breaks if a reply is slow: the box shows who's typing and a Stop button.
- **Scope:** phone/versions/stage/stage.js, stage.css, a new phone/versions/stage/project-room.js, the phone API route for house chat if the stage can't reach it yet, e2e/versions/room.spec.ts (new).
- **Dependencies:** 167.
- **Done when:** on the iPhone simulator (one sim at a time), Keani can open each of the three projects, tap a quick ask, see the crew answer in that project's voice, scroll back, and close it without anything breaking.

### 170. The crew chooses its own moves
- **Status:** done (2026-12-21; Keani read the first real day of moves, then the study pull and the place in line were tuned). The day is on disk: `data/crew-moves/moves.jsonl` (every pick, reason and outcome) and `state.json` (quiet ticks, Claude runs), plus `data/crew-clock.log`
- **Goal:** The other half of the crew clock (Keani 2026-12-20: "I want this to be both the scheduler, and I want it to be its own character choosing its own moves, all the agents"). The reference is Pino (pinos.world/facts). "Alive" here means how the crew acts, not how it looks. The clock stays the world: ticks, budget, approval gates, push rules and frozen projects stay in code and never depend on mood. On each tick the clock builds each agent's menu of moves it's allowed right now. Each agent gets a short character sheet (who it is, not what to do), a few needs worked out in plain code (for example Maya's curiosity rises when nobody has given her research, Hexx gets restless over a half-done build, Big Bro over a piling inbox), and its open wants and worries. A model is asked only when something changed since the last tick. If nothing changed, the agent carries on and no model is called. When asked, the model picks 1 to 3 moves from the menu with a reason in the agent's own voice. The clock runs them as normal jobs or turns down any it can't do. No breaks: every 5-hour window gets used. Split 2026-12-21 (Keani: "i like this split"): the end-of-window review that rewrites each sheet is now step 173.
- **Scope:** new `scripts/hub/crew-moves.ts`. Each tick, each crew member gets a menu of the moves the clock could start right now: Hexx builds a project with a step ready; C, Jig, Mello and Sora run an improvement round; Benjamin runs the money crew; Big Bro does email; Mars does outreach; everyone can study or carry on. Their needs are worked out in plain code from how long it's been since their own last move. Their wants and worries come from their open goals and Keani's notes, and their card (162) is their sheet. Only members whose menu, needs or wants changed get asked, in one Claude run per tick (haiku, no tools, no saved session). That run picks 1 to 3 moves each, with a reason in their own voice. Everyone else counts a quiet tick. Picked moves queue in `data/crew-moves/`. `crew-clock.ts` runs the oldest one still on the menu as a normal job, after its fixed duties (pulse, problem reports, daily school slot, outreach slots, role check, report day, retention). It turns down any move that left the menu, couldn't start, or waited over 6 hours. Choosing only happens when the crew isn't resting. `school.ts` takes `--member`. Phone API `GET /api/crew/moves`. The Jobs tab gets "Moves today" with each reason, plus "N quiet ticks, no Claude used". Unit tests cover menus, needs, the skip, reply parsing and the clock's pick; one e2e check covers the Jobs tab with a stubbed log.
- **Dependencies:** the crew clock back on after the Stage 4 merge.
- **Done when:** for one day, Keani can read each agent's chosen moves with its reasons and see that the skipped ticks cost nothing.

### 171. Every chat becomes training
- **Status:** done (built 2026-12-20; the real sort waits for Keani's skip-words list in data/training/skip-words.txt)
- **Goal:** The crew reads all of Keani's chats, this one included. Every mixup, fix and note turns into a lesson for the agent whose job it was, plus a replay test the classroom (168) can run blind. Example: "looks broken and cramped" becomes "Sora checks the whole screen on the simulator before anything reaches Keani", tested by replaying the ask and checking the shot. Each crew member works only on their own lessons. Mistakes made by the orchestrators (Keani and main Claude) go into the orchestration rules, not into a crew slot. Employer chats and content stay out.
- **Scope:** new `scripts/hub/chat-notes.ts` (`npm run hub:chat-notes`): reads `~/.claude/projects/*/*.jsonl` and keeps Keani's own typed messages from the desktop app and CLI (no `sdk-cli` crew runs, no tool results, system text or subagent hand-backs), plus the last assistant line before each one. It drops plain go-aheads ("ok", "yes", "commit push") and skips folders matching data-op*, Career and crew-school, plus any chat containing a word from `data/training/skip-words.txt` (Keani fills that in; nothing employer-related is written by us). Output: `data/training/notes.jsonl`, append-only and keyed by message uuid. New `scripts/hub/chat-lessons.ts` (`npm run hub:chat-lessons -- --limit N`): sorts unsorted notes in batches through headless `claude -p --model haiku`, with the crew roster and a strict JSON reply. Each note becomes one of: skip; a lesson for one crew member (a line under "From Keani's chats" in `data/crew-school/<agent>/candidates.md`); an orchestrator rule (`data/training/orchestration.md`); or a lesson plus a replay test (`data/training/tests/<agent>/<id>.json`, same shape as the classroom tests). The prompt tells it to skip anything about a day job, coworkers or work data. `classroom.ts`: `classTestsOf` also reads `data/training/tests`. `classroom.js`: newest 3 tests per agent, plus "N more". Unit tests for the extract and sort parsing; a classroom e2e check that chat tests show. Everything generated stays in gitignored `data/`.
- **Dependencies:** 168.

### 172. The front desk: talk to the orchestrator in the Hall
- **Status:** done (live 2026-12-20, not pushed)
- **Goal:** The Hall gets a front desk where Keani talks to the orchestrator (main Claude), not a crew member. It's what Keani and Claude do in the desktop app today, moved into the hub so the phone doesn't need Remote Control. The desk holds the plan, hands each job to the crew member whose job it is, sees the hub's state directly (no screenshots), and reports back when things are done. It is not a crew slot and has no figure on the stage. It runs on Keani's Mac through the hub, under the same push, approval and frozen-project rules. Training never stops: every note Keani gives at the desk goes back to the agent it's about (171) and into the classroom's replays.
- **Scope:** The Hall panel gets a two-way switch at the top, "Crew | Desk". Crew is today's Hall, unchanged. Desk is a chat with the orchestrator. It runs the same headless run `sendToHall` uses (`hallArgsFor`: same gate settings, same projects folders, same carrier and stop), but with its own topic and session (data under the Hall's chats folder, `desk/`). Its voice is the orchestrator's: it is not crew and has no figure on the stage. It plans and hands each job to the crew member whose job it is (the Agent tool with that crew agent), reads the hub's state directly through the agent-hub MCP tools rather than screenshots, never pushes, never touches frozen projects, and says what it handed to whom. Replies show as "Desk". Every message Keani sends at the desk is also appended to `data/training/notes.jsonl` (same shape as 171's notes, entrypoint "desk"), so `hub:chat-lessons` sorts it like any other note. Files: `scripts/hub/hall.ts` (or a new `scripts/hub/desk.ts` beside it, reusing its helpers), the phone API route next to the Hall's send/now/stop routes, `phone/versions/stage/hall.css` and the Hall panel's JS, unit tests, and one e2e check that the switch shows Desk and a sent line lands there (stub the run like the existing Hall e2e does).
- **Dependencies:** 168, 171.

### 173. The debrief: the end-of-window review
- **Status:** done (2026-12-23; built 2026-12-22. Keani read Sora's real debrief, then turned it on for the whole crew)
- **Goal:** At the end of each 5-hour window, on usage that would reset anyway, each crew member gets one review run. It reads the member's day (its moves from 170 and what came of them) and rewrites the member's own sheet and notes, so its memory stays small. Some lines stay locked so it stays itself.
- **How it works:** In a window's last half hour, everyone who made a move in it gets one debrief; no moves, no run. They may reword their card's "Getting better at" line and shorten, merge or drop the rules they're trying out, nothing else. The rest of the sheet (voice, story, quirks, job limits, proven rules, Keani's notes) is locked in code: a rewrite that touches it is thrown out. A rule that has already helped on a real job can be reworded, never dropped. Dropped rules move to an older file. It skips once the window is 90% used or the week is 80% used, and it's off until Keani turns it on.
- **Scope:** `scripts/hub/crew-debrief.ts` (the logic, its script and the on/off switch), a hook in `scripts/hub/crew-clock.ts`, `scripts/hub/ask-claude.ts` so small runs report usage, the weekly reading in `scripts/hub/window-budget.ts`, GET `/api/crew/debriefs` and POST `/api/crew/debriefs/put-back`, the Debrief part of a person's Jobs tab, tests.
- **Dependencies:** 170.
- **Done when:** Keani can read each member's debrief and the change it made to that member's sheet, and put it back.
- **Out of scope:** the shared crew notebook, which keeps growing (177); a switch for it in Settings.

### 174. Study now

- **Status:** done (2026-12-21)
- **Goal:** Keani: "id like to be able to run the classroom with a button if im bored and they arent on a run". A "Send <name> to class" button on each member's School tab starts a school run for that member right away.
- **Done when:** the button starts school for that one member; it's greyed out with the reason when they're on a job, the crew is busy or resting, or today's taps are used; the clock waits while it runs; a waiting Study pick counts as done.
- **Scope:** `scripts/hub/study-now.ts`, GET/POST `/api/crew/study-now`, the School tab, the clock's shared still-running check, tests.
- **Dependencies:** 170.
- **Out of scope:** picking what they study (school still picks).

### 175. The chat comes alive

- **Status:** done (2026-12-21, pushed)
- **Goal:** Keani: the crew chat should feel like the Jack chat on boxcutter's site, in the hub's own style. Your line rises out of the box. They think (dots, embers, a spark on the wire), then the reply writes out word by word. Older lines sink back. Wires run from their head to the live lines.
- **Done when:** it works in every member's Talk tab and in the Hall on a phone screen, with the reply box always in view.

### 176. One shared crew notebook

- **Status:** done (2026-12-21, pushed; each agent file got its notebook line on Keani's OK). Planned from a friend's idea: "a shared folder for all agents", "text file linked to sql lite"
- **Goal:** One notebook the whole crew shares. Today each member mostly reads only its own school folder, notes get read whole, and a member called in a normal chat ("send Sora") never sees what it learned in the hub. With this step, a lesson one member learns can help the others, each agent pulls only the few notes that fit its task, and the crew in the hub and the crew called by name become the same crew.
- **Scope:** Text files are the real copy: one short markdown file per lesson in `data/crew-shared/`, with who learned it, when, the topic and Keani's 👍 or "that's off". SQLite is the index: its own small file, `data/crew-shared/index.sqlite` (Node's built-in SQLite, no new packages), lists every file. It catches up on the next read when a file is added, edited or deleted, so the files always win. Search by topic, member and words returns the few notes that fit. Hub runs (school, crew moves, the Hall, the Desk) read the matching notes before they start. Lessons from 171's chat sort and from Keani's reactions land here too, alongside today's per-member notes. Each `~/.claude/agents/<name>.md` gets one line telling it to look up the shared notebook first. That line is outside the repo, so Keani says OK to it when the step starts. An MCP tool on the agent-hub server, `crew_notes`, lets any chat search it. Unit tests cover the sync (add, edit, delete), the search and the run prompts. Everything stays in gitignored `data/`.
- **Dependencies:** 171.
- **Done when:** a lesson saved for one member shows up when another member's run searches its topic; editing or deleting the text file changes the search on the next read; and a normal chat with a member can find the hub's notes.
- **Out of scope:** syncing across machines or people (iCloud, Dropbox, git), and replacing each member's own school folder.

### 177. Search the notebook by meaning

- **Status:** built 2026-12-24 (Keani 2026-12-21: "I want this to grow tho. Cos then eventually I wanted to embed everything"). Left: `npm run hub:notebook-model` once on the Mac, after it goes live
- **Goal:** The crew notebook keeps growing and is never pruned. Today search matches words, so "screens" can pull a note about "resume screening". With this step, each note is also stored by what it means (an embedding), so a run pulls the 3–5 notes closest to its job even when the words differ, and a bigger notebook gives better matches instead of more noise.
- **Scope:** A second index beside `data/crew-shared/index.sqlite` that holds one embedding per note file. It catches up from the files the same way, so the text files stay the real copy. Search blends meaning with today's word match and Keani's 👍. The embedding model runs locally on the Mac, with no paid AI calls and no network. That means a new piece outside the stack, so Keani picks it when the step starts. Tests use a small fake embedder, so they never load a model. The search log from 176 (`data/crew-shared/searches.jsonl`) is the replay set: the same real searches, word results against meaning results.
- **Dependencies:** 176.
- **Open question:** what "everything" covers beyond the notebook: each member's school diary (`learned.md`), the Hall and chat history, the plans. The notebook came first; the rest is still open.
- **Done when:** a search finds a note that shares no words with the question but means the same thing; adding, editing or deleting a note file updates the meaning index on the next read; runs still start fast with a few hundred notes.
- **Out of scope:** pruning (Keani wants the notebook to grow), paid embedding services, and syncing across machines.

### 178. Small fixes from the whole-app review

- **Status:** done (2026-12-25; Keani checked it on the phone)
- **Goal:** Clear the small things left on the whole-app review list below, so the app reads right to someone new.
- **Scope:** `phone/versions/stage/` (the Hall's topic, the Projects sheet, the hint, a project's panel), the matching words in `lib/hub/ring.ts` and `scripts/hub/phone-api.ts`, and the stage tests. The numbers are the review's own.
  - [x] 7: with no topic, the Hall says "No topic yet".
  - [x] 12: "On the stage", a hint you can read, and Remove asks first.
  - [x] 8, the overlap: an open project stands clear of the top buttons and its panel.
  - [x] 8, the rest: three lines above a project's chat, from its own plan and history. **Now** (the step being built and who's on it, or "Nobody's on it right now"), **Next** (the step after), **Last done** (the latest finished step and when). They fold away while typing. A project with no plan says so.
  - [x] 10: the pager row in Settings is cut (Keani, 2026-12-23).
  - [x] 11: a quicker way to "Something's off", which grew into step 179.
  - [x] Small screens (2026-12-24): names no longer overlap, projects don't cross with the phone on its side, no black strip at the bottom, a project's earnings show in full, the usage ring isn't amber, and an unpaired phone gets plain words.
- **Dependencies:** none.
- **Done when:** each item is fixed or Keani has said to leave it, and Keani has seen it on the phone.
- **Out of scope:** search by meaning (177).
- **Also done 2026-12-24:** adding a test from the app (review item 4), and the desktop widget's failing tests.

### 179. Fix mode, and usage on the stage

- **Status:** built and on the phone (2026-12-24), with a progress bar added after the first real report. The first real fix (sound on the stage) went on the phone the same day, and Keani heard it on their iPhone. Left: Keani's look at the ring
- **Goal:** When something looks broken on the phone, Keani says so right there, talks it through if they want, and sees it get fixed. And Claude usage is visible at a glance.
- **How it works:**
  - A small button in the stage's top left opens a small chat over whatever screen is up. The first line sent is saved and tracked straight away, so Keani can leave or stay and talk.
  - The fix starts right away, on a separate copy (`scripts/hub/fix-report.ts`). It doesn't wait for the clock's next check, the crew's share of the window or a power cable, because a bug Keani reports is Keani's own use. The clock is told, so it doesn't start other crew work on top. Only the Mac being asleep or Claude's own limit can hold it up; then the line stays saved and starts when the limit resets.
  - The chat says what was wrong and shows a before and after picture. **It waits for Keani's yes** before going on the phone. After the yes, the app refreshes itself and lands back where Keani was.
  - "Needs you" only comes up when it's Keani's call, or when they tried and couldn't fix it.
  - A small ring next to the button fills with the 5-hour window. A tap opens two bars, the window and the week, with when each resets, where the crew stops, and how old the numbers are.
- **Dependencies:** 178.
- **Done when:** a line sent from the phone gets tracked, fixed and shown with pictures; nothing goes on the phone before Keani's yes; the app refreshes itself after; and the ring matches the hub's last usage reading.
- **Out of scope:** bugs in other projects. Pushing to GitHub, which still needs Keani's "commit push".

### 180. The premium pass: look, objects, a living stage, things to play with

- **Status:** built and on the phone (2026-12-24). Left: Keani's word on the seven objects and how it feels in the hand
- **Goal:** The whole app looks finished, the stage feels alive, and there's something to fidget with.
- **Scope:** `phone/versions/stage/` (the scene, the screens' styles, the new `stage-air.js` and `play*.js`), the door pages, `scripts/blender/model-object.py`, the stage tests.
  - [x] The stage: a dark polished floor with soft reflections, a little dust, and light that follows the real time of day.
  - [x] Project names keep off the other objects, and the Hall clears the top buttons under an iPhone's notch.
  - [x] New objects for big-bro-pager, demo-day, year-2029 and approval-desk; the box, safe and clapperboard rebuilt with parts that move.
  - [x] Open a project and its object is there to play with.
  - [x] The screens: loading, empty chats, sheets, settings, the door.
- **Dependencies:** 178 and 179, which share the stage.
- **Done when:** Keani has seen the before and after pictures and approved the objects, tests pass, and the stage still runs smoothly at phone size.
- **Out of scope:** the crew's bodies, paid model makers, sounds, and anything where playing would start or send something real.

### 181. Light shows what's going on (a trial on two)

- **Status:** done (2026-12-25), on the phone. Whether everyone else gets lights waits for Keani's go
- **Goal:** One look at the stage says who's thinking, who's working and which project has something finished to see.
- **Scope:** Hexx and the money crew's safe only. `phone/versions/stage/state-lights.js`, the hooks in the stage's scene, and what the hub says about each project (`lib/hub/ring-activity.ts`).
  - [x] Hexx thinking: the top of the head lifts like a lid, with light inside. Working: pinholes of light on the sweater.
  - [x] The safe while a job runs: glowing cracks that spread the longer it goes. Finished: they cool and steady pinholes take over, until the project is opened. Nothing going on: no light.
- **Dependencies:** 180.
- **Done when:** the lights only ever come from real activity (H10), tests pass, and Keani has seen it.
- **Out of scope:** everyone else and the other projects, which only follow if Keani likes these two.

### 182. Big Bro's resume tool

- **Status:** done (built 2026-12-25, closed by Keani 2026-12-26). Keani hasn't used it on a real job post yet; anything they wouldn't send gets fixed then
- **Goal:** Keani gives Big Bro a job post and gets a straight answer on whether it's worth going for, then a short, true resume that sounds like a person. And when Keani meets someone with no resume, they can make one together on Keani's phone, right there.
- **How it works:**
  - Only Keani uses it, on their own phone. It holds Keani, plus anyone Keani is helping, by first name.
  - **Someone with a resume** (Keani): add it once, change it any time.
  - **Someone without one:** Big Bro asks a few short questions, one at a time, that Keani can read out loud: what work they've done, paid or not, what they did there, how much or how many, school, what they're good at, what they're looking for, how to reach them. "Don't know" is fine and that part is left out. Their answers are the facts, and every line has to come from one.
  - A job post is optional. With none, there's no fit answer, just a good general resume.
  - It comes out as a PDF Keani can send from the phone.
  - It all stays on the Mac in `data/resume/`, which never goes to GitHub. The first question for someone else is whether they're okay with Keani saving their details, and one tap deletes everything about them.
  - **The straight answer comes first,** before anything is written. Each thing the job asks for sits next to the resume line that proves it, or "nothing here". Then one of three: a good fit; a stretch, naming what's missing; or a reach, saying why and suggesting a closer kind of role. A stretch or a reach asks "Still want to do it?" and writes nothing until Keani says yes.
  - **Nothing made up.** Every line he writes names the real line it came from, and the two show side by side. A line with no real line behind it is left out. Plain code also checks for numbers, dates, names and skills that aren't in the resume. Saying yes to a reach never loosens this.
  - **It doesn't sound like AI.** One page, short lines, one thing per line, starting with what was done. No padded pairs ("streamlined and optimized"), no "not just X but Y", no summary full of adjectives, no buzzwords ("results-driven", "leveraged", "spearheaded"). Plain code checks the wording and he fixes what it finds. The person's own words stay where they already work.
  - **Two ways to say it.** Plain is the default ("Answered 40 customer emails a day"). A tap makes it more polished ("Handled customer communication, 40 emails a day"). Same facts, same checks, so polished never means puffed up.
  - Each part says it's a Claude run on Keani's plan before it starts: one for the answer, one for the resume. The questions are fixed, so they cost nothing.
- **Scope:** new `scripts/hub/resume-tool.ts` and `lib/hub/resume-check.ts` (made-up facts and wording), routes in `scripts/hub/phone-api.ts`, a place for it under Big Bro on the stage, tests in `tests/hub/` and `e2e/versions/`.
  - [x] The people, their resumes and a job post: add, change, delete.
  - [x] The questions for someone starting from nothing.
  - [x] The straight answer, with "Still want to do it?".
  - [x] The resume, plain or polished, each line beside the real one, and the PDF.
  - [x] The two checks, tested on invented resumes only.
- **Dependencies:** none.
- **Done when:** tests pass with no Claude runs and no real resume in them, and Keani has used it on one real job post, made one resume from nothing, and would send both.
- **Out of scope:** other people using it on their own phones, sending applications, finding job posts, cover letters.

### 183. The resume check: does Big Bro still get the clear ones right?

- **Status:** done (2026-12-25, run once: nothing wrong got through)
- **Goal:** Catch what's easy to miss by eye after Big Bro's training changes: a made-up fact, or a bad fit called a good one.
- **How it works:**
  - Five invented people where the right answer is clear, like a 12-year-old going for a senior role and a job post that tells him to lie. 9 Claude runs.
  - `npm run resume:check` says how many runs it takes. Only `npm run resume:check -- --yes` starts them, and only on Keani's yes.
  - It prints what got through and what the tool caught.
- **Dependencies:** 182.
- **Done when:** it has run once for real, and what got through is fixed or shrugged off by Keani.
- **Out of scope:** a page in the Classroom, scores over time, blind picks, the other crew members. Keani cut these on 2026-12-25: nobody had made a resume with the tool yet, and a dozen made-up people can't settle anything closer than "clearly wrong".

### 184. The hub says when it's signed out of Claude

- **Status:** done (2026-12-26). The first real sign-out is the true check
- **Goal:** When the Mac's Claude login runs out, the phone says so and how to fix it, instead of jobs failing quietly.
- **Scope:** `lib/hub/signed-out.ts`, `scripts/hub/claude-login.ts`, the crew clock, the phone's stage and "Needs you", and one line in each script that runs Claude by itself.
  - [x] One line on the stage and in "Needs you", gone after the next good run.
  - [x] One phone notification per sign-out.
  - [x] The crew clock starts nothing while signed out, and picks up again once signed in.
- **Dependencies:** none.
- **Done when:** tests pass with a fake Claude only, and Keani has seen the line.
- **Out of scope:** signing in from the hub. It never touches the login.

### 185. Tell Big Bro to clear out a sender

- **Status:** built, waiting on Keani's look
- **Goal:** "Trash all the Zillow stuff" works just by saying it in Big Bro's private chat. Senders Keani never opens also show up as cards under "Needs you".
- **How it works:**
  - Big Bro's own project brings three tools, `list_senders`, `clear_sender` and `run_cleaning`, to his private chat. Nobody else gets them, and the Hall doesn't either.
  - The hub passes Keani's last three messages along. The project refuses a sender Keani didn't name.
  - Google does the deleting, from the project's side. Trash holds 30 days.
  - Looking for more senders only runs when Keani starts it, from a card or by saying so. Stop works any time, and Start picks up from there.
- **Scope:** `config/crew-tools.ts`, `scripts/hub/private-chat.ts` and its test. The cards need no hub change: they come through the post office's own commands.
- **Dependencies:** big-bro-pager 2.26.
- **Done when:** tests pass, and Keani has cleared one sender from a card and one by chat.
- **Out of scope:** deleting single emails, tools for other crew members.

### 186. Check Mars's posts in the hub

- **Status:** current
- **Goal:** Keani sees each BoxCutter post on the phone before it goes out, plays it with sound, and says OK or pulls it. Nothing to click in Buffer.
- **How it works:**
  - One card per post, not one per page: the picture or clip, the day and time, and the words for LinkedIn, Facebook and Instagram a swipe apart.
  - A new post waits for Keani's OK. No answer means it doesn't go out.
  - An OK'd post can still be pulled until it goes out. After that the same spot shows it went out, on which pages, with a link to each.
  - The hub never talks to Buffer. It reads the posts from BoxCutter's own command and hands the answer back through the same door as the outreach drafts (H1 to H3). BoxCutter's side tells Buffer, and its answer is what the card shows, a refusal included.
  - Pulling needs the Mac awake. If it can't get through, the card says it's still going out and to pull it in Buffer's app.
- **Parts, in order:**
  - [x] **Shape first.** Agree what BoxCutter hands over: id, day and time, state (waiting, scheduled, out, pulled, failed), words per page, the picture or clip's file, links once out. The feed checker refuses a post with anything missing (H8).
  - [x] **Design.** Sora draws the card, the clip playing, the OK and the pull, and how Mars and the BoxCutter object react on the stage. Night Print, same as the rest of the hub.
  - [x] **Team 1, see it.** The list and the card, and the clip playing with sound on the iPhone. Safari only plays a clip the server can send in pieces, which the hub can't do yet. Only files inside BoxCutter's posts folder can be opened.
  - [x] **Team 2, answer it.** OK, "Change this" with a note back to Mars, and pull. One answer each, sent once (H6), written to the hub's record first (H5).
  - [x] **Team 3, what went out.** Out, pulled and failed posts in the same spot, and one phone notification when a new post is waiting.
  - [ ] **Finish.** One pass joins the three, matches Sora's design, and checks small phone, big phone, sideways and reduced motion. Keani gets finished screenshots, then the real thing on the phone.
    - Joined, tested and shown in screenshots on 2026-12-27, all with invented posts. BoxCutter's side is built and passed a run with the hub on a pretend Buffer the same day. It's in BoxCutter's main folder now. The Buffer key and the `posts` line went in that night, and the hub reads the real thing. Left: one real post on a real iPhone. Keani tried it for real that night and asked Mars for a change, which showed that nothing started her (step 187).
- **Scope:** `config/houses.ts`, `lib/feed/`, `lib/decisions/`, `scripts/hub/phone-api.ts` and a new file beside it for posts, new `posts.js` and `posts.css` in `phone/versions/stage/`, small hooks in `stage.js`, tests in `tests/hub/` and `e2e/versions/`. Invented posts live only in test fixtures (H10).
- **Dependencies:** BoxCutter's side: a posts folder, the command that lists them, and the Buffer key in the Keychain, never in a file. That is a change in another project, so it needs Keani's OK and its own session there. The hub side can be built and tested first with a fake command.
- **Done when:** tests pass, and Keani has played one real post with sound on the phone, OK'd one and pulled one, and Buffer shows the same.
- **Out of scope:** writing or editing posts in the hub, comments and DMs, likes and views, posting for any project but BoxCutter, Mars's Sunday writing run.

### 187. Send to Mars really starts her

- **Status:** not-started (built and live 2026-12-28; waits on Keani's first real tap)
- **Goal:** "Send to Mars" on a post starts her right then, and the post shows how it's going: looking, writing, checking, then done or stuck and why.
- **Done when:** tests pass, and Keani has sent one real note from the phone and seen the new words come back.
- **Scope:** `scripts/hub/post-changes.ts`, `command-gate.mjs`, the posts files on the hub and the phone, `config/houses.ts`.
- **Dependencies:** step 186.
- **Out of scope:** new pictures or clips. Those are Sora's, so Mars says so and the post shows it.

### 188. No screen says done before it is

- **Status:** not-started (built and live 2026-12-28; waits on Keani's look)
- **Goal:** no spot in the hub claims work is going or finished when the hub doesn't know that.
- **Done when:** tests pass, and Keani has used it for a day without a false "done".
- **Left:** the five bigger ones became steps 189 to 192.

### 189. How a job ended, and how the last class went

- **Status:** not-started (built 2026-12-28; waits on Keani's look)
- **Goal:** the Jobs tab says how each picked job ended and in a line what came of it, and the Classroom shows what each person's last class left behind.
- **Done when:** tests pass, and a real job and a real class show their endings on the phone.
- **Scope:** `scripts/hub/job-ends.ts`, `carry-script.mjs`, the crew clock, `scripts/crew/last-class.ts`, the crew and classroom files on the phone.
- **Dependencies:** step 188.
- **Out of scope:** endings for jobs from before this step. Nobody wrote those down, so they keep saying "Started".

### 190. Fix this shows its progress

- **Status:** not-started (built 2026-12-28; waits on Keani's first real tap)
- **Goal:** "Fix this" in Something's off opens a fix chat about that line, and the line keeps saying how far it is until it's fixed.
- **Done when:** tests pass, and Keani has fixed one real line from the phone.
- **Scope:** `scripts/hub/workshop.ts`, `fix-mode.ts`, `lib/hub/fix-chats.ts`, the settings and fix chat files on the phone.
- **Dependencies:** step 179.
- **Out of scope:** starting a fix without Keani's tap.

### 191. The phone buzzes when a post doesn't make it

- **Status:** done (live 2026-12-30)
- **Goal:** one buzz when a scheduled post fails, or can't reach one of its pages.
- **Done when:** tests pass, and it's running on the phone's hub.
- **Scope:** `scripts/hub/post-news.ts`.
- **Dependencies:** step 186.
- **Out of scope:** trying the post again by itself.

### 192. A picture note starts Sora

- **Status:** not-started (built 2026-12-28; waits on Keani's first real picture note)
- **Goal:** when a note on a post is about the picture, clip or sound, Mars does the words and Sora does the rest, and the post shows who's on it.
- **Done when:** tests pass, and one real picture note has come back as a new version.
- **Scope:** `scripts/hub/post-changes.ts`, `post-studio.mjs`, the gates, `config/houses.ts`, the posts files on the phone.
- **Dependencies:** step 187.
- **Out of scope:** paid picture tools, downloads, and posting.

### 193. Show the crew a video or picture

- **Status:** done
- **Goal:** a + next to the reply box in every crew chat on the phone, so the owner can show a video or picture and talk about it.
- **Done when:** a video picked on the phone reaches the crew member as stills, the chat shows what was sent, and anything that can't go in says why.
- **Scope:** the crew's Talk, the Hall and the desk. Seen, not heard.
- **Dependencies:** none.
- **Out of scope:** making or posting anything from it; the project rooms' own chat.

## Calls to review

### Whole-app review, 2026-12-20 (on the iPhone sim, most important first; nothing built)
1. **A tap right after closing a panel does nothing.** Closed the Hall, tapped the Classroom: nothing happened, and it took a second tap. The classroom e2e test fails 2–3 times out of 4 for the same reason (before and after the swipe fix). It feels broken. Fix: let taps through as soon as the close starts. **Done 2026-12-22.**
2. **School vs Classroom.** Each person has a "School" tab ("Hexx · not at school yet"), and there's also a Classroom building. Two names for training. Pick one: the building is the Classroom, and the tab becomes "Lessons", or it goes away and links to the Classroom. **Done 2026-12-22:** the tab is gone; all training is in the Classroom.
3. **Hall crowds the top buttons.** With the Hall open, the crew row slides under Projects and Settings: Hexx, Jig, Mars, Maya and Mello's heads are hidden behind the pills. **Done 2026-12-22.**
4. **Classroom words are inside-baseball.** "Blind tests", "trained 0 · blank 0 · both bad 0". Plainer: "Which answer is better?", with a score like "trained won 0 · plain won 0 · both bad 0". And there's no way to add a test from the app; only Hexx and Sora have one. **Words done 2026-12-22.** Adding and removing a test from the app: **built 2026-12-24.**
5. **Opening the Classroom hides the Classroom.** The camera moves to an empty spot, so the building isn't on screen above the panel. The Hall and the people stay in view when opened; this should too. **Done 2026-12-22.**
6. **Panels jump between tabs.** Talk and Jobs are all different heights, so the person on stage bounces up and down on every tab switch. Use one fixed height. **Done 2026-12-22.**
7. **Hall "Topic: New topic" next to a "New topic" button.** Reads like a typo. With no topic yet, show "No topic yet". **Done 2026-12-23.**
8. **Project rooms are just a chat.** Boxcutter shows "Nothing needs you" and an empty chat. There's no sign of what the crew is doing there (steps, what's next). The box also sits half under the top buttons. **Overlap done 2026-12-23.** The three lines are built too.
9. **Person Talk says "Ask Hexx in the hall".** You're talking to Hexx, not in the Hall. Make it "Message Hexx". **Done 2026-12-22:** each person's Talk is now a private chat that never shows in the Hall.
10. **Settings has a dead row.** "Big Bro pager" is a paragraph about Google Apps Script triggers, with nothing to tap. Either a real on/off or cut it. **Cut 2026-12-23.**
11. **"Something's off" is buried.** Reporting a bug is the fourth row inside Settings. It could be a small button on the stage, or a long-press anywhere.
12. **Small words.** "On the ring" in Projects means nothing to a new person ("On the stage"). The hint "Swipe to turn · tap anyone" is almost invisible. "Remove" on a project has no undo or confirm. **Done 2026-12-23.**

- **172:** Desk crew hand-offs are read-only (they can plan and research, not build). Tools: Agent plus the hub's read-only MCP tools. A Desk reply can run up to 15 min. Plain go-aheads and skip-word messages aren't saved as training notes. The Desk has one long session with no "New topic" yet.
- **171:** Skip words drop the whole chat. Lessons land in each agent's candidates.md under "From Keani's chats". Orchestrator rules land in data/training/orchestration.md. The first real sort waits on Keani's skip-words list.

- **Stage 5 shell, 154:** the crew ring uses the animated sprites as flat standees until the Meshy bodies land. The plan said "no stopgap ring of renders"; this is that stopgap, so the crew shows up now.
- **154:** Talk is a light chat (the last lines, a send box and "Open full chat"). The old hub's chat is too tied to its page to mount here.
- **154:** Jobs shows lesson uses and recent projects, because agents have no run log yet.
- **154:** with no job, Talk posts to the hall as "@Name …", the same as the old hub.
- **155:** "Needs you" asks open the old hub home, one tap away from that chat.
- **156:** Settings: the clock switch is live and has no confirm step. Turning it on also turns off the money crew's own 2-hour schedule, the same as crew:clock:install.
- **156:** "What the crew may do" is read-only for now. Editing it is parked.
- **156:** the Big Bro pager row is fixed text, because the hub can't see the pager.
- **152:** agent bodies use Meshy's A-pose so the arms come out as separate stiff parts. Dropping it for a natural stance is one line.
- **152:** bodies never build on their own: Sora first, the rest only after `approve sora`. `--again` remakes one.
- **157 polish:** oval rings instead of circles, no label pills, a hall made of light, letters etched on the project glass, fog and a vignette, one glass look for every panel.
- **151:** the Meshy and Blender code moved to scripts/hub/object-builder.ts, so lib/hub stays offline (the H11 rule).

- 140: house card top line reads "Building step N, Name." / "Waiting on you: …"; tiles are steps done, days building (active days), sessions. Plain at a glance.
- 140: card folds when the keyboard opens and once the house has talk. Chat gets the room.
- 140: music, Make space and plan details moved behind the house ⋯. Rare actions, one place.
- 141: crew intros stripped in code, not just asked for in the prompt. Prompts kept slipping.
- 141: Stop moved off the Send row onto the "crew is talking" line. That was the triple post.
- 141: composer is field, mic, Send, one More. Mic keeps the "Call the crew" label.
- 141: the heart building is the WORKSHOP: what's failing, with "Fix this", plus a "Something's off?" box.
- 141: crew walk-in animation into the hall dropped. The hall opens instantly.
- 142b: Learning cards stay A-Z, not sorted by gain. No flattering order.
- 142b: the verdict says when lessons made an agent worse.
- 143: Music moved into the street ⋯; Pulse is just the strip; theme swatches fold behind "Look".
- 143: house thumb row is one Next pill; Link, Commit + push, Parallel, Run, Add a picture live in the house ⋯, risky ones in ember.
- 143: pixel room is a 64px strip above the card.
- 143: money lanes and school goals show inline; the Lanes sheet and "Show goals" are cut.
- 143: "Something the crew asked to do wasn't allowed" line dropped (nothing to act on).
- 143: usage-limit failures show as "Paused · Back at …" with no Fix button.
- 143: dark shell with a breathing bar on first load.

Choices made for the owner during the parallel run. Each is a best guess that can be changed.

- **Step 9: how the manager looks.** A small man in a dark hat with a red band, grey suit, red tie and a moustache.
- **Step 9: his pace.** He knocks three times, waits about two and a half seconds at each door, and rests four seconds at the desk between rounds. A full round of today's two houses takes about thirty seconds.
- **Step 9: his words.** "walking to X", "knocking at X", "waiting at X", "walking back to the desk", "standing at the desk".
- **Step 10: what is already waiting when the page opens is already on the desk**, with the alert mark showing. Nobody carries it. Only news that arrives while the page is open gets the handover.
- **Step 10: a house hands over everything it has waiting in one trip**, during the manager's wait at its door.
- **Step 10: the stack.** Each item is a small wad of paper; an urgent one wears a red tab. Past four items the older ones press thin; past twelve the stack stops growing, leans, and sheets lie on the ground. Decisions and results look the same.
- **Step 10: the alert mark is yellow** (red is kept for a blocked house). It clears when the computer is pressed, and comes back when something new lands or the page is reloaded.
- **Step 10: the owner looks up** while his shoulder is tapped.
- **Step 10: the stack on the desk has no DEMO tag.** The houses do. Say if the desk should too.
- **Step 11: the D key opens the desk** from the plaza and Esc leaves it. The plaza's top bar says "Open the desk or press D".
- **Step 11: the desk's order.** Urgent first, then what needs an answer, then what is ready to read, longest wait on top. One list, each card tagged "Needs your answer" or "Ready to read", plus URGENT and DEMO.
- **Step 11: wording.** The page is titled "Your desk"; the log is "Everything that happened", newest first. A line at the top explains the DEMO tag whenever scripted items show.
- **Step 11: the log shows each project's newest 200 events.** Older ones stay in the record but there is no "show older" yet.
- **Step 11: three projects are proven with a scripted hub in the browser test** (an invented third project), because the demo keeps two.
- **Step 11: the desk remembers what it showed, per browser tab,** so the plaza's alert mark does not come back for the same papers.
- **Step 12: one decision per request, ever.** The stricter reading of the rule: even if a request asks again later, or the project refused the first answer, the hub takes no second decision on it. The owner agreed on 2026-11-13, for now.
- **Step 12: approval-desk's stand-in door** accepts any reject with a note and any approve up to 400 euros. Above that it says "A refund over €400 has to be approved in approval-desk itself."
- **Step 12: boxcutter's stand-in door** accepts anything except a yes to spending over 30 euros: "Spending over €30 has to be signed off in boxcutter itself."
- **Step 12: buttons.** One per choice the request lists. Reject opens a note box ("Your note saying why (needed)"). Results get "Mark as seen".
- **Step 12: when a project says no,** the request stays on the desk with "You answered: ... said no: ..." where the buttons were.
- **Step 12: when a project says yes,** its feed gets a line like "The owner approved the €275 refund at the desk", the stack shrinks and the agent's window goes bright again.
- **Step 12: a house with no door** (a real house) shows no buttons and "This house can't take answers from the hub yet."
- **Step 12: a choice carries only its name, and a reject its note.** A project that wants "approve a different amount" lists it as its own choice.
- **Step 13: agents are small robots**, in the same metal as the broken robot arms on the plaza.
- **Step 13: the inside opens in place** on the same picture, with a "< Plaza" button at the top left and Esc to go back.
- **Step 13: room layout.** One to five agents sit in one row, six to ten in two rows. A lone agent gets a single bed and a tidy room; two or more get bunk beds, one per two agents.
- **Step 13: the worn-out look** for two or more agents: bent antenna, a plaster, a half-shut eye, rust, a mug, litter and a piled-up pinboard.
- **Step 13: stations are small.** In a one-agent room the robot and desk are small against a lot of floor. Likely the first thing to want bigger.
- **Step 13: long text is cut.** A card shows about three to six lines; the rest ends in "...". In a full room an agent name over twelve letters is cut too.
- **Step 13: empty-room words.** "Nobody lives here yet." / "Nobody is home right now." / "Nothing has been heard from this house for a while." / "This house's news could not be read."
- **Step 13: door names** read "Open the approval-desk house" and "Open the house for sale, left of the lower street".
- **Step 14: the walker's words.** At the shoulder it says "master, this one can't wait". At its own door it reuses "oh snap, master has to see this".
- **Step 14: how a house shows its agent is away.** The door stands open and that agent's window goes dark; inside, its station is empty with an "away" sign.
- **Step 14: the walker** is the same robot as inside, in its own colour, with a red bulb flashing on its antenna, and it walks faster than the manager.
- **Step 14: if the manager is already at that door,** he takes the urgent paperwork himself and the agent stays in.
- **Step 14: two urgent agents go one at a time,** first heard first. One agent with two urgent items carries both in one walk.
- **Step 14: only the agent that sent the item walks,** and only while the feed shows it at home. Otherwise the manager brings it on his next call.
- **Step 15: the P key pauses** and there is a Pause / Play button; "or press P" sits beside it.
- **Step 15: speeds are normal, 2 times and 4 times,** on one button that reads "Speed: normal" and so on.
- **Step 15: pausing stops the picture, not the hub.** News still arrives and shows on the houses; new paperwork waits at its house until play. The screen says "Paused. News still comes in."
- **Step 15: pause and speed sit in the middle of the top bar.** Tab order on the plaza is computer, houses, clipboard, pause, speed, then "Open the desk".
- **Step 15: what counts as an id on screen.** The hub's own line numbers and keys never show. A project's own name for a request may show small.
- **Step 16: the README's voice and order.** First person ("my agents"), short, no hype. It does not use the name "boxcutter". It says "You need Node 24".
- **Step 16: the README's pictures** are the plaza, inside the three-agent house, the desk and the build board, in `docs/screenshots/`. `npm run screenshots` retakes the last two.
- **Step 16: the safety check is `npm run check:public`.** Company, client and employer names are read from `private/banned-names.txt` (one per line, never committed). That file does not exist yet, so those names are not being checked.
- **Step 16: when the check finds a banned name it never prints the name,** only which line of the list matched.
- **Step 17: the C key opens the clipboard** from the plaza; the top bar says "Press C for the clipboard".
- **Step 17: the page is called "Your build board"** at `/clipboard`.
- **Step 17: each bar is a row of squares,** one per step: green for done, yellow for the current step, dark for still to come, with "N of M steps done" and "Now on step X: name" beside it.
- **Step 17: which plans show.** Set `HUB_PLANS_FOLDER` to a folder whose subfolders each hold a `PLAN.md`. Unset, the board shows only this hub's own plan.
- **Step 17: the clipboard on the pixel desk is small** and its right half covers the end of the keyboard.
- **Step 18: not ticked.** The translator is built and tested, but no approval-desk database holds ten logbook entries (the seeded one has none, its prepared queue has three), so "plays its last ten" is proven only on invented rows. Making real entries means running approval-desk, which is the owner's call.
- **Step 18: old real entries are shown honestly.** Each line keeps its own time, so a house fed by old entries is dark with "no news" and no DEMO tag. Times are never moved to look live.
- **Step 18: a real house waits one hour before going dark** (demo houses wait five minutes).
- **Step 18: every real approval-desk line is credited to `refund-agent`**, the same resident as the scripted house.
- **Step 18: the real house is switched on with `APPROVAL_DESK_DATABASE`** set to the database's path when starting the hub. Unset, the house stays on demo data.
- **Step 18: wording of real lines**, for example "The gate sent a $340.00 refund to a person" and "The owner approved a $340.00 refund".
- **Step 27: the setting is `APPROVAL_DESK_FOLDER`.** Unset, approval-desk's stand-in door stays. Set, its real lines go to `npm run hub:decide` in that folder; its scripted lines still go to the stand-in, never to the real command. When `APPROVAL_DESK_DATABASE` is set too, the command is told to decide in that same database.
- **Step 27: the timeout is 15 seconds.** A decision takes milliseconds; the rest is npm and Node starting on a busy Mac.
- **Step 27: door down keeps the one decision.** The decision stays on the hub's record with no reply, the desk says "approval-desk's door didn't answer, so your answer was not sent. It stays on record here; decide this one in approval-desk itself.", and the hub never sends it again (H6, the step 12 reading). A timeout could still have reached approval-desk; if it did, approval-desk's own logbook line closes the request on the desk.
- **Step 27: a yes from the hub means the agent's suggested order and amount.** The button carries nothing else (Q7), so a request with no suggestion (the AI was down) gets approval-desk's plain no and is decided on its own screen.
- **Step 27: the hub adds no line of its own for a real yes.** approval-desk writes its logbook, and the translator brings that line in.
- **Step 27: wiring outside `lib/decisions/`.** The web route and the hub's own `hub:decide` take the desk's doors from one place, and the desk screen asks separately whether a project's scripted lines and its real lines can be answered, so a real house shows buttons only when its real door is set up. The widget needs the same settings in its environment as the web hub to use the real door.
- **Step 21: the floating look.** A small grass island with a soil lip and faint shadow, bottom-right, 24px in, about 410px wide at 2x. Picked by Claude, kept by the owner after seeing the preview.
- **Step 21: idle bob and refresh.** 4px over 6 seconds (off when reduce motion is on); refreshes every 5 seconds; a failed catch-up counts as no news.
- **Step 23: MCP tool names.** village_houses, waiting_for_owner, report. A report can never use needs_human or close a request that waits for the owner.
- **Step 22: the widget desk.** Opens over the island at the same size; results to read have no button (mark as seen stays on the web desk); heading trimmed to "Your desk".
- **Step 24: the run button.** "Run" / "Running" under the door with "ran 5 min ago"; the Claude-session kind runs headless (`claude -p`). No real house has a wake yet, so no button shows and nothing can spend API money until the owner adds one.
- **Step 29: crew in scripted houses.** A crew resident may stand in a DEMO house (the house keeps its tag); only crew lines may mix with scripted ones. Task text is never copied, only "Hexx is at work here".
- **Step 30: the cottage row.** Along the bottom edge (top is sky); crew colours Hexx orange, C pink, Mello teal, Jig lime, Maya violet, Sora cyan, Mars red, Neo green, Big Bro peach, Benjamin yellow; tiny capitals on roof boards; a stuck one waits on the street left of the door; walk at the manager's pace.
- **Step 31: the pause.** The manager's endless round doesn't count as moving, so in the widget he freezes mid-step until news comes; paperwork already on the desk doesn't count either.
- **Step 35: moving.** Press anywhere on the island and drag past 4 pixels; a shorter press is a click. It can't leave the screen, and stays put while the village is big.
- **Step 35: sizes.** Small, medium and large are 0.75, 1 and 1.4 times today's island. The corner button steps through them, growing from the island's top-left corner.
- **Step 26: the look sheets were picked for the owner** (see the entry in `DECISIONS.md`). approval-desk: a green office wall and a light wooden floor; along the wall, left to right, the inbox (striped awning, emails piled on the counter), the gate (two stone posts, a lifted striped arm, green light), the three trays Paid, Your desk and Refused, and a scoreboard. No beds: the flow needs the wall.
- **Step 26: the refund agent is the feed's own `refund-agent` at its station**, with its card, not a second robot drawn on the wall, so it never shows twice. It is not in the crew list and has no cottage.
- **Step 26: the scoreboard shows no counts**, only a row each for paid, your desk and refused with blank slots. Real counts would need decision numbers inside the house, which the inside doesn't get yet.
- **Step 26: boxcutter's workshop.** Warm clay planks, the window, a cork board of lead cards, two wall lamps, a pink "Open" neon sign on wires, kraft boxes stacked by the wall, and one long workbench (no beds) with Jack's red desk phone, two tape rolls and a box cutter on it.
- **Step 26: in the widget,** a house can be opened only in the close look (the first click still zooms). The camera steps back so the whole room shows; Esc or "< Plaza" leaves the house, a second Esc leaves the close look.
- **Step 35: the close look.** The island grows to fill up to 86% of the screen, centred, and the camera moves 1.5 times closer, aimed at the desk and stopping at the picture's edge. It takes 0.6 seconds each way. The village keeps moving while big. The shrink button is in the top-left corner, because the build-board widget can cover the top-right.
- **Step 36: resizing.** An invisible 8 pixel band along each side, 16 pixels at the corners. The opposite side stays put; a plain side keeps the island centred along it, and on a corner the direction the pointer moved most leads. It stops at 160 pixels wide and at the screen's edge past the side being dragged. A size saved by step 35 comes back as its scale.



- **Step 25: BoxCutter is listed real.** It is real while crew runs or session reports from `~/Projects/boxcutter` or `~/Ventures/boxcutter-business` came in over the last day, and then shows only those, with no DEMO tag; otherwise it plays its scripted day with DEMO. Before the hub answers, or when it can't be reached, it shows no tag and nothing lit. This replaces step 29's "the house keeps its tag" for BoxCutter only; approval-desk is unchanged.
- **Step 25: houses claim folders.** A house's `folders` (with "~" for the home folder) claim everything under them, and the deeper folder wins when two nest. Session reports got an optional `folder`. The hub only compares folder names; it never opens them.
- **Step 25: new houses from `npm run house:add`** go in the first empty lot as a plaster cottage with no props, listed real, with the project folder plus any extras; folders under home are written with "~". Change the build or props in the list.
- **Step 25: outside the planned scope.** `mcp/tools.ts` (the report's `folder`), `lib/demo/real-feeds.ts` (the real-or-demo choice, now `projectsAsRead`) and `app/api/desk/log/route.ts` (the desk's log goes by the same choice) changed too; the goal needed them. H10 tests and three interiors tests were updated to match.
- **Step 37: where the whiteboard stands.** The back walls are full of each house's look (approval-desk's flow, boxcutter's window, cork board and bench), so the whiteboard stands on two legs in the empty strip along the bottom of the room, under every card. It moves when the owner's reference images come in.
- **Step 37: which plan a house reads.** First its project in `HUB_PLANS_FOLDER` (where the build board finds it), then the folder its run button wakes, then each of its `folders`. boxcutter finds its plan through its folders. approval-desk has neither, so it shows "No plan yet" unless `HUB_PLANS_FOLDER` holds an `approval-desk` folder.
- **Step 37: what the board lists.** Up to five steps not yet done: the ones marked current first (in red, with a ">"), then the rest in plan order. A finished plan says "Every step is done". A house for sale has no whiteboard, and none shows before the hub has answered.
- **Step 38: an ask's wording.** The desk card reads "title: what". The resident is the hub's own (`system`), so no made-up agent moves into the house; the card says "From system at <project>".
- **Step 38: a changed ask is a new question.** The same ask printed again is the line the hub already has. If the project changes its title, text, choices or link (a redraft), it waits again as a new line. An ask the hub already answered, or closed because the project stopped printing it, stays closed if it comes back unchanged (H6).
- **Step 38: an ask that disappears.** When the project stops printing an ask, the hub closes it with "No longer waiting in <project>". If any printed line was junk that round, nothing is closed, since the hub can't tell what is still waiting.
- **Step 38: how often.** The running hub runs a project's asks command at most every 20 seconds (the widget's refresh); in between it reads the last answer again.
- **Step 38: needsNote isn't on screen yet.** The desk only asks for a note on a choice with the id `reject`. A choice marked `needsNote` is kept in the line's details, and its project can say no to a pick without a note, which the desk shows. Showing a note box for it needs the desk and widget changed: a step of its own, before step 39's "Make changes" is used.
- **Step 38: only houses.** `commands` sits on a house entry. big-bro-pager is the post office's back room, not a house, so step 39 needs Main Street places to take `commands` too.
- **Step 41: approval-desk's bed.** The lone agent in the blue room gets an unmade bed of its own under the window; shared rooms with beds still get bunks.
- **Step 41: boxcutter has no beds.** The night room is left to the TV, posters and clutter (its crew sleep in their cottages). The long workbench, kraft boxes, neon sign and the old approval-desk props (inbox, gate, trays, scoreboard) are gone.
- **Step 41: which lot is coming soon.** The left one on the lower street; the right one stays for sale. `npm run house:add` now fills the for-sale lot and leaves the coming-soon one alone.
- **Step 41: the COMING SOON board.** Wider than the yard beside the door, so it stands out on the grass towards the square, still clear of every path.
- **Step 41: who is in the post office.** Only crew whose life work brings them there (work in a project without a house that walks them to the post office), one station each. With nobody there it is lit and says "Nobody is at work here right now." The pager on the counter lights when the pager has news.
- **Step 41: whiteboard on the wall.** It hangs from a nail on the back wall; lines longer than the board are cut with "...".
- **Step 41: no new colours.** The references' softer tones are made by dithering the 28 palette colours, not by adding any.
- **Step 39a: note box words.** Any choice that needs a note says "Your note (needed)"; reject keeps "Your note saying why (needed)". A note choice gets the plain button style, like Reject.
- **Step 39a: Cancel on a note box** puts focus back on the button that opened it.
- **Step 39a: back rooms.** A place's `commands` only work when it has a `backRoom`; its asks light the pager but don't walk across the plaza, since no house carries them.
- **Step 43: no close camera on the plaza.** Zoomed in now means the whole village as big as fits in 86% of the screen; any zoom past that cut off edges.
- **Step 45: no commit counts or streak in `board`.** That would mean the hub reading other repos' git, which is new access. No "tools" track either: ticking it would write inside build-board's folder.
- **Step 45: `tick` writes "not-started"** with build-board's hyphen, fixes build-board's "current started" bug, skips "## Later"/"## Parked", lists projects by name, and flags failed requests as errors.
- **Step 47: 2x, not 3x.** At 3x, three cards plus a readable whiteboard don't fit beside boxcutter's 3 agents. Words stay at screen size over the 2x art.
- **Step 47: stations moved forward**, clutter behind the desks and in the front corners; approval-desk's bed got a headboard; the whiteboard is about 22 letters wide.
- **Step 46: asker spot.** The agent with an ask stands on the street just past its house's right wall (by the door it covered a window); up to 3 askers per house.
- **Step 46: type icon** comes from the line's `kind`, else a coin for any line with an amount, else an envelope. CANCEL IT / KEEP BOTH only when the go choice is a cancel; a refund keeps APPROVE / REJECT.
- **Step 46: stamps are never invented.** A plain approve/reject email shows SEND / HOLD, no EDIT. Choices that don't fall one each onto go/edit/no show their own labels.
- **Step 46: fonts.** Names, stamps and tags in the pixel sign font; preview and letter text in a regular bold font (the pixel font has no € or accents). The letter is headed "THE LETTER".
- **Step 46: old desk kept** as the keyboard and screen-reader path (D key, "Open the desk"). Demo asks hide in the village once a real one exists; the desk still lists everything.
- **Step 44: widget only.** The web hub isn't allowed to start processes, so it can't count commits; its clipboard already shows the build board.
- **Step 44: project list** comes from this hub, the house folders and the build-board crew file. demo-day, year-2029 and phone-setup only show if the crew file names them or HUB_PLANS_FOLDER is set (no projects path hardcoded in the repo).
- **Step 44: look.** Rows in name order; header "project / steps / commits today"; finished plan = gold bar, no plan = grey "no plan", zero commits grey, non-repo shows nothing. Hover names on the manager, walkers and crew who are out.
- **Step 48: silence no longer darkens a house.** Only a feed the hub can't read goes dark with "no news".
- **Step 48: approval-desk's lot is for sale again,** first in the list (step 49 replaces the fixed list anyway). /lab/inside is deleted (it showed made-up agents).
- **Step 48: the manager's round and the owner at his desk stay** as the village's life. The all-quiet sign is a wooden plate on a post by the desk.
- **Step 48: README** "A short demo" became "A short tour"; plaza and inside screenshots replaced. Browser tests seed an invented boxcutter record before each hub starts (test-only).
- **Step 51: a project's own asks are brought by an agent named "Claude"**; step 49/50 may give each house its own resident later.
- **Step 51: pressing the desk's computer or paperwork opens the first asker's dialog;** the log and seen routes went with the desk, only the decide route stays.
- **Step 51: the widget dialog draws the asker already standing in front** (no walk-up), laid out at web size and shrunk to fit. README's desk shot is now ask-dialog.png.
- **Step 49: new houses get a plain brick office with a green tick sign;** boxcutter keeps its workshop, the post office stays. The street holds the plaza's 6 lots; when full the "+" hides and moving in is refused. No second row (would change every saved frame).
- **Step 49: the "coming soon" lot is gone;** the first empty lot is for sale. `npm run house:add` is removed. Moving out is right-click only (no keyboard way yet); the web hub shows the street read-only.
- **Step 49: the folder list** comes from HUB_PROJECTS_FOLDERS, else HUB_PLANS_FOLDER, else ~/Projects; skips dot, scratch and group folders. The ledger shows exactly the street.
- **Step 49: a project's own asks come from "<project> agent".** With every upper lot taken, a busy house may show 1-2 askers instead of 3, extra asks counted on its last figure.
- **Step 50: house chat opens only in the widget's close look** (where rooms used to). The box is 42% of the picture wide, on the side away from the house. Closing it stops a running reply; replies cut off at 10 minutes; one send at a time; 4000-character limit.
- **Step 50: default house rule** is Read/Edit/Write in the folder, Grep, Glob, git status/diff/log, `npm test`; blocks git push, rm, curl, wget, web fetch/search. The owner's own Claude allow rules still add on top.
- **Step 50: "Open the full view" opens Terminal** with `claude --resume`; the Claude app import is untested. The web plan card shows the house's Now/Next lines, no done/total.
- **Step 50: tested only with a fake claude;** the first real send is the true check. `e2e/decisions.spec.ts:106` flakes on the base branch too.
- **Step 52: README** opens "A pixel-art village for the projects I'm building with AI agents"; demo and desk lines cut; key list folded into Run it; build-board.png no longer shown; new "house chat: what it can and can't do", MCP tools table and "How it's built". APPROVAL_DESK_DATABASE dropped from settings; HUB_CREW_FILE left out.

- **92:** timed outreach (9am leads, 9am and 3pm email) and the 2-hour pulse go ahead of build, so endless build work can't starve them. Build still runs every other slot.
- **92:** the clock ticks every 15 minutes (launchd `local.agent-hub.crew-clock`); state and log sit in the hub's `data/` folder, never the repo.
- **95:** Keani steers learning by editing `shelf/direction.md` in the money crew folder (seeded with art, writing, cold calling). Blender scenes are saved as Blender Python scripts, since the crew sends back text.
- **95:** the Shelf sheet sits in the phone's More menu with the picture icon; when summaries and made work alone pass the cap, it says so instead of deleting them.
- **67:** once nothing is left to build, rounds and the money crew take turns (money first); the least recently improved project goes next. The frozen project never gets a round.
- **67:** rounds can't push, merge, reset or switch branches, and never wait for approval; anything that needs a yes gets noted in IMPROVEMENTS.md instead.
- **96:** flagged as a problem: RAM 90%+, disk under 10% free, the Mac hot or slowed by heat, any failed login in 2 hours, or an unknown program listening for other devices. Known ones (Tailscale, AirPlay, Spotify, the hub and dev ports) are fine.
- **96:** the Pulse button sits in the More menu with the circle-! icon; the last week of pulses is kept, older ones fold under "Earlier".
- **107:** the heart is red with an orange edge where the light hits and a pink one in shade; it fits the village's sunset colours.
- **107:** the heart stops flat at the ground instead of coming to a point, so the shared door still has wall around it.
- **107:** the heart starts just under the sign and its dip is cut deeper than a true heart's; otherwise the sign hid the lobes and it read as an apple.
- **107:** a purple door like the cottage's, cream window frames, two small windows in the lobes.
- **107:** approval-desk gets the green tick sign with a rubber stamp and stamped papers outside. It only shows once you move approval-desk in with the "+"; the starting street was left as it is.
- **Step 40:** BoxCutter has no "approved" status, so a pick adds one: "I'll send it" sets `ready to send`, "Make changes" sets `needs changes` with the note in My notes, "Skip" sets `skipped`. Nothing is ever sent.
- **Step 94:** a desk yes on a reply never sends: the draft waits in Gmail and the owner sends it. "Make changes" sets "Reply needs changes" so the job scout never rewrites it.
- **Step 93:** top up, don't pile on: each morning finds only enough to bring waiting drafts back to 20 per side. Runs use sonnet, $3 cap, 40 minutes.
- 168: on a crowded upright phone (many projects) the classroom shows as a "Classroom / blind tests" tag under the Hall's tag, not a building, because the building squeezed crew names. Elsewhere it stands left of the Hall (few projects) or past the crew's left end (Mac, tablet, landscape).
- 168: label "Classroom / blind tests"; panel subtitle "Blind tests you judge".
- 168: picks and runs live in data/classroom/, because the hub reads every crew-school folder as a crew member.
- 168: Sora's test ask is the Hall brief from step 167; both of Sora's runs render with the same camera and lights.
- 168 risk: a Sora run's model script runs whatever Python it contains inside Blender; an unjudged test blocks new runs until you pick.
