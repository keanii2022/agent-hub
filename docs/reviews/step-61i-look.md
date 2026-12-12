# Step 61i: look audit and feng shui

Look only. Behaviour is the same as in 61g: tap targets, reduced motion, approvals, hold-to-answer and the swipe all work as before. Swept with Playwright at 390x844, 375x667 and landscape (iPhone 15 landscape) on fake data, by day, at dusk and at night, with 1, 2 and 3 crew knocking, plus a chat, a request card, the pair screen and a long house name.

Method: Form school, for screens. Mouth of qi = the street; command position = the bottom bar ("bakery needs you"); flow = street, then door, then chat.

## Findings, worst first

1. **The knockers covered the street.** Fixed.
   - They were drawn 8x over the road and the houses, and the bottom-row sign crossed the front one's face.
   - Now the front one takes about 42% of the width (at most 40% of the height): 4x on a phone, 3x sideways.
   - On the street they stand behind the bottom bar, like someone at a window sill. The layer stops at the bar's top edge, and their lower legs are hidden under it.
   - They sit in the right corner, opposite the bar's words, so the bar stays the one place to act. The knocker is the one thing that calls for attention.
   - Knockers are now drawn in front of signs (61g had signs in front). At this size the heads end just under the bottom row's signs.
2. **The "!" badge sat on the wrong thing.** Fixed.
   - It was pinned to the top-right corner of the house's button, so a tent's "!" landed on the lamp post by the road.
   - It now floats over the middle of the building's own top: the tent's peak, or the roof ridge. If the house flies a flag, it moves to the roof half away from the road.
   - It sits on whole pixels. Its pulse was `scale(1.2)`, which put the pixel "!" on half pixels; now it's a 2px hop.
3. **Sideways, the street showed no names.** Fixed.
   - At 2x the sky pushed the first row's signs below the bar.
   - A short screen now opens the street scrolled just far enough to show the first row whole. This happens once per screen size, and after that the owner's own scrolling stands.
4. **Sideways, all the houses piled up on the left of the road** and the right half was empty grass. Fixed. A wide row now fills from the road outward, one side and then the other, so the road is the spine.
5. **Cigarette smoke drew as grey blocks** over the windows nearby. Fixed: each wisp is one pixel, there are fewer of them, and they fade from cloud to mist.
6. **A long name's sign climbed over the door.** Fixed. Signs were anchored to the bottom of the button and grew upward. Now each sign hangs from the house's foundation and grows down into the yard. The button reaches 8 rows lower so the sign stays inside it.
7. **The bottom row is cut by the bar.** Partly fixed.
   - A soft dusk now fades the street's foot into the bar, so the cut reads as the road going on.
   - The row is still cut on a phone. Three rows don't fit at 2x, and the street scrolls.
8. **HUB looked small next to the sound button.** Fixed. The home title is now one pixel size up (3x, 21px tall), and the pair and chat titles stay at 2x.
9. **The chat's "Hexx is on it" seemed to jump sideways.** Fixed. The live dot blinked to nothing, so the words looked indented for half of each beat. It now dims to 30% instead.
10. **The crew on the kite-shop roof.** Checked, not changed. Their feet are on the eave row, on the roof's edge, with the ladder beside them. They don't float.
11. **The sun and moon vs the hills.** Checked, not changed. The dusk sun sets behind the hills, which is the right depth. The day sun and the moon sit clear of them.
12. **The request card's "!" glyph** reads a little like an hourglass at 3x. Not fixed: it's the widget's shared glyph (`widget/chat.js`), outside this step's files.
13. **In its own chat, a house's knocker peeks half off the right edge** next to the newest bubble. Not changed: that's how the step-aside works (61f), and it stays clear of the card.

## Car calls (owner's taste)
- Knockers in front of signs instead of behind them. Easy to flip back.
- Sideways, the street opens with the top of the sky scrolled off.
