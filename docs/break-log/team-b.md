# Break log, team B: school, office, calendar and crew clock

Every entry has a repro test written as `it.fails(...)`: the suite stays green while the bug is there, and the test goes red once it's fixed (then switch it to a plain `it`). All runs use a temp school folder and fake dates. No real data, no real push, no live hub.

Sorted by severity: BREAKS (data lost, wrong data or a crash), WRONG (wrong result), ROUGH (works but fragile), USABILITY.

Checked and held up: DST on Mar 14 2027 (window math is all calendar days, so the clock change can't skip or repeat a day), the calendar "running out" (windows come from the start day, so it never ends), the Mac off for one window (the makeup check lands on the missed window and marks it late), retention running twice and name clashes in archive/, report cards rerun in the same period (replaced, not doubled), moving past Mentor (a clear refusal), and Keani's hold beating automatic moves.

---

## BREAKS

### B1. A damaged calendar.json quietly restarts school from today
- Feature: calendar (role-check.ts `ensureCalendar`)
- Severity: BREAKS
- Summary: If calendar.json gets cut off or mistyped, the next school run starts the calendar over from today, and every window date moves.
- Steps: school started 2026-12-16; cut calendar.json off mid-file; run `ensureCalendar(root, "2027-02-01")` (every school run does this).
- Expected: start day stays 2026-12-16, or the run stops and says the file is damaged.
- Got: the start day becomes 2027-02-01 and is written back. Checks stamped "window-1" now point at different dates.
- Fix: when the file exists but can't be read, leave it alone (or copy it aside) and refuse to rewrite; only fall back to today when there's no file.
- Repro: tests/hub/break/calendar-clock.test.ts (B1)

### B2. One stray comma in tiers.json wipes every member's tier history
- Feature: tiers (goals.ts `setTierByHand`, `updateTiers`)
- Severity: BREAKS
- Summary: If tiers.json has one typo, the next `crew:tier` or school run rewrites it with only one member, and everyone else's tier and history are gone.
- Steps: tiers.json holds sora and mello, with a trailing comma; run `crew:tier hexx 2`.
- Expected: sora and mello are kept, or the command refuses and says the file is damaged.
- Got: the file holds only hexx.
- Fix: on a parse error, don't write; say "tiers.json is damaged" and keep a copy. Same in `updateTiers`.
- Repro: tests/hub/break/school-tiers.test.ts (B2)

### B3. One typo in goals.json erases all of a member's goals
- Feature: IEP goals (goals.ts `saveGoalsRecounted`, `goalsOfText`)
- Severity: BREAKS
- Summary: If a member's goals file has one typo, the next recount saves an empty list and all their goals are gone.
- Steps: goals.json with one goal and a trailing comma; run `saveGoalsRecounted` (runs after every school run).
- Expected: goals kept, or the run refuses to write.
- Got: goals.json becomes `[]`. A single goal with `"steps": "3"` (a string) is also dropped silently.
- Fix: skip the rewrite when the text doesn't parse; keep any entries it can't read as they were.
- Repro: tests/hub/break/school-tiers.test.ts (B3)

### B4. A damaged transcript line drops a whole stage from the lifelong record
- Feature: office, lifelong folder (office.ts `saveTranscript`)
- Severity: BREAKS
- Summary: The record that must never lose a stage loses one if a single line is damaged: the next report day rewrites the file without it.
- Steps: transcript.jsonl with a good Pre-K line and a cut-off Kindergarten line; run `saveTranscript` for Grade 1.
- Expected: the Kindergarten line is kept (even as-is).
- Got: the Kindergarten line is gone for good; folder.md no longer lists that stage.
- Fix: keep lines that don't parse, the way `saveReportCard` already does.
- Repro: tests/hub/break/office-records.test.ts (B4)

### B5. A long check history loses its baseline
- Feature: role checks / growth (role-check.ts `runRoleChecks` with `appendCapped`)
- Severity: BREAKS (slow: takes a big history)
- Summary: Once checks.jsonl hits its 4 MB cap, the oldest half is cut, baseline included, so "growth since the start" quietly compares against some random later check.
- Steps: checks.jsonl just under 4 MB, baseline first; one more role check runs.
- Expected: the baseline survives.
- Got: the baseline is cut; growth uses a progress check from Dec 28 as the "baseline".
- Fix: move old lines to archive/ instead of cutting them, or always keep the first line of each question set.
- Repro: tests/hub/break/calendar-clock.test.ts (B5)

## WRONG

### B6. Report day files each card for the wrong four weeks
- Feature: office, report cards (office.ts `windowOf` with report-day.ts)
- Severity: WRONG
- Summary: On window 1's report day the cards are labeled "Window 2" and only count the last nine days, so the four weeks being graded never show up on a card.
- Steps: school starts 2026-12-16; a goal step proven Dec 20; report day runs Jan 22 (after window 1 finalizes).
- Expected: card "Window 1", the Dec 20 step counted this window.
- Got: card "Window 2" (Jan 13 to Feb 10), 0 steps this window. The conference says "No new proof of growth" for work that happened.
- Fix: on report day, build the card for the period that closed with the window being reported (pass the window in), not the period holding today.
- Repro: tests/hub/break/office-records.test.ts (B6)

### B7. The conference says "nothing stuck" while the hub has flagged a goal stuck
- Feature: conference (office.ts `conferenceParagraphOf`) vs IEP stuck flag (goals.ts `stuckOf`)
- Severity: WRONG
- Summary: A goal that hasn't moved in two windows is flagged stuck, but the conference tells Keani "Nothing stuck right now".
- Steps: goal at 1 of 4, no movement across windows 1 and 2; read the conference.
- Expected: the conference names the stuck goal.
- Got: "Nothing stuck right now." The conference only counts goals with zero steps ever.
- Fix: use the goal's `stuck` flag in the conference and the folder's stuck spots.
- Repro: tests/hub/break/office-records.test.ts (B7)

### B8. A member with no goals is told every goal is done
- Feature: conference (office.ts `nextGoalOf`)
- Severity: WRONG
- Summary: A new member with no goals at all hears "Every goal is done, so it's time to set a new one."
- Steps: empty shelf for sora; read the conference.
- Expected: "No goals set yet."
- Got: "Every goal is done, so it's time to set a new one."
- Fix: tell "no goals yet" apart from "all done" when the list is empty.
- Repro: tests/hub/break/office-records.test.ts (B8)

### B9. The proof-note check rejects facts and lets fluff through
- Feature: IEP proof (goals.ts `proofNoteProblemOf`)
- Severity: WRONG
- Summary: A plain note like "Added a solid-color background" gets rejected for the word "solid", while a note that's just the link, or "Outstanding, brilliant work", gets accepted.
- Steps: `addProof` with each of those three notes.
- Expected: fact accepted; bare link and praise rejected.
- Got: the reverse on all three.
- Fix: require some words besides the link (e.g. a verb and 3+ words); widen the praise list, and only match praise words used as praise (not "solid-color", "perfect square").
- Repro: tests/hub/break/school-tiers.test.ts (B9, three tests)

### B10. A promotion on the evening before a window's last day blocks the next move up
- Feature: stages (stages.ts `promotionOf`)
- Severity: WRONG
- Summary: In the evening in California, the hub reads the promotion's date in UTC (already the next day), so a member who earned the next stage at that window's end is told to wait a whole extra window.
- Steps: TZ Los Angeles; reached Kindergarten at 8pm Jan 18 (Jan 19 in UTC); window 1 ends Jan 19; everything met.
- Expected: moves up to Grade 1.
- Got: no move (`"2027-01-19" <= "2027-01-19"`).
- Fix: compare `localDayOf(stage.since)` instead of `stage.since.slice(0, 10)`.
- Repro: tests/hub/break/school-tiers.test.ts (B10)

## ROUGH

### B11. The clock marks report day done the moment it starts it
- Feature: crew clock (crew-clock.ts `startedState`, `reportDayDue`)
- Severity: ROUGH
- Summary: If report day crashes partway (a damaged shelf, a push error), the clock still counts it as done, and that window never gets its cards or conference.
- Steps: start report day for window-1; the run dies; next tick.
- Expected: report day is tried again.
- Got: the clock never runs it again for window-1.
- Fix: have report day write a "done for window-N" marker (conference.json already has the window) and make the clock check that marker instead of its own start stamp.
- Repro: tests/hub/break/calendar-clock.test.ts (B11)

### B12. Mac off through two windows: the first one never gets a report day
- Feature: report day (report-day.ts `runReportDay`, crew-clock.ts `calendarWorldOf`)
- Severity: ROUGH
- Summary: If the Mac is off from window 1's end through window 2's, it wakes up and reports only window 2; window 1's then-vs-now and conference are skipped for good.
- Steps: school started Dec 16; first run on Feb 20.
- Expected: window 1 is caught up (or the conference says it was skipped).
- Got: "Report day for window-2" only.
- Fix: run report day for each closed window since the last one reported, oldest first, or note the gap in the conference.
- Repro: tests/hub/break/calendar-clock.test.ts (B12)

### B13. Running report day twice sends the phone push twice
- Feature: report day (report-day.ts)
- Severity: ROUGH
- Summary: A second report day for the same window (by hand, or after the clock's state is lost) re-pays the judging and pings Keani's phone again.
- Steps: `runReportDay` twice on Jan 22.
- Expected: second run says "already done for window-1" and sends nothing.
- Got: two pushes, two rounds of then-vs-now.
- Fix: skip when conference.json already has this window (with a `--force` to redo it).
- Repro: tests/hub/break/calendar-clock.test.ts (B13)

### B14. Edits to window dates in calendar.json are silently ignored
- Feature: calendar (role-check.ts `calendarIn`)
- Severity: ROUGH
- Summary: Keani can see the window dates in calendar.json, but changing one (say, pushing a window back a week for a trip) does nothing, and the next school run puts the old dates back.
- Steps: change window 1 to Jan 20 to 26 in the file; ask what's open on Jan 14.
- Expected: nothing open on Jan 14, or a clear "edit startsOn only" message.
- Got: window 1 is open on Jan 14; the edit is overwritten.
- Fix: either honor edited windows, or write a top note in the file ("only startsOn is read") and log when an edit was thrown away.
- Repro: tests/hub/break/calendar-clock.test.ts (B14)

### B15. Handing the tier back to auto brings back a weeks-old tier
- Feature: tiers (goals.ts `setTierByHand`)
- Severity: ROUGH
- Summary: When Keani says "auto", the member goes back to whatever tier the hub had when Keani took over, even if they've been on track since, so they get weekly extra checks until the next school run.
- Steps: hub had tier 2; Keani set tier 1 on Nov 1; the goal has been on track since; Dec 16 `crew:tier hexx auto`.
- Expected: tier 1, worked out from today's tracks.
- Got: "hexx: tier 2, set by the hub again."
- Fix: on "auto", run `tierAfter` on the member's tracks right away.
- Repro: tests/hub/break/school-tiers.test.ts (B15)

### B16. folder.md and handoff files are dated by the UTC day
- Feature: office, lifelong folder (office.ts `dayOf`)
- Severity: ROUGH
- Summary: In the evening, folder.md says it was updated "tomorrow", and handoff files get tomorrow's date, unlike the rest of the school, which uses the Mac's own day.
- Steps: TZ Los Angeles; file records at 8pm Jan 21.
- Expected: "Updated 2027-01-21".
- Got: "Updated 2027-01-22".
- Fix: use `localDayOf` in office.ts's `dayOf`.
- Repro: tests/hub/break/office-records.test.ts (B16)

## USABILITY

### B17. A goal past its due date is never mentioned
- Feature: IEP goals / conference
- Severity: USABILITY
- Summary: Goals have due dates, but nothing tells Keani when one is overdue: not the report card, the folder or the conference.
- Steps: goal due Nov 15, 1 of 4 done on Dec 16; read the conference.
- Expected: "Model a chair was due Nov 15, 1 of 4 done."
- Got: no mention of the date.
- Fix: add an overdue line to the conference and the folder's stuck spots.
- Repro: tests/hub/break/office-records.test.ts (B17)

### B18. crew:tier accepts a misspelled name and says it worked
- Feature: Keani's controls (goals.ts `setTierByHand`)
- Severity: USABILITY
- Summary: `crew:tier hexxx 2` says "hexxx: tier 2 until Keani says auto" and saves a record for a member that doesn't exist, while hexx is left untouched.
- Steps: a shelf for hexx only; run `crew:tier hexxx 2`.
- Expected: "No crew member named hexxx. Did you mean hexx?" and nothing saved.
- Got: a ghost tier record and a success line.
- Fix: check the name against the shelves (`shelvesIn`) before writing. Same for crew:stage, which today just says "hexxx hasn't started school yet."
- Repro: tests/hub/break/school-tiers.test.ts (B18)

### B19. crew:stage has no undo for an accidental "up"
- Feature: Keani's controls (stages.ts `principalCall`)
- Severity: USABILITY
- Summary: If Keani moves the wrong member up, there's no way to take it back; "down" just prints the usage line, and the history file can only grow.
- Steps: `crew:stage hexx up`, then `crew:stage hexx down`.
- Expected: hexx back to Pre-K, with a "moved back by Keani" line in the history.
- Got: hexx stays in Kindergarten.
- Fix: add `down` (or `undo`), stopping at Pre-K with a clear message, written as its own history event.
- Repro: tests/hub/break/school-tiers.test.ts (B19)

### B20. The read-aloud conference drops symbols that carry meaning
- Feature: conference (office.ts `spoken`)
- Severity: USABILITY
- Summary: A goal like "Get the C++ check to 90%" is read out as "Get the C check to 90", which changes what it means.
- Steps: conference for a member with that goal.
- Expected: "90 percent", "C plus plus".
- Got: the % and ++ are dropped.
- Fix: swap common symbols for words (% to percent, + to plus, & to and) before stripping the rest.
- Repro: tests/hub/break/office-records.test.ts (B20)
