# Step 61d: phone hub review (Sora: look and feng shui, Jig: usability)

Picked for 61e. A = chat screen, B = home and pairing.

## A: chat screen and approvals
- A1 Risk tag on every approval card (Jig 3). Reuse the step 65 rules: bring `scripts/hub/approval-risk.ts` over from meta/hub-next as-is (`git show meta/hub-next:scripts/hub/approval-risk.ts`) with its tests, so the later merge is clean. read = calm, change = normal, risky = lamp-red outline, one plain line saying why, and press-and-hold (about 600ms, with a fill ring) to Allow.
- A2 Allow feedback and undo (Jig 4, 9). On Allow the card flips straight to "Allowed: <what>", with a sound. A big Stop stays up for the rest of that reply. Each Allow or Deny goes into the chat as a quiet log line. Put a 12px gap between Deny and Allow. Deny is calm: stone border, cloud text, not red (Sora 4).
- A3 An approval takes over the bottom (Sora 3). While an approval or the Parallel confirm is up: hide the quick row and the said line, dim the log to .5. Card padding 14px, title 17px/700, buttons min-height 56px. The header says "<crew> needs you". Name the crew once, not three times.
- A4 Same button order everywhere (Sora 1). The Parallel confirm is "Not now" on the left and "Run it" on the right, with Run it in violet fill and cream text. If "Commit +" pushes or commits, it gets the same confirm (Jig 8).
- A5 A 5-slot hotbar instead of the side-scrolling row (Sora 2). Grid of 5 equal columns, 4px gap, buttons 56px tall, glyph 20px above an 11px label. Labels: Next, To do, Push, Link, Parallel. Resume takes Next's slot after a stopped reply. Parallel gets a violet border.
- A6 One quiet status line (Sora 5). A 6px pixel progress bar (lamp on slate), then "49/60 · Next: <step>" at 13px mist. Git shows as words only when not zero: "11 to push · 1 changed" in peach. The dev server is a small grass ":3000" link. Drop "Now: no step marked current" and "No plan the hub can read." Tapping the line opens the full plan lines (Jig 11).
- A7 Copy (Sora 6): "Hexx replied last", "Hexx is on it", "Hexx needs you".
- A8 Simplify and Elaborate only on the latest turn, borderless, mist text, still 44px tall (Sora 9).
- A9 Other houses while you're in a chat (Jig 5). The chat poll also returns which other houses need you. Show a lamp badge on Back plus a chime, and tapping the badge jumps to that house.
- A10 Disabled states (Sora 12): no opacity mush. Use night background, slate border, stone text. While a reply runs, Stop takes Send's slot (ember outline).
- A11 Type (Sora 8): meta text 13px, chat messages 16px/1.5 in the system font (`-apple-system, system-ui`), mono kept for the game chrome.

## B: home, pairing, offline
- B1 Sort the grid: needs-you, then working, then resting (Jig 6, Sora 7a).
- B2 A bottom bar (Sora 7c), 56px, full width, above the safe area. When a house needs you it's lamp: "<house> needs you →", and one tap opens its request. When quiet it's mist: "All quiet. 2 crews on it." A tan dirt-road strip under it brings in earth (the five-elements note).
- B3 One colour for "needs you" (Sora 4): lamp "!" everywhere (the quest marker). Working = teal border. Ember only for errors.
- B4 Taller cards to fill the screen (Sora 7b): aspect-ratio 4/5, canvas max-width 150px. Card names 15px, crew lines 13px with state words ("Hexx · on it", "needs you"), nothing when resting (Sora 6).
- B5 Working houses read as working (Sora 10): smoke anchored to the roof (top 22%, right 30%), 8px puffs in cloud, windows lit in lamp at 60%.
- B6 Mac asleep or offline (Jig 7): grey the cards, a line "Mac not answering since 3:42, maybe asleep", send buttons disabled. Recover by itself.
- B7 The pairing trap (Jig 2). When the page runs as the installed app (navigator.standalone or display-mode standalone) and isn't paired, show a pair-code field. `hub:phone -- pair` also prints a short code: 6 digits, valid 10 min, single use, 5 wrong tries then locked until a new code. The server trades the code for the same cookie. The pair screen (Sora 11) shows a house drawing, "Pair this phone", the steps in plain words, the command as a tap-to-copy block, and the order "pair in Safari first, then Add to Home Screen".
- B8 Opening a house link while the page is already open (hashchange) has to open that house.

## Later (61f candidates, not now)
- Pings when the app is closed (Jig 1): an iMessage to the owner's phone, or Web Push over `tailscale serve`. The owner picks.
- A "Needs you" inbox across houses, standing allow rules, a "While you were away" card (Jig).
- A day/night village, the crew knocking at the door with swipe to Allow, houses that grow with the plan (Sora).
- A "Pair phone" QR in the desktop widget (Jig 10).
