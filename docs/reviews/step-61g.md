# Step 61g: phone style pass

Look only. Every behaviour, tap target, rule and reduced-motion path is as it was in 61f.
The direction is "premium pixel": the street stays pixel art, and the UI on top of it reads like a polished indie game's dialog boxes (see docs/references/desk/).

## Type
- Two faces, both the phone's own (no bundled font, nothing for the CSP to fetch):
  - Display (`--font-display`, SF Pro Display): heavy 800 caps, tracked 0.08 to 0.1em. Only for headings, crew names on bubbles, and the big action words (Allow, Deny, Pair, Stop).
  - UI (`--font-ui`, SF Pro Text): everything else.
  - Mono (`--font-code`) appears only inside code: inline code, the pair command and code, the whole-request text.
- Scale: 11 / 13 / 15 / 16 / 17 / 20 px (`--text-xs` to `--text-xl`).
  - 11: hotbar words, crew name tags.
  - 13: status, said lines, chips, notes.
  - 15: base UI and buttons.
  - 16: message text and the composer (16 keeps iOS from zooming).
  - 17: the request and confirm titles.
  - 20: screen titles.
- Line height is 1.45 for body text, 1.35 for titles, 1.2 for headings. Numbers in the status line use tabular figures.

## Palette
- Every colour is still a village palette colour (`--ink` to `--violet`, set by phone.js). The tokens only mix them:
  - `--panel`: a dusk-to-night gradient, lit from the top.
  - `--well`: a sunken ink-night for inputs, the status line and the hotbar tray.
  - `--edge` / `--edge-strong`: mist at 20% / 34% for 1px hairlines.
  - `--shine`: a 1px white 7% top highlight.
  - `--drop`: a 1px ink line plus a soft shadow.
- Light comes from the scene: a plum sky glow at the top of each screen, a lamp glow under the needs-you road and badge, and panels that glow in their own risk colour.
- Contrast: body cream on night is about 15:1; mist on night/well is about 7:1; ink on lamp and grass is above 9:1. Older turns sit at 0.78 opacity and stay above AA.

## Spacing
- An 8px grid with a 4px half step (`--space-1` to `--space-5` = 4, 8, 12, 16, 24).
- Screens pad 16px on the sides plus the safe-area insets, and 8px top and bottom plus the insets.
- Rows are 8px apart, bubbles 12px, and panels pad 16px.

## Buttons
- Base: 1px border, 4px radius, a top-to-bottom face gradient (`--button-face`), a 1px top highlight, a 3px dark lip and a 2px ink drop (`--button-up`).
- Pressed: sinks 1px and the lip shrinks to 1px (`--button-down`), over 90ms.
- Filled actions keep a solid `background-color` (grass, lamp, violet), with the face gradient on top.
- Deny is dusk with a stone border and cloud text: calm, not red.
- Disabled: flat night, slate border and stone text, with no lip.
- The hotbar's five slots sit in a sunken tray. Their glyphs are lamp; Parallel's is violet.
- The 44px floor (56px for hotbar slots and Allow/Deny) is unchanged.

## Bubbles
- Crew: they hang from the left, on a 3px tab in the agent's colour. The background is tinted 12% with that colour at the top and fades to night. Corners are 2px top-left and 10px elsewhere.
  - The name is an 11px display-caps tag with a 6px colour square.
  - Inline code is a small dark chip with a peach outline.
- You: right-aligned, warm plum-dusk, a faint lamp hairline. Corners are 2px bottom-right and 10px elsewhere.
- A live reply keeps its dashed tab.

## Panels
- The request card and the confirm both use `--panel`, a 2px border in the risk colour (lamp, teal or ember; violet for confirm) and a 6px radius. Around that sit a 1px ink outline, an inner highlight and a soft glow in the same colour.
- The status line is a well: progress on the left, the plan words over two lines before they are cut, and git under them in peach. The dev server shows as a grass dot and port.

## Motion
- Easing is `--glide`, cubic-bezier(0.4, 0, 0.2, 1).
- The chat fades in over 200ms. A request card fades in with a short glow (320ms).
- Opacity and brightness only, never a moving transform, so tap targets measure a full 44px mid-animation.
- Reduced motion turns these off, along with the button sink.
