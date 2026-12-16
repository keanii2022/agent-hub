# Afterglow

Open it and you're standing at the end of a long, warm hallway at night. It's
quiet and a little dreamy, like an empty hotel floor after midnight. Down at the
far end there's one glow. That's the crew. It tells you in one huge line what
needs you right now ("Big Bro needs your yes.", "Two things want your yes.",
"The crew's on it.", "All quiet."), and there's one orange button to act on it.
Finished work floats around the glow as small dark chips with an orange check,
all of them real wins: "Jig passed 4/4 checks", "Big Bro made your note a
rule", "kite-shop · 3 of 5 steps". Tap the glow or a chip and the thing opens
on frosted glass. You answer there, and the answer goes back to the crew to
learn from. As it goes, a chip floats up: "Big Bro got your answer". Each
project is a door along the hall with light under it from its real state:
orange and breathing when it needs you, warm and flickering while its crew
works, a thin line when it's resting. The top corner works like a buddy list:
"1 on now" shows who's working and on what, and who's away and what they last
learned.

Why: the pixel village looked like an old RPG you had to zoom into, and
every new feature made it busier. Afterglow goes the other way. The type is big
enough to read from arm's length, every screen asks one thing, and the screen
feels lived in (light breathing, dust drifting, wins arriving) without making
you play anything. It's built for the 20 minutes in the morning, a few seconds
on a break, and the long evening sessions on the Mac.

## The core loop

```
open it
  -> the hallway, the glow, one line: what needs you
  -> wins drift in around the glow as chips
  -> one button ── "Take a look" / "Start with Jig" / "Talk to the crew"
        glass sheet: one thing at a time
          ask      -> its choices; "no" or "edit" asks for a note they learn from
          allow?   -> Allow / Deny (the whole request is shown first)
          hand-off -> Yes, start it / No
          report   -> Got it        (school, check, rule, money move)
          hub hiccup -> Fix this (starts agent-hub's crew) / Not now
        every answer has a 3-second Undo, then a chip floats up: done
  -> empty: the sheet closes itself, the glow goes calm
  Places -> every project as a room, the money lanes, the hub's health
  Talk   -> the whole crew in one thread; any room opens its own thread
  Crew   -> who's on now and on what, who's away, their checks
```

## Kept, changed, dropped

- **Kept:** the crew's asks with approve / edit / reject and a note that goes
  back to the agent; allow / deny on a running chat; hall hand-offs; talking
  to a project's crew and to everyone; proof the crew learns; the money crew;
  the workshop's "fix this".
- **Changed:** asks, allow/deny and hand-offs are one line of things that want
  your yes, behind one glow, so there's no feed to scroll. School, role checks, notes
  that became rules, money moves, hub hiccups and plan progress are floating
  chips instead of pages. Houses became doors and rooms. The hall became "Talk".
  The crew and learning pages became a buddy list.
- **Dropped, from this version:** the pixel art, moving houses in and out,
  pictures and voice in chats, music, the ledger, mail, run and parallel
  buttons, hall topics, push alerts and the Face ID setup. They're rare and still
  in the main hub, and leaving them out keeps the screen down to one ask at a
  time. A report Keani has read is marked as read on this phone only, because
  the hub has no "seen" for these yet.
- **Not used:** Keani's site loads Space Grotesk and Space Mono from Google
  Fonts, but the phone server's rules only allow its own files. So this page
  uses the system fonts (SF Pro on iPhone and Mac, SF Mono for chips).

## Passes

1. Night Train (pixel lounge car, visitors at a table). Dropped: pixel art you
   have to zoom into is exactly what felt burnt.
2. Afterglow, first build: the floor stopped short of the screen bottom, the
   glow had a hard disc edge, phone chips sat on top of the glow cut to half a
   line, and the glow's halo silently ate taps on the Crew button.
3. Afterglow, second build: on a phone the chips moved under the button with room
   for a whole line, the glow fades out soft, and door light is a soft pool, not a
   hard slab. Crew members who go from away to on now sign on with a green chip,
   the way a buddy list chimes. A note sheet that scrolled sideways was fixed too.

## Real data only

Everything comes from the same hub API the main phone page uses, on the same
paired cookie. The headline, the glow's mood, every chip, every door's light
and every "on now" come from a real read, and an empty read shows empty. The
hallway itself, the breathing ceiling lights and the dust are decoration. They
never stand in for activity.
