# Improvements to agent-hub

What each improvement round on meta/agent-hub-next changed and why, newest last.

## 2026-12-14

What changed
- Plan ticks: marking a step done no longer hands "current" to a parked or blocked step (it used to turn "parked (no tablet yet)" into "current (no tablet yet)"). It goes to the next step that can really be built.
- Plans that kept growing after their "Later" list: steps written under a rule line after that list now count and can be ticked. The hub's own plan is one of these, so the board said agent-hub had nothing left while step 61 was current and 67a/67b were open.
- Ask cards: a command was labelled "only looks" when it could write a file or run a program (sort -o, uniq with two files, tree -o, git diff --output, find -fls, rg --pre). Those are now marked risky. Reading keys or passwords (.env, .ssh, .pem, credentials) is marked risky too, by a tool or a command.
- The widget build finds its compiler from a worktree, so the test suite is fully green in crew copies (it failed one test in every improvement round before).

Why
- Found by trying to break plan ticking and the ask card with odd input. All three were real, each has tests now. Tests and typecheck pass.

What was cut
- Nothing this round. This branch is main, which is already lean.

Skipped, needs the owner
- The diary's skips ("Skipped while you were away", boxcutter and phone-setup edits, the git push) come from code that lives only on parallel/crew-hub. This branch is cut from main and has none of it, and merging is off limits, so nothing here could fix it. Improvement rounds for the hub should start from the running branch.
- Could not run the browser tests (e2e) or install packages: both need a yes.
- tests/tmp-probe/ is a scratch file I could not delete (deletes are blocked when nobody is watching). It is untracked and harmless; delete it.

Suggestions
- My read of the skips (a guess, I could not open those projects from here): the crew works in a worktree copy, but asked to edit the file in the main folder, which is outside its own folder, so it got skipped. Fix on crew-hub: when the skipped path has a twin inside the crew's own folder, say so in the skip message ("that's the main copy, yours is at ...") so it retries instead of giving up.
- The same skip showing 4 to 5 times means the crew retried the same thing each run. Remember a skip per project and tell the next run up front.
- A push from a parallel run should become one "push these branches?" ask on the phone, not a skip per run.
- The plan has "Later (not now)" in the middle with 18 steps after it. Moving that list to the bottom would make it read right for people too.
- Cut candidate: tests/hub/meta-reply.test.ts repeats the ask-card risk tests word for word.
