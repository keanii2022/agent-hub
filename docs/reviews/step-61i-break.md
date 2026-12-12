# Step 61i: red team, behaviour side

Tests: e2e/break-phone/redteam-61i.spec.ts. The five bugs are marked test.fail until fixed.

1. HIGH: in landscape with four other houses waiting, the stacked knockers sit on top of Allow, so a tap meant for Allow opens another house. Test: "landscape: four other houses' knockers never sit over Allow, Deny or Send".
2. MED: the phone caps messages at the widget's 20,000 letters, but the hub's cap is 4,000. A 5,000-letter message gets sent, and the hub's refusal points to a full view the phone doesn't have. Test: "a 5,000-letter message is stopped on the phone with the hub's real 4,000 cap".
3. MED: a hidden page keeps knocking out loud. Each chat poll calls show(), then draw(), then play("approval"). Test: "a page in the background doesn't keep knocking out loud with each poll".
4. LOW/MED: a house name the pixel font can't draw shows as hollow boxes in the chat header. Test: "a house name the pixel font has no letters for still reads as its name, not a row of hollow boxes".
5. LOW: pressing Enter on Allow drops keyboard focus to the page body. Test: "Enter on Allow keeps keyboard focus inside the chat, not dropped to the page".

Held up, kept as guards: triple taps, cancelled swipes, desktop answers, pasted HTML, two tabs, a cleared cookie, server kill and offline, 3 hours open, reduced motion.
