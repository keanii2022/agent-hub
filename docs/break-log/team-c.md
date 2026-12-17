# Break log, team C: the phone app and usability

Home (`phone/versions/home/`), the Classroom, the walking crew and push tap routing. Driven with Playwright at iPhone size (390x844) and desktop width (1440x900), normal and reduced motion, on the real phone server with a made-up hub in a temp folder.

Repros: `e2e/break/team-c.spec.ts` (each test is `test.fail`: it passes while the problem is there and goes red once fixed, so drop the `.fail` then; `BREAK_SHOW=1` shows the real failures) and `tests/hub/break/team-c-alert-tap.test.ts` (`it.fails`). Screenshots: `docs/break-log/shots/`.

Count: 2 BREAKS, 4 WRONG, 4 ROUGH, 7 USABILITY.

## BREAKS

### C1. Walking crew: a walker paints over whatever window is open
- Summary: On the phone, the little walking crew draws on top of the classroom and covers the words.
- Steps: someone is waiting on you (Mars on the front mark). On iPhone, tap Classroom.
- Expected: the classroom window covers the hero floor completely.
- Got: Mars's full body stands on top of the parent conference text and the first seat. The front row gets z-index 12/11 inline (`walkers.js`, `SHOWN * 2 - index`), and the phone window is `z-index: 10`. Proven on the classroom; the same numbers apply to every phone window (IM, profile, crew chat).
- Fix: keep walker z-indexes inside the floor (give `.floor` its own stacking context, `isolation: isolate`), or hide the floor when `#app[data-view=window]`.
- Repro: `e2e/break/team-c.spec.ts` C1. Shot: `shots/C1-walker-over-classroom.png`.

### C2. Classroom: one then-vs-now record with no date gives a black screen and no way back
- Summary: If one comparison is missing its date, the classroom goes fully black with no back button.
- Steps: `/api/classroom` returns a member whose `thenVsNow[0]` has no `at`. Tap Classroom.
- Expected: the desk shows, that card just has no day.
- Got: `Cannot read properties of undefined (reading 'slice')` in `thenVsNowOf` (`record.at.slice(0, 10)`); the whole render stops. The list is gone, the window is empty, only the walkers show. Same `.slice` pattern in `goalOf` (`proof.at.slice`, on tap) and `conferenceOf` is guarded but these aren't.
- Fix: read dates through `localDayOf()` (it already returns "" for junk) everywhere in classroom.js, and wrap the window render so one bad record can't blank the app.
- Repro: C2. Shot: `shots/C2-classroom-blank.png`.

## WRONG

### C3. Classroom: an untrusted judge's pick is shown as a fact
- Summary: The phone lights the "Now" piece as the winner even when the hub says the judge isn't trusted yet.
- Steps: the hub's judge check isn't passed, so `/api/classroom` sends `judgeTrusted: false` and every then-vs-now record carries `judgeNote: "judge not trusted yet"`. Open a member's desk.
- Expected: no lit winner, or a plain "the judge is still being checked" line.
- Got: the newer card is lit "won" with the judge's reason under it. classroom.js never reads `judgeTrusted` or `judgeNote`.
- Fix: when `judgeNote` is set, light both cards "unsure" and say "Judge is still being checked".
- Repro: C3. Shot: `shots/C3-untrusted-judge.png`.

### C4. Classroom: missing level numbers read "NaN more real wins to level NaN"
- Summary: A member without level numbers shows "NaN" on their desk.
- Steps: `/api/classroom` returns a member with no `level`, `provenUses`, `levelStartsAt` or `nextLevelAt` (a malformed or older answer).
- Expected: treat them as new ("First level: use one lesson on a real job.").
- Got: the seat says "new" but the desk says "Level", a NaN bar and "NaN more real wins to level NaN". `levelLineOf` only checks `level === 0`.
- Fix: in `levelLineOf`, treat a non-number level as 0; clamp `toGo` to at least 1.
- Repro: C4. Shot: `shots/C4-nan-level.png`.

### C5. Classroom: when it can't load, it says nobody's been to class
- Summary: If the classroom fails to load, the phone says no one's been to class, which isn't true.
- Steps: `/api/classroom` fails (Mac asleep, network drop, server error). Tap Classroom.
- Expected: "Can't reach the classroom right now." and it fills in when the hub answers.
- Got: "No one’s been to class yet." `pollSlow` turns a failed call into `null`, and `membersOf(null)` is an empty crew.
- Fix: keep "failed" apart from "empty" (e.g. leave the last good classroom in place, or a `classroomFailed` flag) and say so.
- Repro: C5. Shot: `shots/C5-classroom-failed-says-empty.png`.

### C6. Push routing: an alert tapped while the app sits on the hub picker does nothing
- Summary: Tap a phone alert while the app is on the "all hubs" page, and it just shows that page again.
- Steps: the app is open on `/phone/versions/index.html` (the "‹" from Home goes there; the party/wild/world trials too). Tap any alert: the report card or a house.
- Expected: the classroom or that house opens.
- Got: `sw.js` focuses the first open window and posts `{ open }` to it without checking which page it is. Only `/` and Home listen, so the message is lost.
- Fix: in `notificationclick`, check `app.url`; if it isn't `/` or Home, `app.navigate(address)` instead of `postMessage`.
- Repro: `tests/hub/break/team-c-alert-tap.test.ts`.

## ROUGH

### C7. Walking crew: six callers at once run off the right edge
- Summary: With six people waiting, the last one on the floor is cut off at the edge of the screen.
- Steps: six crew waiting at once, iPhone width.
- Expected: everyone fits on the floor (tighter gap, or show five plus "+1").
- Got: the front row is spaced 58px apart from 0, so the sixth stands at x=290 and its 96px body runs 36px past the 342px floor. Sora is sliced in half.
- Fix: work out the gap from `root.clientWidth` and the number at the front, or cap the front row and let the rest queue on the back row.
- Repro: C7. Shot: `shots/C7-six-callers-floor.png`.

### C8. Walking crew: changing direction mid-walk makes them jump
- Summary: If someone stops needing you halfway through their walk, they teleport instead of turning around.
- Steps: a working member starts needing you (walks to the front), then goes back to working within the walk.
- Expected: they turn around from where they are.
- Got: they jump about 200px. `walkTo` starts the new walk from `dataset.x`, which is the old target, not where they actually are.
- Fix: read the live position (`getComputedStyle(body).translate`) as the new `--from-x/--from-y` before re-placing.
- Repro: C8.

### C9. Classroom: a long name runs into the seats next to it
- Summary: A crew member with a long name has it printed over their neighbours' names in the classroom.
- Steps: ten crew in the classroom, one with a long name. Scroll the seats.
- Expected: the name gets cut short with "…" inside its seat.
- Got: `.seat-name` is `white-space: nowrap` with no width limit, so "Maximiliano-de-la-cruz-the-thi…" runs over "Neo" and off the screen. Ten seats also give no hint the strip scrolls (scrollbar hidden, no fade).
- Fix: `max-width` on the seat plus `overflow: hidden; text-overflow: ellipsis` on `.seat-name`; a soft fade on the strip's right edge.
- Repro: C9. Shot: `shots/C9-ten-long-names.png`.

### C10. Classroom: piece names lose their capitals
- Summary: "UX laws" shows up as "Ux laws".
- Steps: a then-vs-now piece saved as `creations/UX-laws` or `ux-laws`.
- Expected: "UX laws".
- Got: "Ux laws": `topicWordsOf` only capitalises the first letter of a slug.
- Fix: keep a short list of all-caps words (UX, UI, 3D, AI) in `topicWordsOf`.
- Repro: C10. Shot: `shots/C10-ux-laws.png`.

## USABILITY

### C11. Pairing: a locked hub is a dead end that also says you're signed out
- Summary: When the hub is locked, the phone shows "Not signed on" with no button and no way back.
- Steps: the hub is locked (Face ID); open Home.
- Expected: a title that matches ("Hub is locked") and a button that opens the main hub to unlock, or at least the "‹" back to all hubs.
- Got: "Not signed on" (wrong, it is paired) with one line of text. The form is hidden and the whole app, back link included, is hidden too.
- Fix: say "Locked" in the title and add an "Unlock" link to `/` (the street page has the Face ID flow).
- Repro: C11. Shot: `shots/C11-locked-dead-end.png`.

### C12. Classroom: the controls you tap are too small
- Summary: The step bars, "Read it all" and "Whole record" are thin strips that are hard to hit with a thumb.
- Steps: open Classroom on iPhone and measure.
- Expected: at least 44px tall.
- Got: step keys 64x22, the conference toggle 20px tall, "Whole record" 20px tall, "Sound off" 40px, Back 40px wide.
- Fix: pad each to a 44px hit area (padding or a `::after` hit box), and leave the look as it is.
- Repro: C12. Shot: `shots/C1-walker-over-classroom.png` (same screen).

### C13. Pairing: the not-paired page tells you to type a terminal command
- Summary: The sign-on page says to run "npm run hub:phone -- pair" on the Mac.
- Steps: open Home in a browser that isn't paired.
- Expected: plain steps ("On your Mac, open the hub and tap Pair a phone").
- Got: "run `npm run hub:phone -- pair` on the Mac and type the code."
- Fix: point to whatever button or menu shows the code; keep the command out of the phone.
- Repro: C13. Shot: `shots/C13-pair-jargon.png`.

### C14. Home: with lots of people waiting, the hero hides how many
- Summary: Six people need you but the top shows four faces and no "+2".
- Steps: six crew waiting at once.
- Expected: either everyone, or a "+2" behind the queue.
- Got: Mars on the front mark plus 3 queued faces (`queue.slice(0, 3)`), nothing for the other two. You only find out from the list's "(6/10)".
- Fix: add a "+N" chip after the third queued face.
- Repro: C14. Shot: `shots/C7-six-callers-floor.png`.

### C15. Classroom: some labels are too dim to read
- Summary: The report card dates, "vs" and the seat levels are dark grey on near-black.
- Steps: open Classroom and check contrast against the page.
- Expected: 4.5:1 for small text.
- Got: "Report card Dec 16 to Jan 13" 3.8:1 at 12px, "vs" 3.8:1 at 11px, seat tags dim too.
- Fix: move `--quiet` text up a step, or put the 12px labels on `--ink` with opacity of 0.7 or more.
- Repro: C15. Shot: `shots/C1-walker-over-classroom.png`.

### C16. Classroom: VoiceOver never hears "2 of 4 steps done"
- Summary: With VoiceOver on, a goal's progress isn't read out; you only hear the lit steps one by one.
- Steps: VoiceOver on a goal's step bar.
- Expected: "Ship a calm screen, 2 of 4 steps done, Developing".
- Got: the count sits in `aria-label` on a plain `div`, which screen readers skip without a role. The unlit steps are silent spans. "2/4" is read as "two slash four".
- Fix: `role="group"` (or `role="img"`) on `.steps`; hide the visual "2/4" from VoiceOver.
- Repro: C16.

### C17. Classroom: the conference and the record say "this window"
- Summary: The parent conference and the whole record say "this window", which reads like a computer window, not a school term.
- Steps: a report day ran (scripts/crew/office.ts writes the lines). Open the conference or the whole record.
- Expected: "this term" or "since Dec 16", plain when read aloud.
- Got: "No new proof of growth this window.", "Nothing shown yet this window.", "no new proof this window (2 of 4)". The conference otherwise reads well aloud.
- Fix: say "this term" in office.ts's lines (or swap the word on the phone as `recordPartsOf` does for dates).
- Repro: C17. Shot: `shots/C17-this-window.png`.

## Known items, checked

- "Lv 2" on seats: confirmed, and the buddy list rows say "Lv 2" too (Sora's row). Same fix.
- Mars twice on the needs screen: confirmed, and C1 makes it worse on the classroom (his body sits over the window).
- Walks only animate while the page is open, and a full-floor walk is slow: seen, not re-logged.
- The rest of the known list (#hall collision, Home ignoring other house alerts, desktop classroom unchecked, walker sheets not pre-cached) wasn't re-tested beyond C6.

## What held

- Reduced motion: no animations running on the list, the classroom or the walkers.
- 2-second test: the waiting person's face, name and "Need you" line are the first thing on screen.
- Empty crew reads "No one’s been to class yet." (true when the call works; see C5). No calendar just drops the checkpoint cell.
- Cold and open `#classroom` taps land on Home's classroom; nothing spills sideways at 390 or 1440 with normal data.
