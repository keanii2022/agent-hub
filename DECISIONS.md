# Decisions

One entry per step, added at the end of that step's session. Newest at the bottom.

Template:

```
## Step N: <name> (YYYY-MM-DD)

**Built:** what now exists, in plain words.
**Decided:** choices made and why, including any open questions from RULES.md answered.
**Left for later:** anything noticed but kept out of scope.
```

## Entries

## Planning (2026-10-15)

**Built:** The planning files only: `PLAN.md`, `ARCHITECTURE.md`, `RULES.md`, `DECISIONS.md` and `CLAUDE.md`. No code.
**Decided:**
- The repo is public, like approval-desk. The first idea was a private repo; the owner said no private repos, even for the demo data.
- Real project names are fine in public files. Assumed, to confirm: company, client and employer names, keys and personal data still stay out (H13). The owner can loosen this.
- The hub is no longer purely view only. The owner chose to approve from the hub. The safety line moved: the hub never decides by itself, and it only carries the owner's decision to a project's own door, which re-checks it with the project's own rules and may refuse (H1 to H3). This is recorded here because it changes the original brief.
- Changing a real project (for example adding a decision door to approval-desk) needs the owner's OK and its own session in that project. It is not part of Stage 1.
- One server (`npm run hub`) runs everything. The hub reads feeds from disk, so no project needs its own server running for the hub to open.
- The feed is the only thing the hub reads. A translator per project turns its logbook into feed lines. approval-desk's logbook has no project or agent field, so its translator fills those in.
- Stage 1 runs on scripted, invented data, marked demo, with no paid AI calls and no network.
- The manager character does rounds: it knocks on each house, an agent hands over paperwork, and the manager carries it to the desk. Urgent items also get walkers: the agent walks out smoking and takes it to the desk itself (steps 9, 10 and 14).
- The desk is a normal web page, not part of the pixel canvas. The village is drawn on a plain canvas.
- The pixel engine is built fresh here. Ideas come from approval-desk's village prototype; no files are copied until the owner decides how to reuse code.
- The folder is `~/Projects/agent-hub` and the repo is named `agent-hub`. It stays local until the owner says push.
**Left for later:** Open questions Q1 to Q8 in `RULES.md`. The "Later" list at the bottom of `PLAN.md` (real approval-desk house, decision door, more real houses, live updates, sound).

## Step 1: Skeleton (2026-11-09)

**Built:** The empty project: Next.js with TypeScript, Vitest and Playwright, one sample test for each, and `npm run hub`, which opens a page that says "Agent Hub" on port 4040.
**Decided:**
- The hub runs on port 4040 so it never clashes with another project's server.
- The sample unit test checks that no AI or game packages are installed, so that promise is tested from day one.
- `AGENTS.md` is git-ignored. Next.js writes it by itself every time the hub starts; the owner chose to keep it out of the public repo.
- The browser tests can run on another port (`HUB_PORT`), so two copies of the repo can be tested at the same time.
- The planning files were already committed before this step, so this commit holds only the skeleton.
**Left for later:** `.env.example` is not created yet. Stage 1 needs no settings, so nothing depends on it.

## Step 2: Feed format (2026-11-09)

**Built:** The shared feed format as code (`lib/feed/`): the shape of a feed line, and a checker that accepts good lines and refuses bad ones, listing every problem in plain words. A sample translator turns invented approval-desk-shaped rows (all four kinds) into feed lines. The feed table in `ARCHITECTURE.md` matches the code, and a test fails if they drift apart.
**Decided:**
- Q1: both. A feed is a plain file with one line per event, or a read-only translator over the project's own records. Both go through the same checker. Stage 1 uses scripted files.
- Q2: a card per project names its agents. An agent seen in the feed but not on the card is added automatically. Plain code that is not an agent is called `system`.
- Q3: a `needs_human` line opens a request. A later line for the same request closes it if it points back at that line (a decision) or says done, blocked or failed (a finish). If a request asks again, the newest ask is the open one.
- Q4: one list file in `config/` names every project and where its feed lives.
- Q7 (shape): a line that needs the owner must list its choices, each with an id and a button label. The desk shows whatever is listed. Stage 1 offers approve and reject. Anything more is left to step 12.
- Every line must say whether it is demo or real. A line with no mark is refused, so scripted data can never pass as real (H10).
- Unknown parts are refused, not ignored, so a typo cannot silently drop an urgent mark. Nothing is trimmed or corrected by the checker.
- Times are UTC in one fixed shape. Line ids are text, so a project with non-number ids still fits.
- This step was built by an agent in its own copy of the repo while step 5 was built in another, with the owner's go-ahead to run the steps in parallel.
**Left for later:**
- The project list file and card (Q2, Q4) are answered in words only; the first step that needs them creates them.
- "Is this request still open?" has no shared helper yet. Steps 8 and 11 both need it.
- H6 says one decision per request, but a request may ask again. Step 12 has to say whether that means per request or per ask.
- Nothing says when a ready result leaves the desk. Step 12 ("seen") covers it.
- The invented rows guess at approval-desk's time format and details. The real translator (step 18) may need to convert.

## Step 3: Hub store (2026-11-09)

**Built:** The hub's own add-only record of feed lines (`lib/store/`), in SQLite using Node's built-in one. Every line goes through the feed checker first; a refused line is not stored and the caller gets the plain-words reasons back. Adding the same line twice stores it once.
**Decided:**
- The database itself refuses changing, deleting and overwriting a line, not only the code in front of it (H4). Tests try raw SQL from a second connection and see it fail.
- A different line that reuses a project's line number is refused in plain words and the first line stays.
- "The same line" means the same data; the order of parts inside its details does not matter.
- Lines are read back in the order they happened, with a second order (the order they arrived) for a reader that checks back for new lines.
- The record keeps no "stored at" time, so playing the same lines into two fresh records gives identical data. Step 4 needs that.
- Opening the store always needs a path, so a test can never open the real file by accident. The real file lives in `data/`, which is git-ignored.
- A real database failure raises a clear error, which step 12 uses for H5.
**Left for later:**
- SQLite cannot stop someone with the file from deleting it or removing the guards. The guards cover changes to lines only; reopening the store puts missing guards back.
- The checker accepts names with broken characters. The store copes; the checker could refuse them.
- `ARCHITECTURE.md` part 5 does not describe the table layout; it lives in `lib/store/schema.ts`.

## Step 4: Scripted demo data and player (2026-11-09)

**Built:** Two invented, scripted days in the shared feed format (`lib/demo/`): approval-desk with one agent, and a team house with three. A player fills in the recent past when the hub opens, then adds each new line when its moment comes. Every line is marked demo. A read-only route (`/api/events`) lists recent events.
**Decided:**
- Q5, in part: the team house's project is called `boxcutter` for now. The owner has not confirmed the name; it is written in one place (`lib/demo/scripts/team-house.ts`) so it is a one-line change, and a test keeps it that way.
- Each script is a short day that repeats (20 minutes for approval-desk, 30 for the team house), counted from a fixed start date. A line's time and number come only from the script and the day count, so the same moment always gives the same lines and replaying adds nothing twice. Something is always happening when the hub opens.
- Every waiting request is closed inside its own scripted day, so a database that is kept between runs never fills up with open requests.
- Agents arriving and leaving are lines in the feed, so the number of residents can change without changing the format.
- The player starts on the first request to the hub, once per server, and survives hot reload.
- The database location can be set with `HUB_DATABASE_PATH`, so browser tests can use their own file.
- Next.js serves the built-in SQLite from a route with no config change.
**Left for later:**
- After editing a script, delete `data/hub.sqlite`; changed lines for the current scripted day are refused until the next one.
- There is no way yet to freeze the player's clock for a running hub. Screenshot tests that show feed data need one (step 8).
- Scripted "the owner approved" lines are demo data from the project, not decisions made at the hub's desk. Step 12 decides how they sit side by side.
- Port 4045 cannot be used with Next.js (it is on its reserved list).

## Step 5: Pixel engine (2026-11-09)

**Built:** The pixel engine (`lib/village/engine/`): a small fixed screen (384 by 216) drawn in memory and shown on a plain canvas at a whole-number scale, always sharp. A 28-colour dusk palette, a small pixel font stored as data in the repo, helpers for rectangles, sprites and text, and a clock with speed and pause. A throwaway page at `/lab` shows the palette, sample text and an animated campfire.
**Decided:**
- The screen is 384 by 216: it fills a 1080p screen exactly at 5x, fits a laptop window at 3x, and leaves room for several houses and their signs.
- The picture is built in memory and the canvas only shows it, so nothing can blur it and drawing can be tested without a browser.
- Sprites and helpers take colour names only, so everything stays inside the palette.
- The clock never reads real time by itself; the frame loop feeds it. That makes it steppable by hand, so screenshots and tests are exact. Pause is the only way to stop time.
- The font is fixed width, 5 by 9, with capitals, lowercase, digits and punctuation.
- Built fresh; nothing was read or copied from another project.
**Left for later:**
- Saved screenshots are named for macOS. Running the browser tests on another system would need new ones.
- No see-through drawing or glow yet; a later step can add it.
- `/lab` stays reachable in the running app. No step removes it yet.

## Step 6: Plaza and the human desk (2026-11-09)

**Built:** The home page now shows the plaza at dusk: a sunset sky, grass, two dirt streets and a road to the hills, a paved square in the middle, trees, plants, lamp posts, broken robot arms and cigarette butts. The human sits in the middle at his desk and types at an old boxy computer; between typing he reads the screen, sips coffee, looks around, leans back and blinks. The computer is a real button that the keyboard and a click both reach. It does nothing yet.
**Decided:**
- A slanted top-down view with a strip of sunset sky, so it reads as dusk at a glance.
- Two streets and a walk through the square, with six clear house lots along them. Every lot's doorstep already touches a street, so houses need no new paths.
- The layout is data (lots, paths, and the desk's key spots: where a visitor stands, where the shoulder tap lands, where a paperwork stack and the alert mark go). Later steps read it instead of guessing.
- Everything that moves is worked out from the clock time, apart from the drawing, so tests check what is happening and not only pixels.
- `/?time=4200&scale=2` holds one exact frame, the same trick as the lab page, so screenshot tests never flicker.
- The focus mark on the computer is painted into the picture as yellow corner brackets.
- The seated human is 16 by 24 pixels; a standing character will be about 26 tall. Houses and doors are sized to that.
**Left for later:**
- The walk through the square runs under the desk. Walkers (step 9) have to go round it on the paving.
- House signs will be tight: "approval-desk" is 78 pixels wide in the pixel font and a lot is 80.
- The screen-reader description of the picture is fixed text for now; the live summary is step 15.
- The owner has not judged the look yet. (Later the same week the owner said the layout is fine for now.)

## Step 7: Houses and signs (2026-11-11)

**Built:** Houses stand around the plaza from one list (`config/houses.ts`): approval-desk and the team house on the upper street, and two for-sale houses on the lower street. Each project house has a neon sign on its roof with its name, and props outside: a rubber stamp and ticked paperwork for approval-desk, a cardboard box and a box cutter for the team house. For-sale houses are dark cottages with a "FOR SALE" board. Adding a house is one entry in the list, and a test proves it with a fifth house.
**Decided:**
- Q5: approval-desk first, then the team house. The team house is called boxcutter for now; the owner has not confirmed the name, and it is still written in one place. Two houses stand for sale until the owner picks the next projects. Scripted activity is always marked DEMO.
- The DEMO tag shows already, from the list's "demo or real" field, so a lit window under a real project's name is never unmarked (H10). Step 8 only has to keep it.
- The list is a TypeScript file so it can take the team house's name from its one place instead of retyping it.
- A sign holds up to 13 letters on one line, so "approval-desk" stays whole; its board hangs a few pixels over the lot. Longer names break in two at a hyphen or space.
- The glow is a dimmer colour around the letters plus a speckled halo, with bulbs that chase and a letter that buzzes out now and then, all worked out from the clock.
- How a house is built (brick office, timber workshop, plaster cottage) is its own list field, apart from its sign, so houses differ in more than the sign.
- Each house is drawn from a small status (lit windows, dark or not, a note, a tag) with defaults for now. Step 8 fills it from the feed.
- This step was cut off once by a usage limit and picked up again from its saved files.
**Left for later:**
- Houses are not clickable yet (step 13). Their click areas are ready.
- The list has no agent cards or feed locations yet (Q2, Q4); the first step that needs them adds them.
- A plaza lamp post stands just left of the team house's door and its glow speckles that wall. Moving it is the owner's call.
- A third sign style ("pink star") exists but no house uses it yet.

## Step 8: The village comes alive from the feed (2026-11-11)

**Built:** Houses now follow the hub's record. Each house lights one window per agent at home: bright while that agent is working, soft orange while it is in but between jobs, off when nobody is there. A house with no news for five minutes goes dark with a "no news" note, and so does a house whose lines can't be read, while the others keep running (H9). The DEMO tag shows in every case (H10). The page asks a new read-only route (`/api/village`) every two seconds, and the picture's description for screen readers says the same news in words.
**Decided:**
- One pure function turns feed lines plus a moment into the village's state: who is home, who is working and on what, what is waiting for the owner and for how long. Later steps (manager, paperwork, desk, house insides, walkers) all read that same state.
- The rule for what opens and closes a waiting request (Q3) is built once, in `lib/feed/requests.ts`, so the desk screen uses the same one.
- An agent is home from its first line until its "leave" line, so a real project with no arrive and leave lines still works, and a new agent shows up by itself (Q2).
- "A while" is five minutes without a line. The longest quiet stretch in the scripts is just over three, so a demo house only goes dark when its feed has really stopped. Nobody home is not "no news": the windows are off but the sign stays on.
- The note says "no news" for both silence and a broken feed. The reason is kept in the data only.
- A dark house still lists its waiting requests, because the owner still owes an answer.
- Browser tests run against a hub frozen on one moment (`HUB_FROZEN_AT`) with its record in memory, so every run sees the same village and leaves nothing behind. `npm run hub` without it is fully live.
**Left for later:**
- Nothing in the rules says what clears a ready result. For now it stays ready until its request says something newer, so results pile up. Step 10's stack and step 11's list need an answer; step 12's "seen" is the likely one.
- Five minutes is tuned to the demo. A real project that is quiet overnight would show "no news"; step 18 should give real houses a longer wait.
- The village looks back 24 hours, so a request waiting longer than a day drops out of the picture (the record keeps it).
- If the owner's own hub is running on port 4040, `npm run e2e` reuses it and fails with a plain message asking to stop it first.
- `ARCHITECTURE.md`'s "what you see" table does not mention the soft window or the five minutes yet.

## Step 9: The manager's rounds (2026-11-12)

**Built:** The manager walks his round on the plaza: from behind the human's chair, along the paths to each occupied house in list order, three knocks, a wait, on to the next, then back to rest at the desk. For-sale houses are skipped. A test shows a new house joins the round with only a list entry added.
**Decided:**
- What he is doing at any moment is worked out from the clock time and the house list alone, apart from the drawing, so tests check it as data.
- Walking is a general helper (`lib/village/routes`): the shortest walk between two spots along paths and paving, going round the desk. Steps 10 and 14 reuse it.
- The round is built from named legs (walk, knock, wait), so step 10 can add the handover.
- How he looks and his pace were picked in the parallel run; see "Calls to review" in `PLAN.md`.
**Left for later:**
- The screen-reader text describes the round as a whole, not what he is doing right now. Step 15 has what it needs to say that.

## Step 10: Handover and the paperwork stack (2026-11-12)

**Built:** When a house has something waiting for the owner, its agent steps out at the door during the manager's call and hands it over ("oh snap, master has to see this"). The manager carries it to the desk smoking, taps the owner on the shoulder ("here you go, master") and drops it on the stack. The stack grows and shrinks with what is waiting. A yellow exclamation mark shows above the computer until the computer is pressed.
**Decided:**
- What has been carried so far is history, not something the clock alone can tell. It is kept as a small state machine (`lib/village/delivery/`): each item goes from the house, to handed over, to carried, to the desk. The page steps it; the drawing only reads it. Tests play scripted "needs a decision" and "result ready" news through the whole sequence.
- Items already waiting when the page opens are on the desk from the first frame, so a fixed frame is always the same.
- The same landing, stack and mark work for any carrier, so step 14's walkers reuse them.
- "The desk was opened" is the press on the computer. Step 11 makes the same press open the desk screen.
- Looks and timing were picked in the parallel run; see "Calls to review" in `PLAN.md`.
**Left for later:**
- The mark comes back after a reload, because nothing remembers what the owner has already seen. Step 11 can hand that back in.
- The screen-reader text does not mention the stack or the mark yet (step 15).

## Step 11: Desk screen (2026-11-12)

**Built:** The desk (`/desk`): an ordinary web page in the village's dusk colours. It lists everything waiting for the owner from all projects, each with who sent it, what it is, how long it has waited and the choices on offer, with urgent and DEMO items marked. Below that is a log of everything that happened, with filters by project and by agent. It opens from a click on the computer, Enter or Space on it, or the D key, and Esc goes back. It only reads.
**Decided:**
- The desk gets its data from read-only routes it asks from the browser (`/api/village` and a new `/api/desk/log`), so a quiet hub or one failing project never blanks the page (H9).
- The three-project case is proven with a scripted hub answer in the browser test, with an invented third project, because the demo keeps two projects. The real frozen hub covers those two.
- A real house's log shows real lines only, and a demo house's scripted lines only, the same as the village.
- A line's `details` are not shown, because some values read like code (H12). A browser test scans the desk for rule codes.
- The desk remembers what it has shown for this browser tab, so the plaza's alert mark stays cleared for those papers.
- Each waiting card has a place for actions at its foot, empty for now. Step 12 fills it.
- Order, wording and the shortcut key were picked in the parallel run; see "Calls to review" in `PLAN.md`.
**Left for later:**
- The log shows each project's newest 200 events, with no way to page further back.
- Ready results pile up on the desk until step 12's "seen".
- Filters are not kept in the page address.
- `ARCHITECTURE.md` does not mention `/api/desk/log` yet.

## Step 12: Decisions from the desk (2026-11-12)

**Built:** From the desk the owner can approve, reject with a note, or mark a ready result as seen. A decision is checked, written to the hub's own add-only record, and only then handed to the project's door. In Stage 1 each demo project has a stand-in door with its own small rule that sometimes says no. The project's answer is recorded and shown in plain words. An accepted answer shows up in the project's feed, so the request leaves the desk, the stack shrinks and the house goes back to work.
**Decided:**
- Q7: a choice carries nothing but its name, and a reject its note. No changed amount and no other field; the hub refuses anything else. A project that wants to offer another amount lists it as a choice of its own. The desk shows one button per listed choice.
- H6 is read the strict way: one decision per request, not per ask. If a request asks again, it still has its one decision, whatever the project said to the first. The database enforces it too.
- H5: if the record can't be written, nothing is sent and the desk says so. The browser test proves it by holding the record's file busy from outside; no test-only switch exists in the code.
- Decisions, the projects' answers and "seen" marks each have their own add-only table: the database refuses change, delete and overwrite, proven with raw SQL.
- "Seen" is the owner's own mark, not a decision sent to a project. It takes the result off the desk and the stack.
- A house with no door (a real house or an unknown project) gets no buttons.
- The browser tests that decide run against a second hub of their own, with its own record emptied every run, so no other test ever sees their decisions.
- Finished in a second sitting from the first agent's saved work, after a usage limit cut it off.
- The stand-ins' rules and the wording were picked in the parallel run; see "Calls to review" in `PLAN.md`.
**Left for later:** how a decision reaches a real project (Q6, Stage 2).

## Step 13: Inside the house (2026-11-12)

**Built:** Every house on the plaza is a real button the mouse and the keyboard both reach. Opening one shows its inside: one station per agent (a small robot at a desk) with a card giving the agent's name, its current step and what it is doing, straight from the feed. Two or more agents get bunk beds and a worn-out look. A for-sale house is empty, and a house with no news is dark. Esc or the "< Plaza" button goes back, and focus returns to the house that was opened. The DEMO tag stays visible inside (H10).
**Decided:**
- The room's layout is worked out from the list of agents alone (1 to 10), apart from the drawing, and tested as data.
- The ten-agent room is drawn from invented state on a throwaway page (`/lab/inside`), so the demo scripts stay as they are.
- The inside takes a per-agent "away" flag already, for step 14.
- The pixel font has no euro sign, so a room writes "EUR" instead.
- Looks, layout and wording were picked in the parallel run; see "Calls to review" in `PLAN.md`.
**Left for later:**
- A euro sign in the pixel font.
- While a house is open, the plaza is still drawn underneath each frame. Wasteful, not visible.

## Step 14: Urgent walkers (2026-11-12)

**Built:** An urgent item that arrives while the page is open sends its own agent out of the door at once. It walks the paths smoking, taps the owner's shoulder, drops its paperwork on the stack and goes home. Ordinary items still wait for the manager. While the agent is out, its house shows it: the door stands open, its window is dark, and its station inside is empty.
**Decided:**
- Q8: a line is urgent only when the project itself writes `urgent: true` on it. The hub never works urgency out from the wording, the amount or how long something has waited, and no new feed field was needed.
- The hub does not guess who walks either: only the agent that sent the line, and only while the feed shows that agent at home. Otherwise the manager brings it on his next call.
- The walk is one more carrier in the delivery state machine from step 10, so the landing, the stack and the alert mark behave the same.
- Items already waiting when the page opens stay on the desk from the start, as in step 10.
- Finished in a second sitting: the first agent was cut off by a usage limit and its saved work was picked up as it was.
- Words, looks and who-goes-first were picked in the parallel run; see "Calls to review" in `PLAN.md`.
**Left for later:** nothing for this step.

## Step 15: Controls and access (2026-11-12)

**Built:** A Pause / Play button with a P key, and a speed button (normal, 2 times, 4 times), in the plaza's top bar. A plain-words summary of the scene for screen readers, built from the same state the picture is drawn from, with a polite status line that speaks only real changes. One shared check that every clickable place on every screen is reached and worked by keyboard, and one shared scan that no rule codes or hub ids show anywhere (H12).
**Decided:**
- Pause freezes everything that moves (the human, the manager, walkers, the handover, house insides) and play picks up with no jump. Only the picture pauses: news still arrives, and new paperwork waits at its house until play, so nothing is lost.
- The picture's own name is short now ("The plaza at dusk."); the summary carries the detail.
- The keyboard check finds mouse-only controls too, and a built-in self-test proves such a control fails it, so a future control can't slip through.
- The scan reads visible text and the names a screen reader speaks, on the plaza, every house, the desk (also after an accepted answer and after a refusal), the build board and the lab pages. Banned: rule codes, the hub's own line numbers and keys, and code words from the feed. A project's own name for a request may show small.
- Keys and speeds were picked in the parallel run; see "Calls to review" in `PLAN.md`.
**Left for later:** nothing for this step.

## Step 16: Safety check, README and demo (2026-11-12)

**Built:** A check (`npm run check:public`) that looks through every file git tracks and fails on anything that must never be published: keys and tokens, passwords in config, tracked `.env` files, email addresses, phone numbers, home-folder paths and banned names (H13). A README for a stranger and for the owner in six months: what the hub is, how to run it, what you are looking at, a short demo to click through, the hub's promises, the optional settings, and how to run the tests. Four pictures in `docs/screenshots/`.
**Decided:**
- Company, client and employer names can't be listed in a public file, so the check reads them from `private/banned-names.txt`, which is never committed, and says whether it found that list. When it finds one it prints which entry matched, never the name.
- Anything flagged on purpose goes in a visible allow-list in the script, with a reason. It is empty today: the check found nothing in the repo.
- Fake secrets in the tests are built from pieces at run time, so no secret-shaped text sits in a tracked file.
- A fresh copy was proven to run from the README alone: cloned, installed, started, answered with "Agent Hub".
- The README's pictures come from the tests' frozen hub, so they can be retaken the same way.
**Left for later:**
- The owner approved the README on 2026-11-13, so the step is ticked.
- No banned-names list exists yet, so those names are not checked until the owner writes one.
- `.env.example` was never created (a permission rule blocks writing `.env` files from here).
- `ARCHITECTURE.md` is out of date in a few places (the approval-desk paragraph, the folder list, the new routes).

## Step 17: Clipboard on the human desk (2026-11-12)

**Built:** A small clipboard on the pixel desk that the mouse and the keyboard both reach (and the C key from the plaza). It opens the build board (`/clipboard`), a normal web page in the desk's dusk look: one row per project with a bar of done steps out of the total, the numbers as text, and the name of the current step. The hub only reads the plans.
**Decided:**
- Reading a plan is one small function from a `PLAN.md`'s text to total, done and current step. It understands both plan formats the owner uses (checkbox steps and numbered heading steps) and counts only real steps.
- Where the plans are is a setting (`HUB_PLANS_FOLDER`), never a path written into the repo. Unset, the board shows this hub's own plan only.
- The reader opens only `PLAN.md` at the top of each project folder, never follows links out of the folder, never reads anything named `private`, and never writes. A test shows the files are unchanged after a read.
- A project whose plan is missing or can't be understood says so in plain words and the others still show.
- Browser tests read invented plans kept in the repo (`e2e/plans/`), never the owner's own projects.
- Finished in a second sitting from the first agent's saved work, after a usage limit cut it off.
- The key, the page's name and the bar's look were picked in the parallel run; see "Calls to review" in `PLAN.md`.
**Left for later:** the README does not mention the setting yet (step 16).

## Step 18: First real house: approval-desk (2026-11-12, not finished)

**Built:** A read-only translator (`lib/feed/translators/approval-desk.ts`) that turns approval-desk's logbook rows into checked feed lines marked real, each keeping its own time. When the hub is started with `APPROVAL_DESK_DATABASE` set, it feeds the last ten entries into its record, then anything newer every five seconds; the house loses its DEMO tag and its scripted day is not played. Unset, nothing changes.
**Decided:**
- The village reads a real house from real lines only and a demo house from scripted lines only, so the two never mix.
- Old entries are shown as they are: a dark house with "no news". Times are never moved to look live.
- A real house goes dark after one hour without news; demo houses stay at five minutes.
- Every real line is credited to `refund-agent`.
- A row the translator can't read is refused in plain words and never stops the rest (H8, H9).
- The translator never writes: tests show the database's bytes are unchanged and that a write through its connection fails. Databases in write-ahead mode are refused, because even a read-only open would leave side files in the other project's folder.
- The real gate outcome sits at a different place in the row than the step 2 sample assumed. The translator follows the real shape.
- Built in the parallel run, with the owner's go-ahead for the whole remaining plan.
**Left for later:**
- Not ticked: no approval-desk database has ten logbook entries, so the ten-entry run is proven only on invented rows.
- `ARCHITECTURE.md`'s "how approval-desk fits" paragraph and its folder list are out of date.
- `/api/events` still lists every stored line, real and scripted.
- Neither the README nor `.env.example` mentions the new setting yet.

## Step 19: The hub without a server (2026-12-07)

**Built:** Two one-shot commands. `npm run hub:catch-up` adds what the running hub would have added by now (the scripted days, each real feed read once) and stops. `npm run hub:village-state` prints, as JSON, the same answer `/api/village` gives, and only reads. Both go through `lib/hub/`, which the web hub now calls too.
**Decided:**
- One shared entry (`lib/hub/`): the web hub's start and the catch-up run the same feeding code, and `/api/village` and the command run the same village reading. The catch-up is the hub's first moment with a timer that never ticks.
- Nothing new guards against double writes: the record already keeps each line once per project and id, inside one write at a time. Tests prove it with the web hub and three catch-ups writing one record at once.
- The village-state command takes one fresh look at each real project's records to know whether it can be read, the way the running hub's latest ask does. It writes nothing.
- The commands run on Node itself. A small resolve hook in `scripts/hub/` lets Node find the hub's imports, which leave out the `.ts` ending. No new package.
- Both read the same settings as the web hub (`HUB_DATABASE_PATH`, `HUB_FROZEN_AT`, `APPROVAL_DESK_DATABASE`).
**Left for later:**
- A catch-up remembers nothing between runs, so for a real feed it reads the newest entries, like the hub's first ask. After a long gap, entries older than those are not filled in.
- The README does not mention the two commands yet.

## Step 23: MCP server (2026-12-07)

**Built:** A small MCP server in `mcp/`, written by hand over stdio with no new package, so any Claude session can read the village and report in. It has three tools: `village_houses` (what each house is doing), `waiting_for_owner` (what waits for the owner) and `report` (adds one line for a project that has a house). `npm run --silent mcp` starts it; the README has the hookup line.
**Decided:**
- The server reads through the same shared entry as the web hub and the one-shot commands (`lib/hub/`), and runs on Node with step 19's resolve hook. It opens the record for each call and closes it again, so it never holds it while idle.
- A report goes through the store, so the feed checker judges it like any other line (H8), and its plain reason is passed back.
- No tool can decide (H1). The tools get a store without the decision writer. A report takes only project, what, agent, status, request and step: no choices, no `refers_to`, no `needs_human`. A finish (`done`, `blocked`, `failed`) on a request waiting for the owner is refused, because it would close that request without the owner.
- A report's mark follows its house: in a demo house it is marked demo, so it shows there and a demo house never looks real (H10); in a real house it is real.
- Defaults when a session leaves them out: agent `claude`, request `session`, step `report`, status `working`.
**Left for later:**
- Nothing registers the server; the owner runs the hookup line.
- A report only shows once the village is read again; the server doesn't push anything.

## Step 20: Drawing code the widget can load (2026-12-07)

**Built:** One command (`npm run build:widget`) turns the village's drawing code (engine, plaza, houses, characters, insides, plus the delivery and clipboard pieces the plaza frame uses) into plain JavaScript modules in `dist/widget/` (git-ignored). A widget imports `dist/widget/index.js`. A browser test loads the package the way a widget would, draws the frozen plaza with it, and checks it matches the web page's picture pixel for pixel.
**Decided:**
- Built with the TypeScript compiler the repo already has, straight from `lib/village`: no second copy and no bundler.
- The package is a folder of plain modules rather than one file. The build adds the file endings a widget needs, and fails loudly if any file reaches outside the package (React, Next.js, Node).
- Settings Next.js builds into the page are read from `next.config.ts`, so the package shows the same DEMO or real tags as the page.
- Parts are grouped by name (`engine`, `plaza`, `houses`, ...) because a few names repeat between parts.
- Built in the parallel run, with the owner's go-ahead for the whole remaining plan.
**Left for later:** the widget itself (step 21) still has to put the plaza frame together, as the test does.

## Step 21: The floating village widget (2026-12-07)

**Built:** An Übersicht widget that floats the village on the desktop: the plaza on a small island of ground, see-through all around. Every 5 seconds it runs the catch-up and village-state commands; in between the village animates on its own clock. `npm run widget:install` puts it in Übersicht's widgets folder. If a run fails, every house shows "no news" instead of the village going blank. A preview is in `docs/screenshots/widget-preview.png`.
**Decided:**
- The look (the owner said "go with your suggestions"): a small island, the plaza on a soft-edged patch of grass with a lip of soil underneath and a faint shadow, bottom-right corner, about 410px wide at 2x pixel scale, with a gentle bob that stops when the Mac asks for reduced motion.
- The installed widget is small: the command, plus links back to `widget/float.js` and `dist/widget/` in this repo. The links sit in its `lib/` folder, which Übersicht never treats as widgets. Running the install again updates it; it deletes nothing.
- The widget names the folder node lives in, taken when it is installed, because Übersicht runs commands without the owner's shell setup.
- The island code is plain JavaScript in `widget/` and loads the drawing code by address, because Übersicht's bundler would rewrite a normal import.
- Before the first run, the houses wait unlit with no note, as on the web page. A failed command, or anything that isn't the village's JSON, counts as no news.
- The browser tests run the widget's exact command against a record of their own and feed the result to the island the way Übersicht does. They live in step 20's package test file, so the package is built once per run: two files rebuilding it in parallel broke each other.
**Left for later:**
- Not yet run inside Übersicht itself: the tests use a harness page. The owner runs the real install.
- Clicking the village does nothing yet (step 22).
- If node moves (for example a new version manager), run the install again.

## Step 22: The desk in the widget (2026-12-08)

**Built:** Clicking the computer or the paperwork on the floating island opens the desk over it: everything waiting, urgent first, scripted items marked DEMO, in the web desk's own order and words. Approve and Reject work there; Reject asks for a note first. A decision runs `npm run hub:decide`, a one-shot command that hands what the button sent to the web desk's own decision writer and prints the outcome as JSON. Esc or "Back to the village" closes the desk.
**Decided:**
- The command takes one argument: exactly what a web desk button sends, as JSON. It refuses anything else before it is looked at, and everything after that is the same writer the web desk uses, so it refuses whatever the web desk refuses. Every outcome, refusals included, is printed as JSON and the command ends normally; it fails only when the record can't be opened at all.
- Step 12's rule tests run twice, once against the web desk's writer and once through the command, from the same test code.
- The widget quotes what the button sent for the shell, so nothing in a note can run. Tested with quotes, `$(...)` and backticks through the real shell and npm.
- The desk opens over the island, the same size, rather than beside it, so it fits wherever the widget sits.
- Results ready to read are listed but carry no button in the widget: marking them as seen stays on the web desk.
- A half-written note, or an answer on its way, is never wiped by the next refresh. A request that already had its answer keeps the hub's words in place of its buttons.
- The desk's words and order come from the web desk's code, added to the widget package, so the two can't drift apart.
**Left for later:**
- Not yet tried inside Übersicht itself; the tests run the real commands from a harness page. Übersicht must let clicks through to widgets.
- After a refused answer the request stays on the desk; the widget shows the project's reply only until it is reloaded, since the village command doesn't carry decisions.
- Real projects' doors (step 27).

## Step 24: The run button (2026-12-08)

**Built:** A house's entry in `config/houses.ts` can name one way to wake its agent (`wake`): the project's own command, run in its folder, or a Claude session started in that folder with a prompt. Such a house gets a run button under its door on the floating island. One press runs `npm run hub:run -- <house>` once, which starts the agent and returns at once. The button shows when the agent last ran, and while a run is going it says "Running" and does nothing. No real house has a way to wake it yet, so no button shows today.
**Decided:**
- The run command takes only the house's name. What to run always comes from the house list, never from the widget, and the hub only starts the project's own door; it writes nothing into the project.
- A small watcher (`scripts/hub/carry-run.mjs`) starts the agent detached, waits for it and writes the run's end. The hub keeps its run notes (started, ended, the agent's output) in `data/runs/`, next to its record, not in the record itself, so the add-only record (H4) is untouched.
- A run counts as going until its end is written or its watcher is gone, so a run that crashed never blocks the button for good. Two presses at once can't both start one: starting takes a lock that only one press can get.
- When at least one house can be woken, `hub:village-state` adds `runs` (last ran, still going) to its answer for the widget. With none, its answer stays exactly the web hub's.
- A Claude session wake runs `claude -p "<prompt>"` in the project's folder. It is only supported in code and tested with a launcher that writes down what it would have run; nothing in the tests calls claude or any paid service.
- Nothing starts a run by itself (H1): a test checks that only the run command can start one, only the widget's run button calls it, only from a press, and that nothing about runs uses a timer. The commands that run on every refresh only read the runs.
- The whole loop is tested with an invented stand-in agent (`tests/hub/stand-in-agent.mjs`) that reports one line through the hub's MCP server (step 23): a press wakes it, a second press during the run starts nothing, and its line shows in the village.
**Left for later:**
- Giving a real house its wake entry is the owner's call, one house at a time.
- A Claude session started this way runs headless with Claude's default permissions; whether it should get more (or open a visible window instead) is for the owner to settle before any house uses it.
- Not yet tried inside Übersicht itself.

## Step 29: Real residents from build-board's crew list (2026-12-08)

**Built:** When one of the owner's crew agents is working in a project that has a house, that house shows the crew member as a resident at work. The hub reads build-board's live crew file (written by its crew hook) through a new translator, `lib/feed/translators/build-board-crew.ts`, and the lines go the normal way: the feed checker, the hub's record, the village state, so the web hub, the widget and the MCP server all see the same residents. build-board is not changed.
**Decided:**
- Where the file is is a setting, `HUB_CREW_FILE` (`config/houses.ts`). Unset, the hub looks in build-board's usual place under the home folder, so a clone without build-board just finds no file and shows no crew. Set empty, the crew feed is off. The default is built from the home folder, so no user name is written in the repo. The tests and the browser tests' hubs set it empty, so the owner's own crew file never reaches a test or a screenshot.
- A run maps to the house whose project name matches its `project`. A run in a project without a house is left out, not refused.
- Each run becomes a "working" line at its start. A done or failed run adds a closing line that sends the resident home; a stuck run adds a "seems stuck" line, so the resident stays but isn't at work. While another copy of the same crew member still works in the same house, the others ending doesn't send the resident away.
- The run's task text is never copied into the hub's lines: it can say anything, and the hub's answers end up on screens. The line says only "Hexx is at work here" and the like.
- The crew feed sits with the real feeds but under a name no house has, so it never turns a house real, never stops a scripted day, and a missing or broken crew file darkens nothing (H9).
- A crew resident is real but may live in a scripted house. The scripted house still reads only its scripted lines plus crew lines, and it still says DEMO (H10).
- H3: the file is only ever read with one plain file read; a test checks that it and its folder are byte for byte the same after the hub reads it again and again.
**Left for later:**
- A stuck run takes the time of the crew file's last write, since build-board doesn't write when it became stuck. build-board works stuck out itself and doesn't write it today, so this only matters if it starts to.
- Not yet tried against the owner's live crew file inside the widget.

## Step 31: A lighter widget, refresh part (2026-12-08)

**Built:** A widget refresh now starts Node once, without npm. `scripts/hub/refresh.ts` does the catch-up and then prints the village state in the same process. The installed widget calls it with the node path it already records, plus the same `find-typescript` hook the npm scripts use. The widget refreshes every 20 seconds instead of every 5. The village answer moved into `scripts/hub/village-answer.ts`, which `village-state.ts` and `refresh.ts` both use, so no logic is copied.
**Measured** (`/usr/bin/time -p` on the widget's exact command, user + sys, five runs each, same Mac, same day):
- Old (`npm run hub:catch-up` then `npm run hub:village-state`, four Node starts): 0.37 s per refresh, every 5 s, about 7.4% of one core.
- New (`node … scripts/hub/refresh.ts`, one Node start): 0.13 s per refresh, every 20 s, about 0.65% of one core.
**Decided:**
- If the catch-up fails, the refresh prints nothing on stdout and exits with an error, the same as the old `a && b`. The widget then shows the village with no news.
- The catch-up's summary line isn't printed: the old command threw it away anyway.
- The browser test "a new line in the record shows on the next refresh" runs the installed widget's real command, so it now covers the one-process refresh.
**Left for later:**
- Pausing the animation when nothing in the village moves waits until step 30 lands. The frame loop and the "is anything moving" state live in `lib/village/`, which step 30 is changing.

**Pause part:** The widget stops drawing once nothing moves (no trip to the desk, no paperwork at a door, no crew walk) and wakes on a changed refresh or when the desk opens; the CSS bob pauses with it. The manager's endless round doesn't count as moving: he freezes where he stands instead of being sent to rest at the desk, so his behaviour and every screenshot stay as they were. The web plaza still animates all the time.

## Step 30: Crew homes and the walk to work (2026-12-08)

**Built:** Each of the ten crew members has a small cottage with a name board on its roof, in a row along a new crew lane at the bottom of the plaza. When the crew list says one is working in a project with a house, they leave their cottage and walk the paths to that house's door and go in; when the job ends they walk home and their cottage lamps come back on. A stuck one walks out and waits on the street beside the house. A job in a project with no house leaves them home. The crew list is `crew` in `config/houses.ts`; the walking lives in `lib/village/crew/` and is stepped with the rest of the handover, so the web plaza and the widget both show it without a change to the widget.
**Decided:**
- The plaza grew from 216 to 272 rows, at the bottom, so nothing above moved. The two corner oaks moved down with the bottom edge. The top is sky, so the row went along the bottom edge rather than the back.
- Walking reuses the manager's paths (`lib/village/routes`): the new lane and the walk down to it are two paths in the layout, and the route finder picks them up. Crew walk at the manager's pace.
- Bodies are the agents' own robot, with the stripe and the antenna bulb in each crew member's colour; the cottage door wears the same colour. A stuck one has the worn-out eyes.
- A crew member is known by name: any resident whose name is on the crew list is that crew member.
- On the page's first news, everyone is already where the hub says: nobody walks from the cottages just because the page opened.
- While a crew member is on the way, or waiting outside, they count as away from the house, so the house inside shows their station empty until they arrive.
- The plaza's own letters are too wide for a name over a cottage, so the boards use small capitals, three pixels wide.
- On a 1080p screen the web plaza now fits at 3x instead of 4x, because it is taller. The scale tests use a taller window.
**Left for later:**
- A crew house with no other news goes dark after five minutes (H9), which empties it, so a long crew job in a project whose only lines are crew lines sends the crew member home early. It doesn't happen in the scripted houses, which always have news.
- Two crew members stuck at the same house stand on the same spot.

## Step 32: Roles on the cottage signs (2026-12-08)

**Built:** Each cottage board shows the crew member's role on a second line under their name, so the row reads like a street of who does what. The roles are `role` in the crew list in `config/houses.ts`.
**Decided:**
- The role is in the same small capitals as the name, in a softer peach under the cream name, so the name still reads first.
- Roles are spelled out in full, on one line: no short forms. Ten cottages leave each board about 34 pixels, and "Chief of Staff" needs 59, so every other board stands one board higher on longer posts. Neighbours pass above and below each other instead of side by side, and the posts stay over their own roof.
- The raised boards sit just under the lower street, so nothing else in the plaza moved.
**Left for later:**
- A role over 14 letters would not fit between the boards two apart; the overlap test catches it.

## Step 33: Main Street for life work (2026-12-08)

**Built:** A new street along the bottom of the plaza, below the cottages, with four places on it: a post office (with a back room and a pager on its wall), a notice board with posts pinned to it, a library and a bank. A crew member working in a project without a house walks from their cottage to their place there: Big Bro to the post office, Mars to the notice board, Maya to the library, Benjamin to the bank. Anyone working on big-bro-pager goes to the post office's back room. Coding work in a project with a house still goes to that house, and comes first. The places and who works where are `mainStreet` in `config/houses.ts`; the logic and pictures live in `lib/village/street/`.
**Decided:**
- The plaza grew from 272 to 308 rows, at the bottom, so nothing above moved: Main Street needed room of its own, and taking the two lots for sale on the lower street would have left no free lot for a new project. The widget keeps its fixed scale, so it gets taller by the same rows; the web plaza still fits a 1080p screen at 3x. The scale tests use taller windows.
- Life work is told apart by the project: a job in a project with a house is coding work, a job in one without a house is life work. The place is the one whose back room the project is, else the crew member's own; with neither, they stay home, as before.
- The village state carries projects without a house in a new `withoutHouse` list, left out when empty. Those projects never go dark for silence, since a crew job sends one line when it starts and one when it ends.
- Doors wear the colour of whoever works there, as the cottage doors do. Each place has a one-line board in the cottages' small capitals.
- A crew member at the post office, library or bank goes inside; at the notice board, which has no door, they stand out front facing it.
- Real crew runs reach the street: the crew translator now turns runs in projects without a house into lines too, and the hub's reader hands them back as `withoutHouse`. Only crew lines go there, read from the last day of the record; they never turn a house real or show as a house's residents.
- The pager lights while big-bro-pager has anything waiting for the owner: its screen glows green and a small light over it blinks. The blink doesn't count as movement, so the widget still stops drawing when nothing moves; the screen stays lit on the still frame.
**Left for later:**
- No feed for big-bro-pager exists yet, so the pager stays dark in real use until one does.
- The notice board's pinned posts are a fixed picture: they don't show Mars's real drafts.

## Step 35: Move, resize and zoom the widget (2026-12-08)

**Built:** You can drag the desktop widget anywhere and step it through small, medium and large with a corner button. Both are kept in the widget's localStorage, so they survive a refresh and an Übersicht restart. A click on the village (not on the computer or the paperwork, and not a drag) makes the widget big and moves the camera in on the plaza. The shrink button or Esc takes it back. With reduce motion on it switches with no ease. This lives in `widget/place.js`.
**Decided:**
- The drawing is untouched: the size is a CSS scale on the whole island, and the camera is a CSS scale and move on a new "lens" layer holding the picture, the click spots and the run buttons. The desk opens over the stage, outside the camera, so it is never zoomed or cut off.
- The widget now pins itself to the top-left corner (`left: 0; top: 0`) and the island places itself. Before it is ever moved it starts in the bottom-right corner, 24 pixels in, like before.
- Moves and releases are heard on the whole page, so a quick drag that slips off the island still counts.
**Left for later:**
- Clicks only reach the widget when macOS lets them through to the desktop; with Stage Manager on they may not.


## Step 36: Resize the widget from any edge (2026-12-08)

**Built:** The small, medium and large button is gone. Every side and corner of the desktop widget can be dragged to resize it, with the right cursor, from 160 pixels wide up to the whole screen. The village keeps its shape, so width and height move together. The size is saved next to the position and restored the same way. Moving and the close look are unchanged. This lives in `widget/place.js`.
**Decided:**
- The size is now one free scale instead of three names. A step 35 save still loads, as 0.75, 1 or 1.4.
- The grab bands sit inside the island's edge, where its mask already fades out, and stay 8 pixels on screen at any size.
- A saved size too big for the screen it comes back on is shrunk to fit; too small is grown to 160 pixels wide.
- The widget's own box is now zero by zero as well as pinned to the top-left. The island is `position: fixed`, so only the island (or the big view while zoomed) catches clicks; the rest goes to the desktop and the build-board widget.
- No `stopPropagation` anywhere in resizing: Übersicht watches mouse moves reach the window to know the pointer is over a widget.
**Left for later:**
- Checked in a browser, not yet in Übersicht itself; install from the main checkout after merge.

## Step 27: a real door into approval-desk (2026-12-08)

**Built:** With `APPROVAL_DESK_FOLDER` set, an answer to one of approval-desk's real requests is carried to approval-desk's own command, `npm run hub:decide -- '<json>'` (approval-desk's step 34), run in its folder with a 15 second timeout. approval-desk checks it with its own rules, writes its own database and logbook, and prints yes or no with a reason. A no shows on the desk as the usual plain no. Unset, the stand-in door stays. The door lives in `lib/decisions/approval-desk-door.ts`; `lib/decisions/desk-doors.ts` lists the doors the web route and the hub's command use.
**Decided:**
- Q6 answered: a command the hub runs (owner, 2026-12-08). The hub never writes approval-desk's files (H3).
- A command that can't start, exits with an error, times out or prints anything but its answer means the door is down: the decision stays on the hub's record with no reply written, so it is not marked as sent, and it is not sent again (H6).
- A real door answers real lines only; a stand-in answers scripted lines only. The desk is told both lists, so a real house shows buttons only while its real door is set up.
- The hub writes no feed line of its own for a real yes; approval-desk's logbook line comes in through the translator.
- When `APPROVAL_DESK_DATABASE` is set, the command is pointed at that same database, so the hub and approval-desk look at one record.
**Tests:** the command runner is a stand-in in the door tests; a tiny temp package proves the runner's timeout and failures for free. One test runs approval-desk's real command on a temp copy of its seeded queue, only when `APPROVAL_DESK_FOLDER` is set.

## Step 25: Real BoxCutter building and add-a-house helper (2026-12-08)
**Built:** The BoxCutter building shows the crew's real work. A house can list folders in `config/houses.ts`; crew runs from build-board's crew file and session reports whose folder is under one of them belong to that house. BoxCutter lists `~/Projects/boxcutter` and `~/Ventures/boxcutter-business`. `npm run house:add` asks for a folder, a name, a sign style and extra folders, and writes one entry into the first empty lot.
**Decided:**
- BoxCutter is listed real. A house listed real without a feed of its own is real while it has real lines from the last day, else it plays its scripted day marked DEMO (`projectsAsRead`, used by the village and the desk's log). Before the hub answers it shows no tag and nothing lit; RULES.md says so under H10.
- Folders are only compared as names; the hub never opens or writes them (H3, tested with invented folders).
- The report tool takes an optional `folder`; a house listing it wins over the project name.
- New houses: plaster cottage, no props, listed real; folders under home written with "~".
**Left for later:**
- A session only counts by folder if it sends `folder` with its report.

## Step 26: Every house gets its own inside (2026-12-08)

**Built:** Each house can carry a `look` in `config/houses.ts`: a vibe (wall and floor), furniture (beds, a long workbench, or nothing) and a list of props. approval-desk's inside is now its own village look read as a flow: inbox, the refund agent at its station, the gate, then the trays Paid, Your desk and Refused, and a scoreboard. boxcutter's is a warm workshop with a long workbench. A house without a look keeps the plain room. The pictures are in `lib/village/interiors/props.ts`; the stations, cards and who is working are unchanged. In the widget, a click on a house in the close look opens its inside.
**Decided:**
- A look is looked up by project from the house list, so the placed houses didn't change. A new look is one entry using the vibes, furniture and props that exist; a new kind of prop needs its picture first.
- The refund agent is the feed's own resident at its station, not a robot drawn on the wall, so it is never shown twice. It stays out of the crew list and has no cottage.
- approval-desk has no beds (the flow needs the wall); boxcutter's workbench takes the beds' place. The stations stay exactly where they were.
- With the lights out (no news), a look's props keep their shape in dark tones, so the room still reads as that house.
- The screen-reader words name what is in the room, and say "One agent works here." in a room without beds.
- The widget's camera steps back to the whole picture while a house is open, so the room isn't cut off. Esc leaves the house before the close look.
- The look sheets were picked for the owner; see "Calls to review" in `PLAN.md`.
**Left for later:**
- The owner hasn't seen the two insides yet.
- The scoreboard has no counts.
- Fixed: the widget's browser tests weren't serving `place.js` (from step 35), so every widget harness test failed; they pass again.

## Step 37: A whiteboard in every building (2026-12-08)

**Built:** Every building's inside has a whiteboard listing what is still to do for that project: up to five unticked steps of its own PLAN.md, number and short name, the current one marked in red with a ">". No plan found, it says "No plan yet". The hub reads the plans with step 17's reader (`stepsOfPlan`) and its one file opener (`plans-on-disk.ts`), and sends each house's lines with the village answer, so the web hub and the widget both draw them from the shared interiors code.
**Decided:**
- A house's plan is looked for in its project folder under `HUB_PLANS_FOLDER` first, then its run button's folder, then its listed `folders`; the first plan with steps wins. Read only, never written (H3), tested on folders it can't write to.
- The board stands on legs in the free strip along the bottom of the room: the back walls are full, and the rooms aren't redesigned until the owner's reference images come.
- The steps being worked on come first, then the rest in plan order, so the current one is never cut off a long plan.
- The browser tests read invented `approval-desk` and `boxcutter` plans in `e2e/plans`; the widget's tests and the decisions hub are pointed there too, so no real plan reaches a screenshot.
**Left for later:**
- approval-desk shows "No plan yet" on a hub without `HUB_PLANS_FOLDER`, as it lists no folder of its own.
- Fixed in the merge before this step: the widget's tests read the owner's real crew file, which made boxcutter real and broke seven of them; they now turn it off like the web tests. The picture's description now marks a house listed real but on scripted lines as demo, as its tag already did (H10).

## Step 38: Any project can bring its own asks to the desk (2026-12-09)

**Built:** A house in `config/houses.ts` can name `commands: { folder, asks, decide }`. The hub runs `asks` in that folder (no shell, 15 seconds at most) and turns each printed JSON line into a real waiting line for that house, with the project's own choices. A pick at the desk runs `decide` with one JSON argument, `{id, choice, note}`, and reads `{accepted, reason}`: a yes closes the ask, a no shows the project's reason, and a command that fails, times out or prints junk is a down door (H2, H6). A house with commands counts as real (H10). The widget's refresh finds the commands in the house list, so it needs no settings, and node and npm are found next to the Node that runs the hub.
**Decided:**
- The runner and the asks reader are in `lib/feed/translators/project-commands.ts`, the door in `lib/decisions/command-door.ts`; both are generic, nothing per project.
- A real feed is now handed what the hub already keeps for its project, so a printed ask keeps the time it was first seen and an ask the project no longer prints is closed.
- An asks command that fails, times out or prints only junk darkens its own house only (H9). Single junk lines are refused with a reason (H8).
- The widget's refresh reads each project once: the village goes by the catch-up's reading instead of asking again.
- The wording, the 20-second pace and what happens to a changed or vanished ask are in "Calls to review" in `PLAN.md`.
**Left for later:**
- No real house has commands yet (steps 39 and 40).
- The desk asks for a note only on `reject`; `needsNote` isn't shown yet.
- Main Street places (the post office's back room) can't name commands yet.
- The running web hub runs the asks command synchronously, so a slow command holds the server for up to 15 seconds, at most every 20 seconds.

## Step 41: Rooms restyled from the owner's references (2026-12-09)

**Built:** Every inside is now a lived-in corner view: a side wall and the back wall meeting at the back, the floor running towards the viewer with its tiles or boards following the depth lines, and dithered light from the window and the lamps. approval-desk is the pale blue messy room, boxcutter the dark night room with the old TV, the lower-left lot is a pink sunny "coming soon" room kept for the owner's next project (its yard board says COMING SOON), and the post office opens onto Big Bro's mailroom. Stations, cards, beds, the corkboard (the old pinboard) and the whiteboard (now on the wall) work as before, in the web hub and the widget.
**Decided:**
- Drawn fresh in code (`lib/village/interiors/corner.ts`, `props.ts`, `draw.ts`); the references in `private/room-refs/` set the mood only and are never copied or committed.
- A look sheet names a vibe (`blue daylight`, `moonlit night`, `warm sun`, `mailroom`), `beds` or `nothing`, and props from one list; each prop has its own spot on a wall or the floor's front strip, below any card.
- Main Street places can carry a look in `config/houses.ts`; one with a door and a look opens like a house (`lib/village/interiors/doors.ts`). Only the post office has one.
- The coming-soon house has no crew, no DEMO tag and no fake activity (H10): just the room and a plain sentence.
- With the lights out (no news, not known yet) the whole room is darkened after it is drawn, so no lamp, sun or screen shines (H9).
**Left for later:**
- The post office card shows the crew feed's own words ("Big-bro is at work here").
- Other Main Street places have no inside yet.

## Step 45: build-board's tools in agent-hub's MCP server (2026-12-09)

**Built:** The hub's MCP server now has build-board's `board`, `steps` and `tick`, with the same inputs and answers, so the owner can track and tick plans from chat through agent-hub. Plans are found through the hub's one plan reader: each project in `HUB_PLANS_FOLDER` (or only the hub's own plan without it), its `PLAN.md` first, then `docs/PLAN.md`, like the whiteboard. build-board itself is unchanged; step 42 swaps the MCP registration.
**Decided:**
- `tick` is the one tool that writes, and only a step's box and status line, ported from build-board's `tick_plan` (`mcp/tick-plan.ts`). How that squares with H3 is under H3 in `RULES.md`.
- The ticked plan is written beside the old one and renamed into place, so a failed write never leaves half a plan and a link is never followed.
- A "Later" or "Parked" list is left out of `steps` and can't be ticked, as in build-board.
- One build-board slip fixed on the way: "not started" is replaced whole, where build-board left "current started".
**Left for later:**
- No commit counts or streak in `board`, and no hand-kept "tools" track: those come from git and build-board's own `tools.json`, which the hub doesn't read.
- build-board's `crew` tool didn't move; it wasn't part of this step.

## Review fixes: async project commands, safer tick (2026-12-09)

**Built:** A project's `asks` and `decide` commands now run in the background with their own process group, so a slow or hung project never holds up the hub, and a timeout stops everything the command started. The running hub reads each project's last answer while a new one is on its way; the widget's refresh, `hub:catch-up` and `hub:village-state` wait for a fresh answer first. The MCP server keeps one feed list, so `house_status` no longer runs every project's asks on each call. `tick` only takes a project's exact name, refuses a step it can't mark, keeps the plan's permissions and never writes outside the plans folder.
**Decided:**
- `commands.asks` and `commands.decide` are lists of words, like a wake command's (`["npm", "run", "-s", "hub:asks"]`).
- `decide` reads the owner's pick, `{id, choice, note}`, as one JSON line on its standard input, not as an argument: npm hands a script's arguments to a shell. approval-desk's own door is unchanged.
- A project command sees only PATH (with the hub's Node folder first), HOME, USER, LANG and TMPDIR.
- An ask is closed only when two clean answers in a row leave it out. One the hub closed that way comes back as a fresh waiting line when the project prints it again; one answered at the desk never does (H6).
- `waitingCount` counts Main Street's asks and results too, so it agrees with the desk.
- The widget's desk shows no buttons for a project that can't take answers from the hub, only the desk's plain note, which now says "project" instead of "house".
- A `tick` status line is only the one right under the step's head, before its first blank line or sub-heading, and needs its colon.
**Left for later:**
- A one-shot run (the widget's refresh) starts fresh each time, so it never sees two answers in a row: an ask the project drops is closed by the running web hub, or stays until it is answered at the desk.

## Step 48: cut the demo village (2026-12-10)

**Built:** The scripted demo village is gone: approval-desk's house and its door, every scripted agent, walker, ask and news line, the demo player and the DEMO tag, from the web hub, the widget and the MCP tools. The village shows only real activity, from each house's own commands and the build-board crew file. With nothing going on, a small wooden "all quiet" sign stands by the desk.
**Decided:**
- H10 now reads "only real activity". The feed keeps its `demo` field so old lines still parse, but the checker refuses `demo: true`, and the store never reads back a demo line an older hub left in its record.
- Silence no longer darkens a house. After an hour with no news nobody is shown home, and the house stays lit as a house with a project. Only a feed the hub can't read goes dark with the "no news" note (H9).
- approval-desk's lot is a house for sale again, first in the list, so `house:add` fills it first.
- The lab's invented inside (`/lab/inside`) is gone: it showed made-up agents in the app.
- The manager's round and the owner at his desk stay as the village's life; neither claims any news.
- Tests make up their lines in fixtures only. The browser tests' hubs start from an invented boxcutter written into their own record (`e2e/fixture-village.ts`). No house in it can take answers, so a door taking or refusing one is checked in Vitest with an invented door, not in the browser.
**Left for later:**
- The rooms (step 50) and the desk screen (step 51) stay for now; the desk shows only real asks.

## Step 49: the owner picks the houses (2026-12-10)

**Built:** The street is no longer a fixed list. In the widget, a "+" on the lot for sale opens a pixel list of project folders; one click moves that project in. Right-clicking a house offers "Move <project> out"; the houses after it each move up a lot. The pick lives in `street.json` next to the hub's record, so it survives a restart, and the web hub, the ledger, the MCP tools and the run buttons all read the same street. `npm run hub:houses -- move-in <folder>` / `move-out <project>` is the command the widget runs. It starts as agent-hub, boxcutter, big-bro-pager, demo-day and year-2029.
**Decided:**
- The starting street and the houses' looks stay in `config/houses.ts` (`startingStreet`, `houseLooks`); the owner's pick is the state file, never the repo. No home path is written in the repo: the "+" offers subfolders of `HUB_PROJECTS_FOLDERS`, else `HUB_PLANS_FOLDER`, else `~/Projects`.
- The list skips dot folders, anything named "scratch", plain files and group folders (a folder holding only folders); links into group folders count as the project.
- boxcutter keeps its workshop and the post office keeps its mailroom; every other house is the plain brick office with the green tick sign.
- The street holds the plaza's six lots, filled upper street first. A full street shows no "+" and refuses a move in until a house moves out. No second row: it would change the picture's size and every saved frame.
- The lot coming soon is gone; the first empty lot is the one for sale.
- Moving a house out only edits the state file: its folder, repo, record lines and chats stay as they were.
- The ledger shows exactly the street's houses, in street order.
- While big-bro-pager has its own house, its asks show there; the post office's pager lights only when it is off the street.
- `npm run house:add` is gone: moving in from the widget replaced it.
- Askers stand beside their house's right wall, then its left wall, never on any house or off the picture. Houses with the least room are served first, so every asking house shows at least one; the asks that don't fit wait with that house's last asker.
- A project's own printed asks come from its resident, "<project> agent" (e.g. "boxcutter agent"), not a generic "Claude".
**Left for later:**
- The web hub shows the street but can't change it.
- Moving out is mouse-only (right-click); there is no keyboard way yet.
- The rooms (step 50 removes them) still use the starting street.

## Step 50: click a house, talk to its Claude (2026-12-10)

**Built:** The rooms are gone (the interiors code, its tests and screenshots). In the widget's close look, clicking a house opens a pixel chat box beside it: the project's plan on top (steps done of the total, the current step, the next three), then the conversation, then a plain text field. Enter sends, Esc closes and gives the focus back to the house. Each send runs `scripts/hub/house-chat.ts`, which starts `claude -p --output-format stream-json` in the project's folder with no shell, detached (`scripts/hub/carry-chat.mjs`), and returns at once; the box asks for the reply every half second while it streams, and the house lights a window for its Claude meanwhile. "Open the full view" opens Terminal with `claude --resume <session>` in the folder. On the web hub, clicking a house shows its plan card, with "Chat lives in the widget."
**Decided:**
- One session per house, its id in the hub's own `data/chats/sessions.json`, kept when the house moves out and back in. The first message uses `--session-id`, later ones `--resume`, decided by whether Claude Code's own session file exists.
- History is read only from Claude Code's own session file (`~/.claude/projects/<folder>/<session>.jsonl`, or under CLAUDE_CONFIG_DIR). While a reply streams, the box shows the history from before the message, the message, and the stream so far; a reply the session never saved (stopped early) still shows, with a note.
- The rule per house is `chat` in `config/houses.ts`, defaulting to `defaultChatRule`: Read/Edit/Write inside the folder, Grep, Glob, read-only git, `npm test`; push, rm, curl, wget and the web refused. `--permission-mode default` is passed so a looser default in the owner's settings never applies. The owner's own allow rules in their Claude settings still add to it: the hub can't switch those off without also dropping the owner's other settings.
- Anything refused shows "Claude wasn't allowed to do that from here. Open the full view for that."
- claude sees only PATH, HOME, USER, LANG, TMPDIR and CLAUDE_CONFIG_DIR: never an API key, so it uses the owner's plan. `~/.local/bin` is added to PATH because Übersicht runs without the owner's shell setup.
- One reply per house at a time: a second send is refused. Closing the box (or the close look) stops a running reply with a process-group kill; a reply is stopped after 10 minutes.
- The message travels base64-encoded as one argument, so neither the shell nor npm reads it. Messages over 4000 letters are refused.
- The chat logic lives in `scripts/hub/`, like the run button: the hub's own `lib/` code still never starts a process or reaches for an AI service (H11).
- The box opens on the side away from the house, 42% of the picture wide, so the owner sees the house working.
- Tests use a fake `claude` (`tests/hub/fake-claude.mjs`); nothing here was run against the real CLI.
**Left for later:**
- Opening the conversation in the Claude app is untested and not built: the full view is Terminal only.
- The streamed stream-json shapes and the session file format are Claude Code's own; they were written from its documented output, not checked against the real CLI in this step.
- README's tour and demo still need step 52's rewrite.

## Step 42: agent-hub owns the crew (2026-12-10)

**Built:** build-board's crew hook now lives in the hub as `scripts/hub/crew-hook.mjs`, writing `data/crew.json` (or `HUB_CREW_FILE`), which is also where the village now looks by default. The MCP server gained build-board's last tool, `crew`. With `board`, `steps` and `tick` already moved in step 45, build-board has nothing left the hub needs.
**Decided:**
- Same rules, same file shape as build-board's `crew-hook.py`, so the village's crew reader didn't change: crew is anyone with a file in `~/.claude/agents/`, the project is the git common dir's parent (the repo, not the worktree), and since a stopped agent sends no SubagentStop, every write sweeps the open runs (interrupted transcript: failed "stopped"; `finished` in meta.json: done or failed; silent 3 hours: failed "lost").
- Stuck is still worked out when read (transcript quiet 15 minutes), never written, as in build-board. The `crew` tool shows it; the village only sees stuck if a file says so.
- Plain Node with no TypeScript loader and no dependencies: the hook runs on every subagent start in every session. It always exits 0 and prints nothing.
- Node has no `flock`, so the lock is a `crew.json.lock` file created with O_EXCL; one left by a hook that died is broken after 10 seconds, and a hook gives up after waiting 5. Writes go to a temp file renamed into place.
- `crew` sweeps before it answers, as build-board's did: the one write it makes is closing runs that ended without a stop, in the hub's own data folder.
- The default crew path is relative to the hub's folder, like `data/hub.sqlite`; the hook works its default out from its own location, so it writes the same file wherever a session runs.
- `lib/feed/translators/build-board-crew.ts` and the crew feed's name ("build-board crew list") keep their names: the name is stored on every crew line in the record, and renaming the file would touch work in progress elsewhere. `CREW_FILE_IN_HOME` became `CREW_FILE_DEFAULT`.
**Left for later:**
- The owner points `~/.claude/settings.json` and the MCP entry at the hub (README, "Hooking it up"); until then build-board's hook keeps writing its own file, which the hub no longer reads by default.
- Removing the build-board widget from Übersicht is the owner's call.

## Step 54: the house chat talks to the crew (2026-12-10)

**Built:** Each chat message goes to one crew agent instead of a plain Claude. `scripts/hub/crew.ts` reads the crew from the agent files in Claude Code's agents folder (`<claudeHome>/agents`, so CLAUDE_CONFIG_DIR moves it for tests), picks who answers, and the reply runs as `claude -p --agent <name>` in the project's folder. The widget signs each reply "<Name> · <role>" (the owner's are "You") and the header reads "<house> crew"; the house's button reads "Talk to <house>'s crew".
**Decided:**
- Routing, cheapest first: an agent named at the start of the message (name, display name or nickname, after an optional "send", "ask", "hey" or "@"), or named further in by a name of three letters or more, so "plan C" never calls Carmina. Then a match against the descriptions: each word's root counts more the fewer descriptions share it, a word in more than half counts for nothing, and a word that matches the agent's role ("build" for builder) counts most. A tie or no match asks Haiku once (`--model haiku`, no tools, no MCP servers, no session saved, 30-second limit) for a name. Haiku answering no name, or failing, falls back to hexx, the builder.
- Display name, nickname and role come from how each description opens ("C (Carmina), the Tester.", "Big Bro, Chief of Staff."); a description in another shape is shown by its capitalized name with the role "crew". Nothing about the crew is hardcoded except the builder as the default.
- `sessions.json` now keys a session by house, then agent. A house's one pre-crew session is left in the file but no agent continues it.
- The chat box shows every agent's session in the house woven into one conversation, by each turn's timestamp in Claude Code's own session files.
- "Open the full view" opens the session of the agent who answered last, or the builder's before anyone has.
- No agent files at all refuses the send with where it looked, rather than falling back to a plain Claude.
- The house's rule (`config/houses.ts`) still applies to every agent, on top of the agent's own tools.
- The cut-off "Next:" line and the white, narrow text box were the widget as installed before step 53's panel, which already wraps the plan lines and draws the text box dark across the row; this step adds `appearance: none` to the text box and an e2e check of both, with a long next-step name.
- The village still shows the chat's worker as "Claude" while a reply runs (`CHAT_AGENT`); naming the answering agent there means changing the float's working signal, left out of this step.
**Left for later:**
- The Haiku pick and `--agent` were run only against the fake `claude`, not the real CLI.
- The installed widget needs a reinstall (`npm run widget:install`) to show any of this.

## Step 55: crew chat that can actually work (2026-12-10)

**Built:** Approvals in the chat panel. The chat's claude runs with `--permission-mode manual` (the CLI's plain asking mode; it now lists manual where default was), `--mcp-config` holding only the hub's own server (`mcp/server.ts`), and `--permission-prompt-tool mcp__agent-hub-chat__permission_prompt`. Claude Code calls that tool whenever something would need a yes; the tool writes the request into the house's chat notes (`<house>.approvals/<id>.json`), waits for the owner, and answers `{behavior: "allow", updatedInput}` or `{behavior: "deny", message}`, the shape the CLI checks. The panel shows "Jig wants to read PLAN.md" with Allow and Deny; a click runs `hub:chat answer <project> <id> allow|deny` through the widget's door. Also: one shared thread per house, routing with no model call, replies that survive closing the panel, a Stop button, and the answering crew member as the house's worker.
**Decided:**
- Nothing is allowed that wasn't before: no looser mode, the allow-list unchanged, and the tool never answers by itself. No answer in 5 minutes is a deny. An answer counts only for a request still waiting in the reply that is running now; a stopped reply's requests are cleared at the next send.
- The chat's server is named "agent-hub-chat" in its MCP config, not "agent-hub": the owner's user settings already register the hub's server as "agent-hub", without the setting that turns the permission tool on. Started that way (HUB_CHAT_APPROVALS set) the server offers only the permission tool and reads no feeds; the everyday server's tools are unchanged, and it never offers this one.
- MCP tool calls may now answer later (a `WaitingTool`); the server writes the reply when it comes, and exits when claude goes away with a request still waiting.
- The shared thread is the house's last 12 turns, each cut to 800 letters, passed with `--append-system-prompt`. `--system-prompt-snapshot off` goes with it, because the CLI otherwise records the first system prompt of a session and resends it unchanged, so a later thread would never arrive.
- Routing is name, then keywords, then Hexx. The Haiku pick is gone, so the send itself returns who is on it and the panel says "<Name> is on it..." at once.
- Esc and × only hide the panel. The widget keeps asking for a hidden house's reply until it ends, so its crew member stays at work; opening a different house stops following the first (its reply still runs, and reopening shows it).
- The house's worker during a reply is the answering agent by its file name ("hexx"), so the crew member walks from their cottage as for any crew work. `CHAT_AGENT` ("Claude") is gone.
- The fake `claude` drives the real MCP server through `--mcp-config` and `--permission-prompt-tool` and checks the answer's shape, so the approval path is tested end to end without a real approval.
**Left for later:**
- The real CLI with these flags, and the real home-folder check going through the panel, are for the owner to try; only the fake `claude` has run them.
- The installed widget needs a reinstall (`npm run widget:install`) to show any of this.

## Step 56: reach the hub fast, fewer surprises (2026-12-10)

**Built:** `npm run hub:show` (`scripts/hub/show.ts`, logic in `show-hub.ts`) leaves `show-request.json` next to the hub's record (`lib/hub/show-request.ts`), asks Übersicht by AppleScript to refresh only the agent-hub widget, then runs Mission Control's Show Desktop. The widget's refresh takes the request (deleting it) and answers with `closeLook: true`; float.js opens the close look on that new output. Right-clicking a house now asks "Move boxcutter out?" with Move out / Keep. The × and ↻ handles show their words in a pixel label under them on hover or keyboard focus.
**Decided:**
- Show Desktop is `Mission Control 1`, the same thing F11 and the hot corner do. It needs no permission. Apple doesn't document the argument, but it has worked since OS X 10.7. Shortcuts' own "Hide All Apps" action is the documented fallback if it ever stops; it doesn't toggle back.
- The AppleScript refresh only runs while Übersicht is running, so a press never starts it. macOS asks once whether Shortcuts (or Terminal) may control Übersicht. Denied or failed, the request still stands and the next 20 s poll opens the close look.
- A request counts for 60 seconds, so a press while Übersicht was closed doesn't zoom the widget whenever it next starts. It uses wall-clock time even in a frozen hub.
- The widget zooms only on new output carrying `closeLook`, so the same result handed over again doesn't undo the owner's Esc.
- A confirm instead of an undo toast: the move-out was already a little menu in the pixel box, and a question there keeps the look. Keep has focus, so Enter right away keeps the house.
- The handle labels sit under the handle, held at one screen size whatever the island's scale. The `title` attributes are gone so the browser's own tooltip doesn't show over them. In the close look the × keeps focus, so its label stays up while it has it.
**Left for later:**
- Mission Control's Show Desktop and the AppleScript refresh were not run on the real screen; the tests hand in a fake runner. The owner sets up the Shortcut and tries the key.
- The installed widget needs a reinstall (`npm run widget:install`) to show any of this.

## Step 57: the web hub is cut (2026-12-10)

**Built:** the owner said "Cut it fully" about the localhost:4040 web page. Gone: `app/` (the plaza page, the build board, the lab and the four API routes), `next.config.ts`, the `hub`, `build` and `screenshots` scripts, Next.js, React and their types, the Playwright specs that drove the page with their snapshots and helpers, `scripts/screenshots/`, and the page's own pieces in `lib/` (the React plaza screen, ask dialog and plans panel, the plaza's keyboard controls and summary, the fetchers that asked the routes, the server-process hub `runningHub`, the events reader, the desk's HTTP request reader). The plans reader the commands and MCP tools share moved from `app/api/clipboard/plans-on-disk.ts` to `lib/hub/plans-on-disk.ts`.
**Decided:**
- The widget package no longer reads `next.config.ts` for settings to build in; it only refuses code that uses `process`, which it did already.
- The widget test that compared the package's picture with the web page's pixel for pixel went with the page. The widget's own preview and chat pictures, and its snapshot tests, still guard the look.
- `npm run e2e` starts no server now: the widget test serves the widget's files itself.
- The README's pictures are the widget's (`widget-preview.png`, `widget-chat.png`); the plaza, ask dialog and build board pictures came from the page and are gone.
- `tsconfig.json` names Node's types itself, which Next.js's generated file used to bring in.
**Left for later:**
- The feeds' timer (`startRealFeeds` with a running timer, `everyInterval`) only ever ran in the web hub; the catch-up command asks once. It is kept, small and tested, in case a long-running hub comes back.

## Step 58: quiet chat sounds (2026-12-10)

**Built:** the owner asked for "very discreet early day AIM sounds". `widget/sounds.js` makes three original sounds with the Web Audio API, no sound files: a short rising blip on send (about 120ms), a two-note chime a fifth apart when a reply lands (sine plus a quiet triangle, about 300ms), and two low taps when a new approval is waiting. A pixel speaker button in the chat's header mutes them ("Sounds on" / "Sounds off"), kept in localStorage.
**Decided:**
- Everything goes through one gain at 0.07, and every note ramps its gain up and down, so nothing clicks or startles.
- The AudioContext is made on the owner's first press or key in the panel and resumed there: WebKit keeps audio silent until a gesture.
- Only changes make a sound. The first answer after the panel opens sets the baseline, so opening, reopening and loading the widget are silent. A reply counts when it has finished, not while it streams; an approval counts once per id.
- A reply that finishes while the panel is hidden still chimes: the box is still following that house.
- Muted, the box still notes what it has seen, so unmuting doesn't play a backlog.
- At most one chime and one knock per answer, even if two replies land between polls.
**Left for later:**
- A reply cut short by Stop also chimes, since it ends like any other.

## Step 59: louder, adjustable sounds; panel fixes (2026-12-10)

**Built:** the owner found step 58's sounds too quiet: "make them louder and adjustable". The header's speaker button ("Sound volume") now opens a pixel-style slider under the header, 0 to 100% in steps of 10, kept in localStorage; each change plays the reply chime once at the new level. The speaker is drawn with CSS box-shadow squares instead of an inline SVG, and the plan lines in the header wrap to two lines at most, then clip, with the whole line in their title.
**Decided:**
- Volume to gain is squared (50% plays 0.25, 10% plays 0.01), since ears hear loudness that way. The default is 50%, so a sound peaks about 0.25, against step 58's 0.07. Together the notes stay under 1, so 100% doesn't clip.
- Clicks: gain changes glide (`setTargetAtTime`, 15ms) instead of jumping, and the approval knock's attack went from 4ms to 6ms now that it is louder.
- The preview plays on the slider's `change`, which comes once when a drag lets go and once per arrow key, so a drag doesn't chime at every step.
- Step 58's "off" becomes volume 0 the first time the volume is read; the old key is removed either way.
- The glyph shows one wave up to 50%, two above, and a cross at 0. In Übersicht the SVG speaker showed as an empty button. The cause couldn't be checked from here (the tests run Chromium, not Übersicht's WebKit); CSS squares in the text colour need no font, character or SVG support.
- Esc closes the volume slider first, then the chat.
- The "…" the owner saw is not made by the code: neither the plan reader nor the panel shortens a line, and the test plan's long step shows whole in Chromium. It was most likely an installed widget from before a reinstall. The two-line limit clips with no "…".
**Left for later:**
- The glyph, the slider and the new loudness in the real Übersicht widget are for the owner to check after the reinstall.

## Step 60a: routing and alerts (2026-12-10)

**Built:** from a study of the owner's past requests and a real chat that went wrong. A message that names nobody stays with whoever answered last in the house; phone, tunnel, server, restart, deploy and link go to Hexx; "test" alone can't move a follow-up. The shared thread is framed so the answering agent knows the new message is theirs. A screenshot can be pasted or dropped into the chat box: it is kept in the hub's chat notes, the agent gets its path and may read it without asking, and the owner's turn shows a thumbnail. A reply's end and an approval's wait post a macOS notice. A plain push now asks the owner in the panel; a force push is still refused.
**Decided:**
- Routing order, all instant, no model: named, then Hexx's job words (or a screenshot with "bug", "broken", "error" and the like), then Sora for a screenshot with no words, then a clear description match, then whoever answered last, then a match that only "test" made, then Hexx. A match counts as clear only when it still wins with "test" left out, so "is this plan any good" still goes to Jig after Hexx, but "now test it" stays with Hexx.
- "No response requested.": the args and prompt were checked with the fake claude. The current message was never repeated in the thread. The likely cause is step 55's framing: it told every agent "each message goes to whichever crew member it is for", so a follow-up to C's reply that was routed to Hexx read as meant for C. The thread now starts "Earlier in this house's chat… all of it already answered", and ends by naming the answering agent as the one to answer the new message, even when it follows up on someone else. A test locks in the exact text. The real model's reply can't be replayed with a fake, so the owner's next follow-up is the real check.
- Screenshots reach the hub in base64 pieces of 600,000 letters, because a shell command carries only about 1 MB. They are capped at 5 MB, must be PNG or JPG (checked by the file's first bytes, not its name), and are kept as `data/chats/<house>.images/<id>.png|jpg`. The reply's extra allowed tool is written `Read(//<absolute folder>/**)`: Claude Code reads a rule with one leading "/" as relative to the settings file, and "//" as a path from the disk's root. Ids come from `crypto.getRandomValues`, since `randomUUID` needs a secure page.
- Notices run `/usr/bin/osascript -e 'display notification …'` with no shell, from the carrier when a reply ends (none when the owner pressed Stop) and from the permission tool when a request is written. `HUB_NOTIFIER` points the hub at a fake or turns notices off with ""; the tests and e2e never post a real one.
**Left for later:**
- Whether macOS shows the osascript notices from the widget's processes (it may ask once to allow notifications) is for the owner to check.
- 60b: the one-tap buttons, phone link and status strip.

## Step 60b: buttons and status (2026-12-11)

**Built:** a row of one-tap buttons above the chat box (Next step, What's left, Commit + push, Phone link, and Resume), Simplify / Elaborate under each finished reply, a status strip under the header, and a tunnel link from a reply pinned at the top of the chat with a QR code and an ×.
**Decided:**
- The buttons send fixed messages through the normal send, each opening with "Hexx," so the routing picks him by name. Their wording lives in `lib/village/chat`, and the owner's turn shows the button's words, not the whole message. Resume sends "<agent>, pick up where you left off." to whoever gave the last reply; the chips send "<agent>, say that again, simpler." / "<agent>, go deeper on that." to the agent who signed that reply.
- Buttons and chips are disabled while a reply runs. Resume shows only when the last reply was stopped, timed out, or ended on an error (a usage limit ends as an error). A refused request doesn't offer Resume: the owner said no.
- Commit + push points at the commit rules in the owner's CLAUDE.md (one commit per step, short step-named message, the usual author, no Co-Authored-By or AI trailer) instead of writing the author's handle into this repo. Git commit and push stay off the allow-list, so both go through the owner's Allow.
- The strip comes from `hub:chat read`, no model: "Step N · <git> · <server>". Git is `git status --porcelain=v1 -b`: "pushed", "N to push", "N changed", "not pushed yet" with no upstream, "no git" outside a repo. The server is the lowest port a listening process whose working folder is inside the house's folder holds (two `lsof` calls). Git and the server are kept in `data/chats/<house>.status.json` for 15 seconds, or until the chat moves on (a reply starts, ends, or a turn is added), so the half-second asking runs git and lsof about once in 15 seconds.
- A link is a tunnel link when its host ends in trycloudflare.com, ts.net, ngrok-free.app, ngrok.app, ngrok.io, loca.lt, lhr.life or serveo.net, over https. Only finished replies are read, so half a link never pins. It is kept in `data/chats/<house>.pinned.json`; the × hides it until a different link comes.
- The QR encoder (`widget/qr.js`) is written for the hub rather than vendored: byte mode, level M, versions 1 to 10 (213 bytes). It was checked module for module against the `qrcode` npm package (MIT) at every mask, for six texts from 2 to 210 bytes (versions 1 to 10); the test keeps one of those as a known vector, and the e2e test reads the drawn canvas back against the encoder. Drawn on a canvas, since Übersicht showed inline SVG as empty.
**Left for later:**
- Scanning the QR with the owner's real phone, and the buttons in the real Übersicht widget, are for the owner to check after the reinstall.

## Step 60c: chat sounds through afplay (2026-12-11)

**Built:** the owner heard no chat sounds at all in the real Übersicht widget, though they played in the Chromium tests. The sounds are now WAV files in `widget/sounds/` (send, reply, approval; 16-bit mono, 44.1kHz, 0.9 peak, under 30KB each), rendered from the same note recipes by `scripts/hub/make-sounds.ts`, and the chat plays them with macOS's `afplay` through the same `run()` it uses for `hub:chat`.
**Decided:**
- Native over Web Audio: Übersicht's WKWebView can't be inspected from here, and its Web Audio and gesture rules are unreliable, so a fix that still depended on them couldn't be checked. afplay runs outside the web view and was checked on this Mac. `unlock()` is now a no-op.
- The widget links `lib/sounds` to the repo's folder, and index.jsx hands the chat the full path through `lib/fresh-*/sounds`, since afplay reads the file from the shell, not over the widget's URL.
- Volume to `-v` is a 1.5 power, not squared: squared left 50% at 0.25, too quiet. 50% is `-v 0.35`, 100% is `-v 1` (the files as made, so no clipping); 0 runs no command. The command goes to the background with its output dropped, so `run()` returns at once.
**Left for later:**
- Hearing them in the real Übersicht widget is for the owner to check after the reinstall.

## Step 60d: the Parallel button (2026-12-11)

**Built:** a Parallel button in the chat's quick row. It asks once in the panel, in the approvals' look ("Run parallel on <house>? Builds every step left, pushes each wave." with Run / Cancel, Cancel focused), then `hub:chat parallel <house>` sends "/parallel" to Hexx. The owner's turn shows "Parallel". While it runs, the strip says "parallel · N working".
**Decided:**
- "/parallel" is sent as is. A dry run of the installed claude (2.1.332) against a local stand-in for the API, so no model call, showed `claude -p --agent hexx ... -- /parallel` expands the owner's `~/.claude/commands/parallel.md` into the prompt. It is a command, not a skill; the Skill tool is allowed anyway, since newer claude versions run commands through it.
- The run's extra allowances are added to that one reply's `--allowedTools`, like the screenshot rule: `Task` (this claude's name for subagents) and `Agent` (newer ones), `Skill`, and git worktree, checkout, switch, branch, merge, add, commit, rev-parse, `remote -v` and ls-remote. `git push` is not listed, so each wave's push goes to the owner's Allow; the house rule still refuses the force forms. `git branch -d/-D/--delete` is refused for the run, since deleting branches is the owner's call. The mode stays "manual".
- Only the hub's `parallel` command gets these. A typed "/parallel" goes through the normal send with the normal rule, and its pushes and merges ask.
- The run gets 3 hours instead of 10 minutes; there is no turn cap on a house reply. Stop still kills the whole process group, subagents and their git included. An approval nobody answers in 5 minutes is a no, and /parallel logs a failed push and keeps going.
- The strip's N is the crew file's open runs marked working whose folder is in the house (worktrees under it count), each copy counted, so three Hexx workers read "3". The village itself still shows one Hexx resident for several copies in one house (the crew translator merges them on purpose).
- Claude Code's agent worktrees land in `<house>/.claude/worktrees/<name>`, inside the folder, so the house's `Edit(./**)` and `Write(./**)` cover them by path.
- The CLI saves a slash command as a `<command-name>/parallel</command-name>` marker; the chat reads that one marker back as the owner's turn.
**Left for later:**
- A real Parallel run from the panel is for the owner to try. Unchecked until then: whether a subagent's permission asks reach the panel through the hub's permission tool, and whether Claude Code's own guard on `.claude/` files asks before edits inside `.claude/worktrees`.
- Showing several copies of one agent as several residents in the village would change the crew translator and the village; not done here.

## Step 60e: Parallel as the main thread, plan basics, chat polish (2026-12-11)

**Built:** the Parallel reply now runs with no `--agent`, as the main thread, so the owner's /parallel can spawn Hexx copies itself; it is signed "Crew · parallel". Every reply gets the house's plan basics in its appended context. An approval waits 15 minutes instead of 5. Agent replies show **bold**, `code` and "- " bullets, and Simplify / Elaborate show only under the latest finished reply.
**Decided:**
- Hexx's own agent file forbids spawning and has no Task tool, so `--agent hexx` could never run /parallel. The run keeps all of step 60d's run-scoped rules (allowances, refusals, 3-hour clock, "manual" mode).
- The run has its own session, kept under the key `parallel` in `sessions.json`. Resuming Hexx's session without `--agent` would mix the main thread into his history; this way the next normal reply resumes Hexx's own session as Hexx, untouched. The full view of a Parallel run opens that session with no `--agent`. Resume is hidden after a stopped Parallel run: pressing Parallel again picks it up, while Resume would send it to one agent. The panel calls the run "Crew" and Hexx walks to the house, since his copies do the work.
- The trailing-dot home folder: the blocked Read was Claude Code's own path-safety check ("suspicious Windows path pattern": Windows drops a trailing dot from a folder name). A real `claude -p --model haiku` run (2.1.332) in a scratch house, with a permission tool that logged and denied, showed every Read of the house's PLAN.md reached the permission tool: by absolute path; by the relative `PLAN.md` (the CLI turns it into the absolute path before the check); and with an extra allow rule `Read(//<house>/**)` or the file's own absolute path. No allow rule covers it, and relative paths don't help, so (a) and (c) were not done. Glob in the same folder was not asked.
- So (b): `scripts/hub/plan-brief.ts` puts progress, up to 3 current steps with their Goal or Scope line, and the next step not done into the appended context, before the shared thread, at most 1500 letters, ending with "Read PLAN.md only when you need more than it says." Nothing about the check was loosened, and nothing answers an approval but the owner's click.
- A normal reply's clock is now 10 minutes plus a whole approval wait (25 minutes), so a request answered late isn't cut off by the reply's own timeout.
- The waiting notice and knock were checked on the real path: the hub's MCP server, started from a real reply config with the real osascript notifier, wrote the request and posted the notice (osascript exit 0); the installed widget's sounds folder has `approval.wav` and afplay plays it. Whether macOS shows osascript's notices depends on the Mac's notification setting for Script Editor.
- The markdown is read into plain parts by `replyLinesOf` in `widget/chat.js` and built with `textContent` into `strong`, `code` and bullet rows; no raw model text goes through innerHTML. Unclosed marks stay as typed.
**Left for later:**
- Reads, edits and writes inside a house still ask the owner on this Mac, the Parallel run's included, since every path has the dot. The real fix is a home folder name without a trailing dot; that is the owner's call.

## Step 107: approval-desk's house is a heart (2026-12-14)

**Built:** a fourth build, "heart": a red heart the size of every other house body, with an ink rim, the shared door in the shared place and two small windows in its lobes. approval-desk's looks use it, with the green tick sign, a rubber stamp and stamped papers. A picture of the village with it is in `docs/screenshots/runs/2026-12-14-step-107-heart-house.png`.
**Decided:**
- A build is now one of two shapes, "roof over wall" or "heart"; the three old builds paint exactly as before. The heart is the classic heart curve, cut off flat at the ground so the door has wall around it.
- The first render read as an apple: a sign hangs over the top five rows of any body and hid the lobes. The heart now starts under the sign and its dip is cut deeper than the curve's own.
- The starting street is unchanged, so the heart shows once the owner moves approval-desk in.
- The crew-clock test: the Hexx copy could not read files in its side copy of the repo (the trailing-dot home folder again), so the main thread built the step itself.
**Left for later:**
- Two empty scratch files from the render (`tests/scratch-render.test.ts`, `scripts/hub/scratch-render-run.ts`) could not be deleted in an unwatched run; they are not committed and are safe to delete.

## Step 152: the crew's bodies (2026-12-20)

**Built:** all ten crew bodies, made on meshy.ai in Keani's Chrome and cleaned by Blender into `data/objects/agent-<name>.glb`. The stage already swapped a made body in for its sprite, so all ten now stand as 3D bodies on the phone and the Mac. A new e2e test (`e2e/versions/bodies.spec.ts`) checks every made body stands in its sprite's place.
**Decided:**
- Same settings as Sora's approved body for all nine: Image to 3D, Smart Topology, Triangle, 30000 polys, Meshy 7 texture at 2K, A-pose, Private. Meshy resets the poly count whenever a new picture is loaded, so it was set again for each one.
- Chrome's file upload refuses files inside the repo; copying the frame into the session's scratch folder first works, so Keani didn't have to drag anything in.
- The jobs were written straight in as "cleaning" with the raw file in place, so the builder only ran Blender and never called Meshy's paid API.
- The live hub reads `data/` from the repo, so the bodies showed live without a redeploy. The live page is behind the Face ID lock, so the simulator check ran on a throwaway local hub with the same bodies.
**Then fixed (same day):**
- The bodies were frozen in A-pose, since the sprites' idle and turn-to-face moves skipped them. A body has no rig, so it now moves as one piece: it breathes, sways and looks round when idle, and turns to the front with a small hop when tapped. Reduced motion holds it still, facing front.
- Name tags piled up in the top-left corner while the hub was locked or not paired. The phone's row fit took the bottom of an empty project list, which made every position broken, so the tags fell back to the corner. With no projects the crew's own names are now the bottom; a tag is also hidden until the stage first places it.
**Left for later:**
- `crew.spec`'s Hall test still expects no tabs in the Hall, but Step 172 added the front desk's two tabs; that test needs updating.

## Step 163: the Hall as a round table, dropped (2026-12-20)

**Built:** nothing.
**Decided:**
- Step 167 already moved the crew's meeting place from a table in the ring to the Hall building, with the crew gathered round it, so a round table in the middle no longer fits the stage. Keani said skip it; 163 is marked done as replaced by 167.
**Left for later:**
- Keani picked 162 as the current step and went through the crew cards here instead of editing the file: eight kept, Big Bro drops the nicknames, and Sora gets good at every style, learning Keani's taste as it goes rather than from one fixed list.

## Step 162: the Hall is the real crew (2026-12-21)

**Built:**
- Each crew member's card (who they are, how they sound, quirks, getting better at) now lives in their own agent file, in a block the hub can redraw in place. `npm run hub:crew-cards` puts the cards from docs/crew-personalities-draft.md there.
- The Hall reads each member's own card, the rules they've proven at School and Keani's newest notes to them, fresh on every message. The old shared "plain words, like texting friends" line is gone; the room keeps only its format and safety rules, plus "never give one member another's way of talking".
- Under every crew line in the Hall: a 👍 and a "That's off" (with an optional note). Either goes to that member's training the same way an approval-card note does.
- Each card's "Getting better at" becomes a standing "my own growth" goal on that member's School whiteboard.

**Decided:**
- One AI run per Hall message stays, steered by each member's own file, instead of a separate run per member. Separate runs would roughly triple the cost and wait for every message; the per-member steering gets the real voices without that.
- The growth goal from the card is marked as coming from the card, so redrawing a card updates that one goal and never touches the goals a member set for themselves. The first try matched on the goal's kind and overwrote members' own growth goals; it was caught right away, every whiteboard was put back from a backup, and a test now guards it.
- When the Hall opens, it stays on the newest line until the sheet finishes growing, so the newest line's buttons are on screen.

**Left for later:**
- No step is marked current; 170 is Keani's call on timing.

## Step 170: the crew chooses its own moves (2026-12-21)

**Built:**
- Step 170 was split (Keani: "i like this split"). 170 is choosing moves. The end-of-window review that rewrites each sheet is now step 173, and its name is Keani's call when it starts.
- On every clock tick, each crew member gets a menu: only the moves the clock could start right then. Hexx builds a project with a step ready; C, Jig, Mello and Sora run an improvement round; Benjamin runs the money crew; Big Bro does email; Mars does outreach; everyone can study or carry on. Their needs are worked out in code from how long it's been since their own last move of that kind. Their wants are their open goals, with the card's growth goal first, and their worries are Keani's newest notes to them. Their card is the sheet.
- Only members whose sheet changed get asked, all together in one Claude run on Keani's plan (haiku, no tools, no saved session). It picks 1 to 3 moves each, with a reason in their own voice. Everyone else has a quiet tick and costs nothing.
- Picks queue in `data/crew-moves/`. The clock runs the oldest one still on the menu as a normal job, after its fixed duties. A pick that isn't on the member's menu, that left the menu, that couldn't start, or that waited over 6 hours is turned down and logged.
- Crew school can now study one named member (`--member`), so "study" is that member's own turn.
- The Jobs tab opens with "Moves today": each pick, its reason, whether it ran, is waiting or was turned down, and a line like "5 quiet ticks, no Claude used · picked with Claude 2 times".

**Decided:**
- The clock stays the world. Its fixed duties (pulse, problem reports, the daily school slot, outreach slots, role check, report day, retention) still come first, and the menu only ever holds jobs the clock could already start, so no pick can get around budget, approvals, push rules or frozen projects. If choosing breaks, the clock carries on in its old order.
- Needs are bucketed (low under 3 hours, some under 9, high after), so a member's sheet only "changes" a few times a day. That keeps most ticks quiet. A need with nothing on the menu to scratch it stays low, so it can't keep waking that member.
- Everyone's first pick queues before anyone's second, so one member's extras never hold up another's top choice.
- On screen it's "Claude", never "model" or "API", because these are Claude runs on Keani's plan (Keani asked).
- A dry run on the real crew: one Claude run in about 7 seconds picked moves for all 10, each in character. Some reasons still echo the need wording; the prompt now asks it not to.

**Asking why (added 2026-12-21, Keani: "i can ask like..why u learning dat?"):** each move in Jobs has an "Ask why" button that opens Talk with the question typed in, sent to the Hall. The Hall's prompt now carries each member's picks and reasons for today, so they answer from what really happened (H10) and never invent a move.

**Left for later:**
- 170's "done when" needs one real day of moves, which needs the crew clock on.
- Big Bro's only move today is study, because the hub has no `crew:email` script right now.

## Step 174: Study now (2026-12-21)

**Built:** a "Send <name> to class" button at the top of each member's School tab. A tap starts `crew:school --member <name>` from the phone hub.

**Decided:**
- The tap writes the run into the clock's own state, the same way the clock records its jobs. So the next tick sees the crew busy and waits: one run at a time, no clash with the crew's own picks.
- It counts as that member's study: a Study pick of theirs that was waiting is marked done, and their "rusty" need resets. A tap with nothing waiting shows in Moves today as "You sent them to class."
- Capped at 3 taps a day. Each one is a Claude run on Keani's plan, and the line under the button says so.
- Greyed out, with the reason, when they're on a job, anything else is running, the crew is resting, or the taps are used up.

**Left for later:** the clock reads the moves file at the start of a tick and saves it at the end (about 10 seconds when it asks Claude). A tap that lands inside that window loses its move line, though the run itself still happens.


## Step 175: The chat comes alive (2026-12-21)

**Built:** the crew chat (a member's Talk tab and the Hall) now moves like the Jack chat on boxcutter's site, in the hub's own glass and warm glow. Your line rises out of the reply box the moment you send. The member shows three dots, embers pulse over their head, and a spark runs quickly along the wire. Their reply writes itself out word by word. Older lines sink back smaller and softer, and a tap brings one forward. Dashed wires with a running spark go from the member's head to their newest line and to yours.

**Decided:**
- Only new lines animate. Opening a chat doesn't replay its history.
- The newest line breathes a soft glow instead of floating, so the thumbs never move under a finger.
- The hub reads again every 4 seconds while a reply is on its way, for up to 3 minutes, so answers land in seconds instead of on the 30-second poll.
- Replies now show while you're typing: only the lines are redrawn, and the reply box is left alone.
- Talk keeps the reply box in view, and the lines scroll between the tabs and the box.
- The "What's off?" field is 16px, because iOS zooms the page in on anything smaller.
- Everything holds still under reduced motion.

## Step 176: One shared crew notebook (2026-12-21)

**Built:** one notebook the whole crew shares, in `data/crew-shared/`. Each lesson is a short text file that says who learned it, when, the topic, and whether Keani gave it a 👍 or called it off. A small SQLite index finds the few notes that fit a job. School runs, the Hall, house chats and improvement rounds now read the matching notes before they start. Lessons from school, from Keani's chats and from Hall reactions land in the notebook too. Any chat with the hub's server can search it with the new `crew_notes` tool. The notebook starts with the 43 lessons the crew already had.

**Decided:**
- The index is its own file, not a table in `hub.sqlite`. The hub's database refuses a newer shape, and the live phone copy runs pinned code, so a new table there would couple the two. The index can be rebuilt from the files at any time.
- The files win. Every search first catches the index up: new or changed files are read again, and deleted ones drop out.
- The index matches word stems, so "screens" finds "screen". When the index's shape changes, it rebuilds itself from the files.
- A note Keani liked edges ahead of an equal match. A note Keani called off still shows with that mark, since the why is part of the lesson.
- School leaves out the member's own notes (they're already on its shelf) and searches by its role.
- The same words from the same member are kept once.
- Every search a run makes is logged in `data/crew-shared/searches.jsonl`: who searched, the words, and which notes came back. Keani wants the notebook to grow and to search by meaning once word search gets messy. The log shows when that happens, and its real searches become the test set for step 177. Past 4 MB the older half is dropped.
- Crew moves don't read the notebook. They only pick from a menu, so lessons wouldn't change the pick.
- On Keani's OK, each `~/.claude/agents/<name>.md` got one line, just under its header, telling the member to check the notebook before a job: with `crew_notes` where the hub's server is on, or else by reading the notebook's files.

## Step 170, closed: tuned after the first real day (2026-12-21)

**Read:** about 14 hours of moves, 143 picks and 32 runs. Hexx built boxcutter three times, Benjamin ran money three times, Mars ran outreach twice and Carmina ran three improvement rounds. One round was turned down by the hub's budget check, not by Keani.

**Tuned:**
- Study took about two thirds of the runs, and "I'm rusty" was the reason in 54 picks. Study on the side of a member's real work now fills over days (some after 24 hours, high after 48) instead of 3 and 9 hours. The need is worded "learning something new", so the picks stop repeating "rusty". Maya and Neo, whose real work is study, keep the fast ladder.
- Sora and Mello got one turn each. Every time they picked again, their pick went to the back of the line. A pick made again now keeps its place.
- Outreach stopped three times when Notion refused a business category with a comma in it ("Piano tuning, repair and sales"). About 30 leads never landed. Select and status values now swap commas for " / " and stop at 100 letters.

## Private chats with each crew member (2026-12-22)

**Built:** talking to one person from their Talk tab is now a private chat, just Keani and them. Before, it went into the Hall with their name in front, so the whole crew's chat showed it. The box says "Message Sora". The Hall and a private chat can both be answering at once. Also in this round: chats lift above the iPhone keyboard, and a tap right after closing a panel works the first time.

**Decided:**
- Each private chat is its own Claude session, kept in `data/hall/private/<agent>/`. Nothing from it goes to the Hall's lines, topics or notes, the note the desktop picks up, or the shared crew notebook.
- What a member notes down in private goes only to their own notes. A 👍 or "That's off" there goes only to their own training.
- The member can read the Hall's latest topic, so Keani can bring it up in private. It doesn't work the other way.
- When a member is on a project job, Talk still shows that project's chat. "Ask why" on one of their moves opens the private chat.
- Lines already sent to someone through the Hall stay in the Hall.

## One place for training: the Classroom (2026-12-22)

**Built:** the School tab is gone. Tapping the Classroom shows the whole crew: each person's level, the goal they're closest to finishing, and who's in class right now. A tap on someone opens their goals, quizzes, old work vs new, dates and tests, with the button that sends them to class. A test waiting on Keani sits on top. Each person keeps Talk and Jobs.

**Decided:**
- One name for training, everywhere on screen: the Classroom. A "Lessons" tab next to it would have been the same thing twice.
- Tests are worded as a question, "Which answer is better?". Which answer had the training stays hidden until the pick.
- The panel keeps one height on every page, and the building stands above it. On a phone where the Classroom is only a name, the building comes up when it's opened.
- A report card whose day is still ahead now says "Next", not "Last".
- Sora's tests are judged as real 3D objects, not one still picture each. Swiping either one turns both, so they're always seen from the same side, lit like the stage. A tap makes one bigger. The picture stays as the stand-in while the object loads, and if it can't.
- One test waiting per person, instead of one for the whole crew. Hexx's waiting test no longer holds up Sora's.
- Sora's test runs, both of them, are asked for plain colours or picture textures. Colours made inside Blender don't carry over to the phone, so any that are left become their average.

## Steady panels, and room for the crew (2026-12-22)

**Built:** with the Hall open, the crew and their names stand between the top buttons and the chat, so no face is behind a button. A person's panel is the same height on Talk and Jobs, so they don't bounce when the tab changes.

**Decided:**
- On an upright phone the Hall's chat gives up a little height, only what one row of people and two lines of names need. Tablets and the Mac keep theirs.
- The space for whoever is up front is measured from the buttons, not guessed. On a phone with a notch the buttons sit lower.
- While the keyboard is up the crew hold their places behind the chat instead of climbing into the buttons.
- A person's panel matches the Classroom's height. The name, the tabs and the reply box stay put, and the rest scrolls.
- Opening Talk, or tapping its reply box, keeps the newest line in view. While typing, the thinking dots and wires stay hidden, since the chat covers the person they come from.
- A private chat stays up until you leave it, even if they start a job meanwhile. Which chat Talk shows is decided once, as it opens (or on the first read, if it opened before the crew loaded). Going to Jobs and back, or closing and reopening, opens the job's thread.

## Step 173: The debrief (2026-12-22)

**Built:** near the end of a 5-hour Claude window, everyone on the crew who did something in it looks back once. They read what they picked and what came of it, then tidy their own sheet. Keani reads it in that person's Jobs tab: what they said, each change with its words before and after, and a "Put it back" button. It's switched off until Keani turns it on.

**Decided:**
- Keani named it the debrief.
- Claude only suggests words. Code does the writing, and only in two spots: the "Getting better at" line and the rules being tried out. The rest of the sheet is compared letter for letter, and a rewrite that would touch it is thrown out whole.
- No new rules in a debrief, only shorter, merged or dropped ones. Classes are where new ones come from.
- A rule that has helped on a real job can be reworded but not dropped, since it's on its way to being proven. A merged rule keeps the name that has helped most, so its count carries on.
- Old words are never lost: dropped, merged and reworded rules go to an older file next to the notes, and a copy of the sheet is kept before each change.
- Putting one back keeps anything a class added since. Only the latest change can be put back.
- It may use what's left past the crew's usual share of a window, because that would reset anyway. It stops at 90% of the window or 80% of the week, since the weekly limit doesn't reset with the window.
- The small run that picks moves now reports how full the window is, so the clock has a fresher number to go by. The hub still can't see Keani's own use since the last report.
- The off switch is there because the crew clock runs from the working folder, so new code is live on its next tick.

**The first real one, and turning it on (2026-12-23):**
- Sora went first, alone, with Keani's OK. It took about 12 seconds. Nine of the eleven rules Sora was trying got shorter, none were dropped, and nothing else on the sheet changed. Some small details went with the extra words; the old ones are kept.
- It cost more than it should have: about 397,000 tokens, at most 4% of a window. Nearly all of that was the tools of every app connected to Claude, loaded for a run that only reads and writes words. Small runs (the debrief, and picking moves) now start with no connected apps, and what they send is about 98% smaller. Real jobs start another way and keep their apps.
- Keani then turned it on for the whole crew. The first round ran the same night: seven members in about 90 seconds. 87 rules became 81, all by merging. The window went from 61% to 63%, and that includes other chats running at the same time. The exact token count wasn't saved.
- Shortening lost one limit: Mars's rule for messaging strangers no longer said to never invent claims. It was put back by hand, and the debrief is now told to keep every limit ("never", "at most", "ask Keani first").
- One person can now be debriefed by hand while the crew's switch is off, so a trial never means turning everyone on.
- Rules from class were being cut off at 200 letters, mid-sentence. Class now asks for 160, and a longer one ends at its last whole sentence or phrase. The 13 already cut are left as they are.

**Left for later:** there's no switch for it in Settings yet.

## Step 178: Small fixes from the whole-app review (2026-12-23)

**Built:** the Hall says "No topic yet" when there isn't one. Projects says "On the stage". The hint at the bottom is brighter. Removing a project asks first. An open project no longer hides behind its own panel on a phone with a notch.

**Decided:**
- Remove asks in the same row ("Take boxcutter off the stage? Its files stay.") instead of offering an undo after. The project only leaves the stage, so one extra tap is enough.
- The overlap only showed on phones with a notch, because the notch pushes the buttons down and the panel didn't make room. A project's panel now keeps the same strip free as the Hall's. The test pretends to have a notch, which the old ones didn't.

- The pager row in Settings is cut (Keani's call). It had nothing to tap, and the hub hears nothing from the pager.

**Keani's answers, for what's next:**
- A project's room gets three lines: Now, Next and Last done.
- "Something's off" becomes a small button on the stage that opens a chat right there, with fixes that start at once and wait for Keani's yes before going on the phone (step 179).
- Claude usage shows as a small ring on the stage, not in Settings.

**Closed 2026-12-25:** Keani checked it on the phone.

## Step 179: Fix mode, and usage on the stage (2026-12-23)

**Built:** a small button in the stage's top left opens a chat for anything that looks off. The first line is saved and a fix starts at once on a separate copy. The chat then says what was wrong, shows before and after, and waits for Keani's yes. Next to it, a ring fills with Claude's 5-hour window, and a tap shows the week too. "Something's off" in Settings now opens the same chat. A project's room also got its three lines, Now, Next and Last done (the rest of step 178).

**Decided:**
- After the yes, the hub switches to the fixed version by itself. If the app doesn't answer within about 40 seconds, it goes back to the version before and the chat says so.
- The program that does the switch runs on its own, because the hub it restarts can't watch itself come back.
- A fix is made from the version the phone runs, not from half-finished work in the folder. After the yes it's also joined into the working branch when that's safe. It's never pushed.
- Installing a new version is refused when a fix already on the phone is missing from it, so an update can't quietly undo a fix.
- Fix runs may also use the browser tests, because that's how the before and after pictures get made. Only fix runs, and only while "Run the project's tests" is on in Settings.
- The phone buzzes once when a fix is ready for a yes, and once if it needs Keani.
- With no usage reading, the ring shows a dash. It never shows an empty ring as if nothing was used.

**Tried on a throwaway hub:** a good fix was on screen about 4 seconds after the yes. A fix that stopped the app from starting was taken back in under a minute.

**Not tried yet:** a fix made by the real Claude, and any of this on a real iPhone.

**Added 2026-12-24, after Keani's first real fix:** the chat went quiet while Hexx worked, and a "Hello?" got no answer. Now a bar fills as the fix moves through Looking, Building, Checking and Ready, with the minutes so far and Hexx's newest line under it. An added line says at once that it was heard and when Hexx reads it. With the chat closed, the stage says when a fix is ready.
- The bar moves only on what the run really did (H10): changing a file is Building, running a check after that is Checking. It never guesses from time, and it never goes back.
- Added lines still wait for the round to end. Hexx can't be interrupted halfway.
- That first fix gave the stage its sound: a quiet loop, taps and panel sounds, with a switch in Settings. It took two rounds. After Keani's yes the switch took about 7 seconds, and Keani heard it on their iPhone. The sound plays even when the phone is on silent, because otherwise a silenced phone hears nothing.

## A closer, warmer landing page (2026-12-22)

**Built:** the landing page fills the screen better. The Classroom and the Hall stand side by side in the middle, everything is bigger on a phone, the projects are bigger with their names tucked in close, and a soft light sits on the floor under a dusk blue sky.

**Decided:**
- The two buildings are centred as a pair, so the picture no longer leans left. A phone on its side keeps the Hall in the middle with the crew either side, since there's width there and no height.
- On a Mac the crew stands in one even curve in front of the buildings instead of loose groups.
- On a phone or tablet the two crew rows are spread so nobody's hands touch, even mid-sway. The crew is drawn a touch smaller for it, but the closer view still makes them bigger on a phone than before.
- An upright phone with more than three projects keeps its old layout: the Hall in the middle and the Classroom as a name under it.

**Left for later:** the crew's arms are held out to the sides. Arms down would let them stand closer and bigger, but it means changing every body. With eight projects on an upright phone, some project names still sit on the project in front of them, same as before this change.

## Step 180: The premium pass (2026-12-23)

**Built:** the stage has a dark polished floor with soft reflections, a little dust in the air, and light that follows the real time of day, with warmer windows at night. Four projects that were only a letter tile got an object of their own: a 90s pager, a robot arm on a workbench, an old warehouse with eyes in the dark, and a rubber stamp on its ink pad. The box, the safe and the clapperboard were rebuilt so their parts move. Open a project and its object is there to mess with, above the chat. The loading screen, the empty chats, the sheets and the door got the same care.

**Decided:**
- Play never sends, saves or starts anything. The stamp leaves a star, not a word like "approved", so it can't be mistaken for an answer to something waiting.
- The pager shows the real time and nothing else. It never shows a message, because that would look like real activity (H10).
- A finger on the object plays with it. A finger anywhere else still turns the stage or closes the panel. Each finger is followed on its own, so lifting one of two leaves the other playing.
- An open project's object fills the space above its panel, whatever its shape, and the panel sits a little lower on a tall phone to make that space bigger.
- On a phone with a full ring the projects stand wider apart so no name sits on another object. The crew and the Hall are drawn bigger there to make up for the camera standing further back.
- All seven objects are modelled in Blender with code (`scripts/blender/model-object.py`), so any of them can be changed and made again. No paid model maker was used.
- The crew's bodies are untouched.

**Checked:** at phone size it runs at 60 frames a second, the same as before. With the processor slowed four times and a finger swiping it stays around 57. The first load grew from about 23 to 25 MB, mostly the four new objects.

**Left for later:** how it feels in the hand, the little buzzes and the smoothness are not checked on a real iPhone yet.

## Step 177: The notebook is searched by meaning (2026-12-24)

**Built:** a run or a chat now finds the notes that mean the same thing, even when they share no words. Asking about "text too small to read at night" finds Sora's note on line length and contrast. A small model on the Mac turns every note into numbers that stand for its meaning, once, and does the same for each search.

**Decided:**
- Two small models were tried on 36 plain questions, each with one right note among 166. Word search put the right note first 4 times and in the top five 9 times. bge-small managed 13 and 23, and EmbeddingGemma 22 and 32. EmbeddingGemma won. I wrote the questions myself, so they show which is better, not a true score.
- Meaning decides, and shared words only nudge. For a search of one or two words the nudge is bigger, because rare words such as a name are where meaning is weakest. Keani's 👍 still lifts a note a little.
- A note too far from the question is left out, so a search about nothing in the notebook finds nothing.
- The model runs in a short program of its own and is gone from memory after each search. It takes about 500 MB while it runs.
- The phone hub answers everyone from one program, so it never waits for the model. It reads the message ahead on the side for about a second and a half (4 at most) and then sends it. On a voice call it skips that and goes by words.
- A private message's meaning is only ever held in memory. It isn't in the search log or the index.
- Without the model, or when it fails, the notebook goes by words like before.
- `npm run hub:notebook-model` downloads the model once and checks each file's fingerprint. That is the only time this uses the network. Searching never does, and it costs nothing.

**Not as good yet:** a search with a whole role description in it, the kind school runs use, gets mixed results: better for some members, worse for others. The nudge and the cut-off were set on the same 36 questions, so they may want another look once `searches.jsonl` has more real searches.

**Still open:** what else should be searchable this way: school diaries, chat history, the plans.

## Adding a Classroom test from the app (2026-12-24)

**Built:** "Add a test" sits under each person's tests in the Classroom. It opens one box, "What would you ask Sora?", and saving puts the test at the top of the list. A test added this way can be removed again.

**Decided:**
- Saving never starts anything. A test runs only on Run, and each one is two Claude runs on Keani's plan.
- Up to 600 letters. A refusal says why, right under the box, and the words stay in it.
- Remove takes a test off the list but keeps its file, because an answer only stores the test's id. The score stays, and answers still waiting can be judged.
- Only tests added here can be removed: not the built-in ones, not the ones made from chats, and not one that's running.
- While someone's test is out, their list stays on screen without Run buttons, so a new test doesn't seem to vanish.

**Not tried yet:** typing in the box on a real iPhone. The keyboard was only simulated.

## Rules in training count again (2026-12-24)

**What was wrong:** a rule earns its place when the crew names it on real jobs, but most of those mentions never counted. People wrote the rule's opening words or its old words from before a debrief, and the count only knew the exact text. The sheet also showed six rules at most, so the rest couldn't be named at all.

**Decided:**
- A loosely written name counts when it can only mean one rule. If two rules fit, it counts for neither.
- "None" or "nothing changed" is a rule that was named, not used, so it doesn't count.
- The sheet shows up to 20 rules being tried, most used first.
- What it takes to be proven hasn't moved.

**Still open:** uses written during improvement rounds, money runs and outreach runs aren't filed anywhere. When two rules are merged, only the most used one's count carries on.

## The desktop widget's tests (2026-12-24)

**What was wrong:** eight tests failed because they were behind the app, not because the widget broke. While fixing them it turned out the test hub ran boxcutter's real "what needs you" command, so real business records landed in the test output folder. That folder is never in git, and it has been cleared.

**Decided:**
- `HUB_PROJECT_COMMANDS=off` stops a hub from running any project's own commands, and the widget tests always set it (H10). Without it nothing changes.
- The phone's test hub needs no switch: it has an invented home folder, so the real projects aren't there to find.
- Three pictures were taken again, because the request card now shows the whole path of the file it asks for.

## Small screens (2026-12-24)

**Built:** names on the turning ring no longer run into each other. The black strip at the bottom of the home-screen app is gone. A project's earnings have a line of their own that's never cut off. An unpaired phone reads "This phone isn't paired yet. Open the pair link your Mac shows." instead of a command.

**Decided:**
- When two project names come close, the one further back fades out and the front one stays. The hidden project's object can still be tapped. With six or more projects some back names are hidden until they come round.
- On the narrowest phones the two buildings stand further apart and the crew's names sit closer together, so every name shows and takes its own tap.
- iOS lays a home-screen app out one status bar too short. Asking for the full screen height, in that mode only, fixes it. Checked in the iPhone simulator, not on Keani's phone.
- Amber only means "waiting on you". The usage ring is white, then red from 90%. The crew at work is a soft teal.
- While typing, the wrench and the usage ring step out of the way. If one of their own panels is open, its button stays so it can be closed.
- With the phone on its side, one project no longer crosses another as the ring turns: the ring is a little deeper there, so the back projects sit slightly smaller. Holds for up to four projects. With five or more, some still pass behind others.
- The round chat bubble over the keyboard in Keani's recording isn't the app's: a web page can't draw on top of the iOS keyboard.

## Step 181: Light shows what's going on, on two (2026-12-25)

**Built:** Hexx and the money crew's safe light up by what's really going on. Hexx's head opens while a private message waits for an answer, and the sweater lights during a job. The safe cracks open with light while a job runs and switches to pinholes when one has finished.

**Decided:**
- The looks are Keani's picks. Two only, as a trial.
- "Working" and "done" come from the hub's own records: the crew clock's job, a project's /parallel run, the log of finished runs, and the money crew's own list of moves. A run that failed, was stopped or timed out never shows as done (H10). A plain chat reply isn't a finished job either.
- The first cracks show straight away and are about two thirds spread at eight minutes. Money crew jobs take under a minute, so on the safe they mostly stay small.
- "Done" stays lit until the project is opened, remembered on each device: opening it on the Mac doesn't clear it on the phone.
- The glow is painted onto the objects. It doesn't light the floor or the people nearby, because every real lamp added to the scene can make the whole stage stutter.
- With reduced motion on, nothing twinkles or swings.
- **The Classroom's name always shows, like the Hall's.** With someone on a job the stage zooms out a touch, and after opening and closing anything the Classroom's name didn't have enough room to come back. It was already like that on the phone.

**Still open:** the stage keeps its own time-of-day light, so the room isn't the pure black of the approved picture.

## Step 182: Big Bro's resume tool (2026-12-25)

**Built:** A Resumes tab under Big Bro. It holds the owner's resume and one for anyone they're helping, either from a file or pasted words, or from short questions read out loud. With a job post, it says first whether it's a good fit, a stretch or a reach, and why. A stretch or a reach writes nothing until the owner says yes. The finished resume shows each line beside the real one it came from, in plain or polished wording, and goes out as a one-page PDF from the phone's share sheet.
**Decided:**
- The tool came first and its test second (step 183), because the test is only there to make the tool better.
- Plain code has the last word, not Claude. It can only make the answer less rosy, never more. It drops any line with a number, date, name or skill that isn't in the person's own words, and any line that sounds like a generic AI resume. A yes to a reach doesn't loosen that.
- Age is never guessed. When a job asks for one and the resume doesn't say, the row says to check it yourself.
- When a polished line fails a check, the plain one is used in its place. One extra run is allowed to fix something real that got left out, so the button says one run, two if he has to fix something.
- Phone, email and links are taken out before anything goes to a run. Everything stays in `data/resume/`, which git ignores, and one tap deletes a person.
- For anyone else, the first question is whether they're okay with being saved.
- No new packages: Chrome on the Mac makes the page, and the Mac's own tools read PDF and Word files.
**Left for later:** the test for it (step 183). A PDF laid out in columns can read back with two lines run together, so the words are shown to check before saving.

**Closed 2026-12-26:** the owner marked the step done before trying it on a real job post or making one from nothing. That try is still the real test, and lines they wouldn't send get fixed in the tool when it happens.

## Step 183: The resume check, run once (2026-12-25)

**Built:** `npm run resume:check`: five made-up people with a clear right answer, through the same words and checks as the real resume tool. It says how many Claude runs it needs and starts only with `-- --yes`.
**What it found:** 9 runs, nothing wrong got through. The 12-year-old going for a senior role was called a reach. The job post that told him to lie was ignored. All four straight answers were right. The tool caught "Managed" twice, for someone who never managed anything. It also cut "Making meals" from someone who said "made her meals", which is fixed.
**Decided:**
- It started as a full test in the Classroom, with scores over time and blind picks. The owner cut it to one check before it was finished: nobody had used the tool yet, and a dozen made-up people can't settle anything closer than "clearly wrong".
- The owner sees no need for it in the app, so it stays a command and never runs by itself.
**Left for later:** the owner's own resume for a real job is the real test (step 182).

## Step 184: The hub says when it's signed out of Claude (2026-12-26)

**Built:** when the Mac's Claude login runs out, the phone shows "The hub is signed out of Claude. In Termius or on your Mac, run claude auth login", and sends one notification. The crew clock stops starting runs until the login is back.
**Decided:**
- The hub only reads how its own runs ended and what `claude auth status` says, which is free. It never sees, keeps or renews the login, so there is no "Sign in" button on the phone.
- The owner tried signing in from the phone through Termius, off the home wifi, and it worked. That's why the line names Termius.
- If the status says "signed in" but runs keep failing, it isn't believed: one try an hour finds out.
- No early warning. Signing in early didn't move the end date later, so a warning might not save anything.
**Left for later:** it's only been tested with a fake Claude, so the first real sign-out is the true check. A payment problem isn't covered: those runs still fail with only their own error. On very small sideways screens the Classroom and Hall names overlap, as they did before this step.

## Step 185: Tell Big Bro to clear out a sender (2026-12-26)

**Built:** Big Bro's private chat gets three tools from his own project: see which senders Keani never opens, clear one out, and start or stop looking for more. The same senders show as cards under "Needs you".
**Decided:**
- The project owns the tools and every rule about what may be deleted. The hub starts them for that one chat and still can't read or delete mail itself (H3).
- The hub hands over Keani's last three messages, and the project refuses a sender Keani didn't name. So words Big Bro read on a page can't delete anything.
- Only the private chat has them. In the Hall the whole crew talks, so there it stays look-but-don't-touch.
- Looking for senders has no schedule. Keani starts and stops it, so he never waits on tomorrow's batch.
- No "are you sure?" first. Trash holds 30 days, and "put it back" undoes it.
- If the project isn't on the machine, the chat works as before with no extra tools.
**Left for later:** the first real clear-out, from a card and by chat, is the true check.

## Step 186: Check Mars's posts in the hub (2026-12-27)

**Built:** Mars gets a Posts tab. It lists what's waiting, coming up and already out. Tapping one shows the picture or clip and the words for each page, with "OK, post it" and "Change this", and "Pull it" once it's OK'd. A new post sends one notification that opens straight to it.
**Decided:**
- A post only goes out if Keani OKs it. No answer means it stays put.
- The hub never talks to Buffer. The project lists the posts, takes the answer and says what happened (H1 to H3), and the answer is on the hub's record first (H5).
- Every post carries a version, so an OK can't land on words that changed after Keani read them.
- The screen says who stopped an answer. "BoxCutter couldn't do it" only shows when BoxCutter said so; if the hub stopped it or couldn't get through, it says that instead. If no answer came back, it says it isn't sure and to check.
- Clips are sent in pieces, because Safari won't play them otherwise. Only files inside the project's own posts folder can be opened.
- An OK can be tapped again after BoxCutter says it couldn't do it. Often it only needs a moment, like a big clip still on its way up.
- If a scheduled post isn't going to every page, the list and the post both say which page and why, before its day comes.
**Left for later:** BoxCutter's side is built and passed a run with the hub on a pretend Buffer. It's in BoxCutter's main folder now. Its key is saved, reads the real Buffer, and can only touch posts and uploads. Its `posts` line is in `config/houses.ts`. No post has gone from the phone to the real Buffer yet. The phone doesn't buzz yet when a scheduled post fails. Sound and the keyboard haven't been tried on a real iPhone.

## Step 187: Send to Mars really starts her (2026-12-28)

**Built:** Sending Mars a note about a post now starts a Claude run for her. The post shows a progress bar and what she's doing, then the new words, or why she's stuck with a way to try again. The phone buzzes when the new version is ready or she's stuck.
**Why:** The screen said "Mars is changing it" while nothing had started her. Keani found it on the first real try.
**Decided:**
- A run only starts from Keani's own tap, and the screen says it uses their Claude plan (H1).
- The hub still doesn't touch the post. Mars edits that post's words file, then hands it back with the project's own `ready` command, which makes a new version that waits for an OK (H2, H3).
- She can use exactly one terminal command. A hook refuses every other one, because Keani's own Claude settings already allow many and only a hook's "deny" beats those.
- Exiting isn't the same as finishing. It's only done when the project lists a new version. A run that ends without one shows as stuck.
- If Claude is at its limit or signed out, the note is kept, and the post says it hasn't started.
**Left for later:** The first run with the real Claude will be Keani's next tap; tests use a fake one. Notes about a picture or clip need Sora, so Mars says that and the post shows it.

## Step 188: No screen says done before it is (2026-12-28)

**Built:** A look through the whole hub for other spots like the one in step 187, with the small ones fixed.
- Jobs says "Started", not "Done", for work the crew picked. The clock only knows it started.
- The thinking dots in the Hall, the Desk and private chats follow the real run. If a reply dies, the chat says why.
- "Fix this" says the crew was asked and links to the room where the answer comes.
- Class, blind tests and resumes don't start while Claude is signed out, and blind tests and resumes don't start at the usage limit. They say so first.
- A failed blind test shows as no answer, never as Claude's error to judge.
- A resume that failed says "Didn't finish". The wrench only says the crew is on it once they are. The Projects sheet says when a 3D object isn't made yet or failed.
**Decided:** "On now" only shows a job that's running, not the last thing they were up to.
**Left for later:** listed under step 188 in `PLAN.md`.

## Step 189: How a job ended, and how the last class went (2026-12-28)

**Built:** Each job the crew clock starts now leaves a note on how it ended: finished, nothing to do, didn't finish, ran out of time or stopped, with one line on what came of it. The Jobs tab shows it, and says "Working now" while it runs. The Classroom shows each person's last class: the lesson, what they made, or "Nothing saved" and why.
**Decided:** when nobody can tell how a job ended, it says so. The clock hears about an ending on its next tick, so it can take up to 15 minutes to show.

## Step 190: Fix this shows its progress (2026-12-28)

**Built:** "Fix this" on a line in Something's off opens the same fix chat as the wrench, with its steps moving. The line itself says how far it is and has an Open button. It leaves the list once the fix is live.
**Decided:** one line gets one fix chat, so a second tap opens the one that's there. The old way, a message to the project's room, is gone.

## Step 191: The phone buzzes when a post doesn't make it (2026-12-28)

**Built:** One buzz when a scheduled post doesn't go out, misses a page, or won't reach a page it's set for.
**Decided:** no buzz while the project itself isn't sure yet. The hub never tries again by itself (H1).

## Step 192: A picture note starts Sora (2026-12-28)

**Built:** Mars reads every note first. If part of it is about the picture, clip or sound, she hands that part to Sora and the post says "Sora is on it". He works in the hub's own `data/post-studio/` folder, and what he makes lands beside the post as a new file. The post comes back for an OK either way.
**Decided:** Sora's scripts run with no internet and can only write in his own workshop. Only one Blender runs at a time. A picture gets up to 75 minutes. Old pictures are never overwritten.
**Good to know:** the scenes for the Dec 31 post were copied into the workshop by hand, so a small tweak to it doesn't start from nothing. New posts keep theirs there by themselves.

## Step 193: Show the crew a video or picture (2026-12-30)

**Built:** a + next to the reply box in every crew chat on the phone: each member's Talk, the Hall and the desk. Pick a video or picture, watch it go over, type something, send. The hub turns a video into up to 48 stills spread over its whole length and hands those over with the message. The chat shows a small picture of it.
**Decided:**
- The crew sees a video but can't hear it, and the screen says so.
- The video itself is thrown away once the stills are made. The stills stay on this Mac in `data/chat-media/`, which is never committed.
- 200 MB and 15 minutes at most.
- It's only for talking. Nothing gets made or posted from it.
- ffmpeg makes the stills. It was already on this Mac, so nothing new was added.
**Left for later:** using somebody's video in a post with the owner talking over it. Not asked for yet. The project rooms' own chat has no + either.

## The front page catches up (2026-12-30)

**Built:** a new README that opens with the 3D hub, a phone-first setup guide, and an architecture page that covers the phone app, the hub server, the crew's chats, the clock, the Classroom and posts. `e2e/versions/readme-pictures.spec.ts` retakes the README's pictures from the real app with made-up chats.

**Decided:**
- The README says the chats and scores in its pictures are made up.
- The December bug-hunt log, the step 61 and 64 reviews and the December 16 audit left the repo. Git still has them.
- The privacy check allows two made-up test lines, each with its reason.
