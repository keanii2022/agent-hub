# Campfire (the party version)

Keani directs a crew of ten AI agents from a phone. Checking in shouldn't feel like
working through a dashboard: it should feel like walking back to camp after a day
out. So the whole hub is one living scene. The party sits around a campfire under the
real sky for the hour it is on the Mac. Your projects are signposts on the horizon,
and whoever is out working on one stands by its sign. Anyone who needs you gets up,
walks to the front of the fire and raises a "!". You tap them and they say what they
need in an RPG dialogue box. Your answer is a choice in that dialogue, and a
send-back note is handed over as a scroll they take away to study. When the crew's
real training records grow (lessons logged, things made, rules earned from your notes,
role checks passed), the member stands up at the fire on your next visit and levels up
in front of you, and their gear changes. Everything on screen is read from the hub's
real data. An empty camp is a quiet fire, not made-up life.

## The core loop

```
open the app
  └─ camp at the real time of day; Big Bro gives the evening report (real counts only)
       ├─ someone stands at the front with "!"  → tap → their ask, word by word
       │     ├─ "Do it"            → sent to the project's door
       │     ├─ "Change it…"       → your note becomes a scroll → it goes into their pack
       │     └─ "No, because…"     → same: the note goes back so they learn from it
       ├─ someone grew since last time → they level up by the fire (real points)
       ├─ tap anyone   → talk to them one on one (sent to the hall, @them), see their sheet
       ├─ tap the fire → speak to the whole party
       ├─ tap a sign   → that quest: its trail of stages, who's there, send word
       ├─ the cart     → the money crew's lanes
       └─ the anvil    → what's broken in the hub (it smokes when something is)
```

## What changed from the phone hub, and why

- **Dropped: the street of houses, the tab strip, the screens.** It's one scene and one
  dialogue box. Every job happens by tapping someone or something in camp, so there's
  nothing to hunt through.
- **Dropped: the hall as its own chat screen, and hall topics.** Talking happens at the
  fire. Tapping a person talks to that person (the hall's @mention), and tapping the fire
  talks to everyone. Only the last few lines show, so the box stays small.
- **Dropped: house card tiles, plan details, the ⋯ menus, music, voice, Parallel, run
  logs and pictures.** A quest shows its trail of stages, where it's at, who's on it and
  one field to send word. The rest still lives in the main hub.
- **Reshaped: asks.** They're people walking up to you, not a list. A note is a scroll
  you hand over, so you can see that the training loop happened.
- **Reshaped: proof of learning.** Growth is a moment you see happen: a level-up at the
  fire, worked out from real counts against what this phone saw last time. It isn't a
  page you go and read. The character sheet still has the receipts: role check scores
  with lessons and without, the tasks that flipped, your notes and the rules they wrote
  from them.
- **Added: the evening report and the real sky.** One short, true summary when you open
  the app, and the scene follows the time of day.

- **Added: the fire shows the week's learning.** It burns from embers (no lessons this
  week) up to a blaze (six or more), using the whiteboard's real counts.
- **Added: chatter.** Every so often someone at camp says one true thing over their head:
  the quest they're on, what they learned today or what they're studying. If there's
  nothing true to say, they stay quiet. It's off with reduced motion.

## Critique passes

1. **First build was a restyle.** Tabs for quests, asks, hall and crew, just in pixel
   clothes. It was thrown out and rebuilt as one camp scene with one dialogue box.
2. **Pass on the camp scene.** The stars ran in diagonal streaks, the moon was broken, the
   crew crowded the cart and anvil, growth was only visible while moving, and quest names
   got cut off. The scene now has real scatter, a round moon, a wider ring, a still gold
   arrow for growth and a pointer on whoever you're talking with. It's also taller.
3. **Pass on calm and life.** The dialogue box filled the bottom half even when it held
   two lines, so the evening report got cut off mid-word. The box now sizes to what it
   says, the report keeps to the four lines that matter most, and the night sky carries on
   above the camp. The camp felt like a still picture, so the fire and the chatter now
   come from real data.

## How a level is counted

Every lesson logged, thing made and rule earned from Keani's notes is one point.
Every 3 points is a level. Gear (a belt, a cape, a badge, a crown) comes with the
levels. These all come from `/api/learning`. Nothing here is rolled or padded.

## Limits (no server changes)

- One-on-one talk goes through the hall with an @mention. The hub has no direct
  person-to-person route.
- Points only count the 5 newest notes the learning API returns, so rules from older
  notes don't add points.
- "Since you last looked" is kept on this phone (local storage), so a new phone starts
  with no level-ups to show.
- The fire counts the whiteboard's lessons this week, so it only knows what the crew
  logged in school.
