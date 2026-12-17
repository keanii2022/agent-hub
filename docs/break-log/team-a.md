# Break log: team A (records, proof, judge)

Run 2026-12-16 on branch `break/a`. Every entry has an `it.fails` repro: the suite stays green, and the test flips to a failure once the bug is fixed (then turn it into a plain `it`). All repros run in temp folders with a temp HOME.

Tests: `tests/hub/break/team-a-proof.test.ts`, `team-a-judge.test.ts`, `team-a-records.test.ts`.

Count: 4 BREAKS, 7 WRONG, 6 ROUGH, 3 USABILITY.

Checked and held up (no entry): four processes writing the sqlite record at once (600 of 600 lines, none refused), opening the record twice (migration doesn't rerun), a garbage file in place of the database (refused in plain words), the needed-a-fix window (exactly 24h counts as a fix, both before and after the job), negative and huge level counts, and judge replies that can't be read ("both", "neither", empty, a refusal, a bare "Piece A") are skipped, not guessed.

---

## BREAKS

### A2 · Goals · BREAKS
**Summary:** One typo in a goals file wipes every goal the member has.
**Steps:** Hand-edit `goals.json` and leave a stray comma (invalid JSON). Any recount runs (a school run, `goalsAfterRun`, `saveGoalsRecounted`).
**Expected:** The broken file is left alone and the problem is reported.
**Got:** `goalsOfText` reads it as `[]` and the recount writes `[]` over it. All goals and their IEP fields are gone.
**Fix:** In `saveGoalsRecounted` (and `addStageGoals`), return `null` from the update when the current text isn't a JSON array, and log why.
**Repro:** `tests/hub/break/team-a-proof.test.ts` › A2

### A1 · Goals · BREAKS
**Summary:** A goal with its step count typed as text disappears the next time goals are counted.
**Steps:** `goals.json` with one good goal and one whose `done` is `"1"` (a string). Run a recount.
**Expected:** Both goals are kept (the bad field fixed or flagged).
**Got:** The goal is filtered out by `goalsOfText` and the rewrite drops it from the file for good.
**Fix:** Keep items that have a `goal` text; coerce or default `done`/`steps` instead of dropping the whole goal.
**Repro:** `tests/hub/break/team-a-proof.test.ts` › A1

### A3 · Proof · BREAKS
**Summary:** If a creation's name has a word like "solid", "nice" or "perfect" in it, the school run says the goal moved but no proof is saved.
**Steps:** A school run makes `creations/solid-cube` and picks goal 1.
**Expected:** One proof line is filed and the goal shows 1 step done.
**Got:** `goalsAfterRun` returns a proof record, but `addProof` refused it: the auto note "Made creations/solid-cube at school." trips the praise filter (`\bsolid\b`, since `-` is a word break). The return value is ignored, nothing is filed, and `done` stays 0.
**Fix:** Run the praise check on the note with the ref taken out, and have `goalsAfterRun` return `null` when `addProof` says false.
**Repro:** `tests/hub/break/team-a-proof.test.ts` › A3

### A7 · Records (jsonl) · BREAKS
**Summary:** If a crash leaves half a line at the end of a crew file, the next line written gets lost as well.
**Steps:** `used.jsonl` (or `goal-proof.jsonl`) ends in a cut-off line with no newline. File a new USED line or proof record.
**Expected:** The new record lands on its own line and counts.
**Got:** It's appended straight onto the broken line. The combined line can't be read, so the new USED line or proof is silently lost.
**Fix:** In the append helpers (`saveAfterTask`, `addProof`, then-vs-now, judge-check), add a `\n` first when the current text doesn't end in one.
**Repro:** `tests/hub/break/team-a-proof.test.ts` › A7 (both tests)

## WRONG

### A5 · Levels · WRONG
**Summary:** The same USED line counts more than once, so a level can climb with no new work.
**Steps:** (a) The hook files the same run's reply twice. (b) One reply repeats the same `USED:` line three times.
**Expected:** One use per lesson per run.
**Got:** 2 uses in (a) and 3 in (b). Levels need n² uses, so one job can buy most of level 2.
**Fix:** In `provenUsesOf`, count each (run, lesson) once. In `saveAfterTask`, skip lines already filed for that run.
**Repro:** `tests/hub/break/team-a-proof.test.ts` › A5

### A4 · Proof · WRONG
**Summary:** One creation can count as a step on two different goals.
**Steps:** File proof for `creations/chair` on goal "first", then again on goal "second".
**Expected:** The thing counts once. A second claim is refused or ignored.
**Got:** Both stand. `standingProofOf` dedupes on (goal, kind, ref), so the ref is only unique per goal. `goalsAfterRun` guards against this, but `addProof` and anything that replays proof don't.
**Fix:** Dedupe on (kind, ref) in `standingProofOf` (first claim wins), or refuse it in `addProof`.
**Repro:** `tests/hub/break/team-a-proof.test.ts` › A4

### A8 · Goals · WRONG
**Summary:** Two goals with the same id both get credit for the same proof.
**Steps:** `goals.json` with two goals that share the id `same` (copy-paste), plus one proof for `same`.
**Expected:** The total done is 1, and the clash is flagged or the second goal gets a new id.
**Got:** Each goal shows 1 done, so the total is 2.
**Fix:** In `goalsOfText`, give a repeated id a fresh one (`goalIdOf` with the taken set) the way missing ids are handled.
**Repro:** `tests/hub/break/team-a-proof.test.ts` › A8

### A10 · Judge check · WRONG
**Summary:** The judge is marked trusted after getting a single pair right.
**Steps:** Five members have pieces. The model answers the first judging, then fails on the other four (skipped).
**Expected:** Not trusted. One answer is too small a sample.
**Got:** `1 of 1 (100%)` with `trusted: true`, so every then-vs-now pick after that counts.
**Fix:** Require a minimum number of counted pairs (for example 5, or most of the known pairs) before `trusted` can be true.
**Repro:** `tests/hub/break/team-a-judge.test.ts` › A10

### A11 · Judge check · WRONG
**Summary:** A model outage during the judge check throws away the judge's earned trust.
**Steps:** The judge was trusted at 90%. `crew:judge-check` runs while the model is down, so every pair is skipped. Running it with nothing to judge does the same thing and prints "Judge accuracy: 0 of 0 (0%)".
**Expected:** Nothing is recorded (or the last real score is kept), with a plain line saying why.
**Got:** A `0 of 0, trusted: false` line is appended. It becomes the latest check, and the judge goes back to "not trusted yet" everywhere.
**Fix:** Don't append a check when `total` is 0. Print "nothing judged: <why>" instead.
**Repro:** `tests/hub/break/team-a-judge.test.ts` › A11

### A12 · Report card · WRONG
**Summary:** The report card lists "newest work beat older work" for a judging that shouldn't count.
**Steps:** (a) A then-vs-now row was filed while the judge wasn't trusted (`judgeNote` is set). Later the judge passes its check. (b) The row is `tooSoon` (pieces under a week apart).
**Expected:** Neither shows up as a strength.
**Got:** `strengthsOf` (and `stuckSpotsOf`) only look at today's trust and the winner, so both show up as strengths. The same goes for the "older beat newest" stuck spot.
**Fix:** Skip rows with a `judgeNote` or `tooSoon: true` in `strengthsOf`, `stuckSpotsOf` and the conference line at office.ts:479.
**Repro:** `tests/hub/break/team-a-judge.test.ts` › A12

### A9 · Judge reply · WRONG
**Summary:** The judge says "a tie" and the hub reads it as a win for Piece A.
**Steps:** (a) The judge replies `Winner: a tie`. (b) The judge echoes the template `Winner: A, B or tie` before its real `Winner: B`.
**Expected:** (a) a tie, (b) B.
**Got:** A both times. The regex takes the article "a" as the slot, and it takes the first Winner line even when it's the echoed template.
**Fix:** Require the pick to end the value (`(a|b|tie)\s*[.!]?\s*$`), and use the last Winner line that matches that strictly.
**Repro:** `tests/hub/break/team-a-judge.test.ts` › A9

## ROUGH

### A18 · Pinned .live copies · ROUGH
**Summary:** After a rollback, the next install can delete the copy the hub is running from, which is also the one you'd roll back to.
**Steps:** There are three pinned copies, and `current` points at the oldest one (rolled back). Pin a new commit.
**Expected:** The copy that was current at pin time is kept.
**Got:** `pruneLiveCopies` sorts by folder mtime, and re-pinning an existing copy doesn't bump it. The rolled-back copy is deleted, and that happens before `launchctl bootout`, so the running hub loses its files.
**Fix:** Always keep the copy `current` pointed at before the switch. Touch a copy's folder when it's re-pinned.
**Repro:** `tests/hub/break/team-a-records.test.ts` › A18

### A17 · Log roll · ROUGH
**Summary:** The hub log only rolls when the hub restarts, so a hub that stays up for weeks lets it grow forever.
**Steps:** Run the log-roll script with a 1000-byte cap around a process that writes 5000 bytes.
**Expected:** The log stays near the cap.
**Got:** 5000 bytes. The size check only runs once, before `exec`.
**Fix:** Roll inside the hub (lib/hub/capped-log already does this), or add a newsyslog rule for data/phone-hub.log.
**Repro:** `tests/hub/break/team-a-records.test.ts` › A17

### A16 · Store migrations · ROUGH
**Summary:** An older copy of the hub opens a record from a newer one without a word.
**Steps:** Set the record's `user_version` one past `HUB_SCHEMA_VERSION` (as if the working copy migrated it), then open it with this code (as the pinned .live copy would).
**Expected:** It refuses to open, saying the record is newer than this hub.
**Got:** It opens and reads normally. Once a v2 migration exists, the old copy will write rows the new schema doesn't expect.
**Fix:** In `bringSchemaUpToDate`, throw a `HubStoreError` when `user_version > HUB_SCHEMA_VERSION`.
**Repro:** `tests/hub/break/team-a-records.test.ts` › A16

### A6 · Levels · ROUGH
**Summary:** A USED line that names a run that never happened still counts toward a level.
**Steps:** Write `{"lesson":"x","run":"made-up"}` to `used.jsonl` (no `at`, no such run in crew.json).
**Expected:** Not counted: there's no real job behind it.
**Got:** Counted, with `at: "undefined"`. Lines with a run id are trusted outright, so anything that can write to the shelf can raise a level.
**Fix:** Count a run-id line only when it has a real `at` and (if crew.json still has the run) the run's `who` matches. Keep a filed-runs list so trimmed runs still check.
**Repro:** `tests/hub/break/team-a-proof.test.ts` › A6

### A13 · Judge check · ROUGH
**Summary:** The weakened copy in the judge's test has stock phrases in it, so the judge can pass by spotting them instead of judging quality.
**Steps:** `weakenedOf` on any piece with a list or code.
**Expected:** A worse copy that still reads naturally.
**Got:** It contains "- Do the usual steps.", "(some code would go here)" or "(the rest is left out)", which are dead giveaways. The judge's accuracy score is inflated.
**Fix:** Drop the steps and code without a placeholder, or vary the wording. Better still, use a few hand-made known pairs.
**Repro:** `tests/hub/break/team-a-judge.test.ts` › A13

### A14 · Then vs now · ROUGH
**Summary:** Fixing a typo in an old creation makes the hub treat it as the newest work.
**Steps:** A 30-day-old piece and a 1-day-old piece. Edit the old one today (or copy or restore the shelf, which resets file times).
**Expected:** The newer piece is still the one made more recently.
**Got:** `pairOf` goes by the newest file mtime, so the old piece becomes "newer" and the judging is backwards.
**Fix:** Date a creation by when its proof was filed (goal-proof.jsonl `at`) or by a `made` stamp written once. Use mtime only as a fallback.
**Repro:** `tests/hub/break/team-a-judge.test.ts` › A14

## USABILITY

### A15 · crew:compare · USABILITY
**Summary:** A typo in the member's name gets "fewer than 2 creations" instead of "no such member".
**Steps:** `npm run crew:compare -- melo` (meant mello).
**Expected:** "melo: no shelf with that name" (ideally with the names that do exist).
**Got:** "melo: skipped, fewer than 2 creations." with exit 0.
**Fix:** In `compareThenVsNow`, check that the shelf folder exists first and say so.
**Repro:** `tests/hub/break/team-a-judge.test.ts` › A15

### A19 · crew:compare / crew:office · USABILITY
**Summary:** Leaving the folder off `--school` dumps a Node error.
**Steps:** `npm run crew:compare -- hexx --school` (office.ts has the same parsing).
**Expected:** "--school needs a folder after it."
**Got:** A `node:path validateString ... ERR_INVALID_ARG_TYPE` stack trace.
**Fix:** Check `args[at + 1]` before `resolve` in both `main()`s and print the usage line.
**Repro:** `tests/hub/break/team-a-records.test.ts` › A19

### A20 · crew:office · USABILITY
**Summary:** Pointing crew:office at a wrong or empty school folder prints nothing at all.
**Steps:** `npm run crew:office -- --school data/crew-scool` (a typo).
**Expected:** "No crew shelves in <folder>."
**Got:** No output and exit 0, so it looks like it worked.
**Fix:** When `fileRecords` gives no lines, print why (folder missing, or no shelves in it).
**Repro:** `tests/hub/break/team-a-records.test.ts` › A20
