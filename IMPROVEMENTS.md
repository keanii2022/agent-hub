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

## 2026-12-15

What changed
- Ask cards (the one line on the pop-up) said harmless things about commands that aren't. Fixed: `sed -i.bak` and `find -delete` read as "look through files", `rm -R` as "delete 1 file", `git -C folder push --force` as "use git", `npm install vitest` as "run the tests", and a file reached with `../` as inside the project. `sudo` was dropped without a word; the line now ends "as this Mac's admin". A `file://` fetch read "open a page on" with nothing after it. A long search could be cut through the middle of an emoji.
- Tick tool: `undo` sent as the text "true" marked the step done, the opposite of what was asked. Anything but true or false is refused now.
- Chat status strip: the save streak lost or doubled a day when the clocks change, and a branch whose GitHub copy was deleted still said "pushed".
- Plan brief: a "Goals:" line came out as "s: ...", and a line that only starts with "Scope" was taken for the Scope line.

Why
- Two testers tried to break the MCP tools and the phone's server side in parallel. 13 real bugs, each with a test (tests/hub/break-mcp.test.ts, break-phone.test.ts). The ask-card ones matter most: the owner says yes from that one line. Tests and typecheck pass.
- All four fixed files are untouched on parallel/crew-hub, so these commits should cherry-pick onto the running copy cleanly.

What was cut
- tests/tmp-probe/ (yesterday's leftover scratch) is in the trash.
- Yesterday's cut candidate was wrong: meta-reply.test.ts covers reply endings and unanswered asks too. Keep it.

Skipped, needs the owner
- Same wall as yesterday: this branch comes from main, the hub that runs is parallel/crew-hub, 109 commits ahead. The diary's skips, the hall, voice chat and most phone buttons don't exist here. I read that code from git (no merge) and found the causes below, but could not fix them from this branch.
- The phone's web side (scripts/hub/phone-api.ts: files, tokens, request bodies) was not attacked this round. It differs on crew-hub, so break it there.
- Browser tests (e2e) were not run.

Suggestions, from reading crew-hub's code
- Why rounds land on the wrong code: improve-round.ts, ensureRoundWorktree, always starts the branch from `main`. Start it from what the house's folder has checked out (HEAD) instead. Then take these commits and delete meta/agent-hub-next so the next round is cut fresh from crew-hub.
- The 4 to 5 boxcutter and phone-setup skips are the crew editing the project's main folder while it works in a worktree. Refusing is right, but the refusal says only "skip this". When the refused path has a twin inside the run's own folder, add "your copy is at ..." to the message (mcp/permission-tool.ts, UNATTENDED_WORDS) so it edits the right file instead of giving up.
- mcp/safe-commands.ts refuses things that only look, which stalled this round twice: commands grouped in parentheses. The diary's `yt-dlp --version` and `npm --version` are the same kind. Allow `( ... )` by checking what's inside, and allow a program run with only `--version`.
- `git push -u origin parallel/free-tools-next` was skipped 4 times though the list allows that exact push. Not sure why from here; my guess is those runs predate the rule. If it shows again, it's a bug.
- The same skip repeats every run. Keep a per-project list of what was refused and hand it to the next run up front.
- "voice chat isn't working" typed 6 times: add a "Voice isn't working" button that checks the mic and the connection and says which one failed. "daily 5 minutes" 3 times: make it a button too.
- Over-saturated: 21 phone buttons were never pressed in 30 days. Ledger, Shelf, road, volume, tune-chat, Mention someone and the hall's attach / out-loud / space are the cut candidates; at least move them behind "more".
