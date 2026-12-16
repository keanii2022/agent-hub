# Lobby

Open the app and you're in a game lobby at sunset. Up top, one giant button shows
whatever needs you most right now: "1 WAITING", "LEVEL UP", "1 BROKE". Under it, live
chips float in with real wins and activity: what got built, who learned what, what made
money, who just spoke. Below that is the squad, a character-select row of big portrait
cards. Each card shows a bold silhouette with no face, its own hair or hat, a rim light and a chest emblem, plus stat bars counted
from that member's real training. Every ask plays as a mission. A note you send back shows
up as XP flying to that member.

It's built for a phone glance at 8am, a 10-second look at work, and a longer sit on the
Mac. You get one clear next action, very few words, and everything you tap works.

## The core loop

```
open ──> PLAY shows the one thing that needs you
           │
           ├─ mission (ask, permission, handoff) ─> answer ─> note? ─> "+1 NOTE to <name>"
           │                                                          └─> next mission / lobby
           ├─ level up ─> that member's profile (proof: with lessons vs without)
           ├─ money / workshop ─> the lane or the fix
           └─ all clear ─> the live quest, to send word
squad cards ─> profile ─> message them (hall @mention)
quests ─> steps, last built, send word, stop
```

## What changed, and why

From today's phone hub:
- **Dropped: the street, tabs and screen stack.** There's one lobby with sheets over it.
  The PLAY button decides what's first, so you don't have to hunt.
- **Dropped: the hall as a chat screen, hall topics, house card tiles, ⋯ menus, music,
  voice, Parallel, run logs and pictures.** Talking happens on a member's profile (hall
  @mention) or on a quest. The rest still lives in the main hub.
- **Reshaped: asks become missions.** Each one shows the member's portrait and big
  buttons. A note shows as pending XP on that member's notes bar.
- **Reshaped: proof of learning lives on the card.** Lessons, rules earned, notes taken
  in and the role-check score are bars you can compare at a glance. The profile has the
  receipts: the score with lessons against without, and the tasks that flipped.
- **Added: a live ticker and presence.** "2 on the job", green dots on whoever's working,
  and away lines like "studying base rates", the way a buddy list feels.

From Campfire (the first version of this folder): Keani's taste notes call the pixel
90s-RPG look burnt ("plain to look at", "have to zoom in", "just pixels"). So the
pixel scene, sprites and dialogue box are gone. The ideas that worked stay: one thing at a
time, levels from real counts, notes as something you hand over, and growth since your
last visit.

## Critique passes (against taste.md)

1. **First Lobby build.** The mission shot came out blank because the sheet was still
   animating in. Needs that don't belong to one member (money, fixes, all clear) left half
   the PLAY card empty. Faces had a washed-out right half. Fixes: a badge icon for those
   needs, a softer face sheen, and the picture is taken after the motion settles.
2. **The sunset wasn't showing.** The body's background was painting over the fixed sky,
   so the page read as plain dark purple, close to "plain to look at" again. Now the
   sunset and glowing sun show behind the glass. The wrench overlapped the headline on
   desktop, so it's capped. The profile's lesson list was a wall of text, so it's now a
   row of chips. "3 to 3" was unclear and now reads "3 XP to LV 3".

3. **Sora's review: "new and exciting, but the crew looks dead."** The faces read as
   stock clip-art, so they're gone. Each member is now a bold silhouette in a deep shade of
   their card colour, with their own hair or hat, a rim light and their emblem. Rows of
   0/0/0/– looked broken, so only bars above zero show (two on a phone), and an empty
   record reads "Fresh. No lessons yet". Every card said "Away", so cards now carry real
   away lines: what they're on, a money to-do, Benjamin's lanes and profit, a lesson today,
   their last project, what they're studying. The pill counts who has something going on
   today ("2 around"), and those cards sort to the front. The close button got its own
   solid row, and the art sits 24px down so heads aren't cut off. Missions fill the
   screen: the ask sits large in the middle and the buttons stick to the bottom. The
   profile shows the role check as one big "2/2 ▲1", with lessons behind a tap. PLAY names
   its action ("MEET JIG", "FIX IT", "ANSWER BIG BRO"), and reply echoes stay out of the
   ticker. New: a one-time level-up reveal (card slides in, slanted LEVEL stamp, bar fills,
   "+N" floats up). After it, the card keeps a gold ring until it's tapped.

## How a level is counted

Every lesson logged, thing made and rule earned from Keani's notes is one point.
Every 3 points is a level. All of it comes from `/api/learning`; nothing is rolled or
padded. The card bars scale against the crew's best, so they mean something side by side.

## Limits (no server changes)

- Notes: the API returns a member's 5 newest, so the notes bar tops out at 5. A note you
  just sent shows as pending until their school run picks it up.
- One-on-one talk goes through the hall with an @mention. There's no direct route.
- "Since you last looked" is kept on this phone (local storage), so a new phone starts
  with no level-ups to show.
- No sound: it's optional in the taste notes and the page stays quiet.
