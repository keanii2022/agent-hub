# Step 61f: a living phone village (owner picks, 2026-12-11)

The phone home screen is a game, not a dashboard. Calm under reduced motion. One canvas loop that sleeps when hidden or when nothing moves.

## Street (part S, new phone/street.js)
- S1 One street scene instead of cards. A dirt road winds down the screen with houses on both sides, needs-you houses nearest the top. Each house stays a real button: an invisible hit area with an aria label and the state words. The bottom bar stays.
- S2 Day and night from the phone's clock: dawn, day, dusk, night. Sun and clouds by day; moon, stars, lit windows and fireflies at night. A lamppost flickers on at dusk.
- S3 Houses grow with the plan. The building stands for steps done, so it never shrinks: a tent at 0%, then a cottage, a bigger house, and a manor with a flag at 100%. Scaffolding and a little crane stand for steps left, so adding steps adds scaffolding and the house stays the same size. Each finished step swaps a scaffold piece for real wall. Use the plan's done/total the phone already reads.
- S4 The crew lives in the street, reusing the desktop village sprites and moves (walking, hammering, smoking, tired faces late at night). A working crew hammers on its roof, an idle crew smokes out back.
- S5 Life: chimney smoke on working houses, a cat napping on a quiet roof, fireflies at night.
- S6 Tap a house: the door swings open and the view zooms into the chat.

## The knock (part K, new phone/knock.js)
- K1 When a house needs you, its crew member walks out of the village and grows big in the foreground, as if standing just behind the glass. They knock on the glass with a small screen shake and the knock sound.
- K2 Then they wait: foot tap, look at you, knock again every ~8s. Between knocks they light a cig, with smoke curling up, getting more impatient the longer it waits. A request kept waiting stays at the glass.
- K3 Tap them to open the request card with Allow and Deny. Swipe right to Allow, left to Deny. Risky requests ignore the swipe and still need the press-and-hold. The buttons always stay.
- K4 With more than one house waiting, the crew queue up behind each other at the glass.
- K5 Reduced motion: no walking or shaking. The crew stands still at the glass with a "!" and the knock sound plays once.
