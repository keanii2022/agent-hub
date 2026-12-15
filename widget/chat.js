// Talking to a house's crew (steps 50, 54 and 55). In the close look, clicking a house
// opens a chat panel docked beside the island (place.js lays it out; step 53):
// the project's plan at the top, then the conversation, then a text box that
// grows a few lines. Enter sends, Shift+Enter starts a new line, Esc closes,
// and the focus goes back to the house. Each send runs the widget's chat command once
// (scripts/hub/house-chat.ts), which hands the message to the crew agent it is
// for, starts that agent in the project's folder and returns at once, saying who
// is on it; while the reply streams, the box asks for it every half second.
// Closing the box only hides it: the reply keeps going and the house keeps
// being watched until it ends. Stop stops it. Anything the reply needs a yes
// for shows as Allow / Deny, answered only by the owner's click.
// Sends, replies and requests make sounds (sounds.js); the header's speaker opens their volume.
// Step 60: a screenshot pasted or dropped into the box goes with the next send,
// and shows as a thumbnail on the owner's turn. Step 60b: a status strip under the
// header, one-tap buttons above the box, Simplify / Elaborate under each reply,
// and a phone link a reply gives pinned at the top with its QR code. Step 60d: a
// Parallel button that asks once, then runs the owner's /parallel on the house's plan.
// Step 62c: glyphs over words. Icon buttons carry their words as names and tooltips, the
// status strip is chips, each crew member's turns carry their cottage colour, older turns dim.
// Step 65: an approval's "!" drains as its clock runs, and its card shows exactly what Allow approves,
// flagged when risky. A stopped or timed-out reply ends on a card with one big Resume. The quick row
// splits safe asks from the costly ones; Parallel is press-and-hold. A send shows who got it, with "send to…".

import { qrModulesOf } from "./qr.js";
import { afplayPlayer, startSounds } from "./sounds.js";
import { SWEEP_MS, startTypingPulse } from "./typing-pulse.js";
import { makeSpace, spacesOf, withSpaceAfter } from "./make-space.js";

const LOOK_ID = "agent-hub-chat-look";
const ASK_EVERY_MS = 500;
const CANT_REACH_WORDS = "The chat couldn't reach the house's crew.";
const FIELD_MOST_LINES = 6;
// A shell command carries about 1 MB in all; the hub refuses far less (4000 letters) with its own words.
// This cap only keeps a huge paste from becoming a command the system can't start.
export const MESSAGE_LETTERS_AT_MOST = 20000;
const TOO_LONG_WORDS = `That's too long for the chat box (${MESSAGE_LETTERS_AT_MOST.toLocaleString("en")} letters at most). Open the full view for it.`;
/** How near the bottom of the history still counts as reading the newest, in pixels. */
const STICK_PX = 24;
// A Parallel run's turns come signed by this session key (talk-to-house.ts); its report asks no single agent, so no chips.
const PARALLEL_SESSION = ":parallel";
const SCREENSHOT_TYPES = ["image/png", "image/jpeg"];
const SCREENSHOT_BYTES_AT_MOST = 5 * 1024 * 1024;
// A shell command carries about 1 MB in all, so a screenshot goes in pieces well under that,
// each a multiple of 4 letters so it is whole base64 on its own.
const SCREENSHOT_PIECE_LETTERS = 600000;
const QR_MODULE_PX = 2;
/** The light border a QR code needs around it to scan, in modules. */
const QR_QUIET_MODULES = 4;
const OWNER_COLOUR = "cloud";
const UNKNOWN_AGENT_COLOUR = "mist";
/** The clock turns red this long before a request is denied. */
const CLOCK_LATE_MS = 3 * 60 * 1000;
/** The ring drains in this many steps, like the village's pixels: smooth would redraw it every check. */
const CLOCK_STEPS = 60;
export const PARALLEL_HOLD_MS = 800;
/** How long "who got it" stays under a send. */
const ROUTED_SHOW_MS = 4000;
// Quick asks that cost more than a look: they sit on the right, in ember outline (with Parallel).
const COSTLY_ASKS = new Set(["commit"]);
const END_GLYPHS = { stopped: "stop", timeout: "timeout", finished: "finished" };
const END_WORDS = { stopped: "Stopped", timeout: "Timed out", finished: "Ended on an error" };

// A dark glass panel beside the pixel village: on purpose the modern side of the screen. A sans for the
// words people say, mono for the machine bits (names, roles, status, steps, pills). Accents come from the
// village's own palette: the signs' cyan and pink, the lamp's warm light, each crew member's cottage colour.
const SANS = `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif`;
const MONO = `ui-monospace, "SF Mono", Menlo, monospace`;
/** Faint film grain over the glass, drawn once from SVG noise. */
const GRAIN = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)'/%3E%3C/svg%3E")`;

/** A palette colour with see-through, for glass and glows. */
function seeThrough(hex, alpha) {
  return `rgba(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")}, ${alpha})`;
}

function lookOf(palette) {
  const glass = seeThrough("#ffffff", 0.05);
  const hairline = seeThrough("#ffffff", 0.09);
  const cyanGlow = seeThrough(palette.cyan, 0.55);
  // Crew colours lifted toward white for words, so even ember and teal read on the dark glass.
  const named = `color-mix(in srgb, var(--agent-colour) 72%, ${palette.cream})`;
  return `
.agent-hub-chat {
  position: fixed;
  z-index: 5;
  isolation: isolate;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px 14px;
  border-radius: 16px;
  background:
    radial-gradient(120% 50% at 50% 0%, ${seeThrough("#ffffff", 0.06)}, transparent 60%),
    linear-gradient(180deg, ${seeThrough(palette.ink, 0.8)}, ${seeThrough("#06050c", 0.92)});
  -webkit-backdrop-filter: blur(22px) saturate(150%);
  backdrop-filter: blur(22px) saturate(150%);
  box-shadow: 0 24px 60px -16px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(0, 0, 0, 0.35), 0 0 48px -20px ${seeThrough(palette.cyan, 0.35)}, 0 0 40px -12px var(--pulse-edge, transparent);
  transition: box-shadow var(--pulse-ms, 400ms) ease-out;
  color: ${palette.cream};
  font: 400 13px/1.45 ${SANS};
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
  text-align: left;
  animation: agent-hub-chat-in 280ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
/* The cool rim light: a 1px edge, cyan from the top corner fading round to the sign pink. */
.agent-hub-chat::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  padding: 1px;
  border-radius: inherit;
  background: linear-gradient(155deg, ${cyanGlow}, ${hairline} 30%, ${seeThrough("#ffffff", 0.04)} 65%, ${seeThrough(palette.pink, 0.4)});
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
  pointer-events: none;
}
.agent-hub-chat::after { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; background: ${GRAIN}; opacity: 0.05; mix-blend-mode: overlay; pointer-events: none; }
@keyframes agent-hub-chat-in { from { opacity: 0; transform: translateY(6px) scale(0.99); } }
@keyframes agent-hub-chat-glide { from { opacity: 0; transform: translateY(6px); } }
/* Surfaced, not popped: out of a blur, sharp a little past halfway. */
@keyframes agent-hub-chat-surface { from { opacity: 0; transform: translateY(10px) scale(0.97); filter: blur(6px); } 60% { filter: blur(0); } }
@keyframes agent-hub-chat-lift { from { opacity: 0; transform: translateY(10px) scale(0.98); box-shadow: 0 0 0 0 transparent; } }
@keyframes agent-hub-chat-word { from { opacity: 0; filter: blur(4px); } }
@keyframes agent-hub-chat-dot { 0%, 100% { opacity: 0.6; transform: scale(0.8); } 50% { opacity: 1; transform: scale(1); } }
@keyframes agent-hub-chat-pulse { 50% { opacity: 0.35; } }
@keyframes agent-hub-chat-shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
@keyframes agent-hub-chat-run { from { background-position: 0 0; } to { background-position: -200% 0; } }
@keyframes agent-hub-chat-blink { 0%, 100% { opacity: 0.4; } 50% { opacity: 1; } }
.agent-hub-chat[hidden] { display: none; }
.agent-hub-chat header { position: relative; display: flex; align-items: center; gap: 6px; padding-bottom: 8px; }
/* A hairline under the header; while the crew works, light runs along it. */
.agent-hub-chat header::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: ${hairline}; }
.agent-hub-chat[data-running="yes"] header::after { background: linear-gradient(90deg, transparent, ${palette.cyan}, ${palette.pink}, transparent, transparent) 0 0 / 200% 100%; animation: agent-hub-chat-run 2.4s linear infinite; }
.agent-hub-chat h2 { flex: 1; min-width: 0; margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font: 600 14px/1.3 ${SANS}; letter-spacing: -0.01em; color: ${palette.cream}; }
.agent-hub-chat .agent-hub-chat-working { display: inline-flex; align-items: center; gap: 6px; min-width: 0; padding: 2px 9px; border: 1px solid color-mix(in srgb, var(--agent-colour) 40%, transparent); border-radius: 999px; background: color-mix(in srgb, var(--agent-colour) 12%, transparent); color: ${named}; font: 500 11px/1.4 ${MONO}; text-shadow: 0 0 10px color-mix(in srgb, var(--agent-colour) 70%, transparent); box-shadow: 0 0 16px -4px color-mix(in srgb, var(--agent-colour) 45%, transparent); animation: agent-hub-chat-glide 240ms ease-out; }
.agent-hub-chat .agent-hub-chat-working::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--agent-colour); box-shadow: 0 0 8px var(--agent-colour); animation: agent-hub-chat-pulse 1.6s ease-in-out infinite; }
.agent-hub-chat .agent-hub-chat-working[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-plan { margin: 0; padding: 2px 0 8px; border-bottom: 1px solid ${hairline}; color: ${palette.mist}; font: 400 11.5px/1.45 ${MONO}; }
/* Two lines at most, then clipped with no "…"; the whole line is in its title. */
.agent-hub-chat .agent-hub-chat-plan p { margin: 0 0 1px; max-height: 2.9em; overflow: hidden; overflow-wrap: anywhere; }
.agent-hub-chat .agent-hub-chat-plan p:first-child { color: ${palette.lamp}; }
.agent-hub-chat .agent-hub-chat-plan p:nth-child(2) { color: ${palette.cream}; }
.agent-hub-chat .agent-hub-glyph { display: inline-block; flex: none; position: relative; vertical-align: -1px; }
.agent-hub-chat .agent-hub-glyph i { position: absolute; left: 0; top: 0; }
/* The history fades a little toward the top, so the newest exchange holds the eye. */
.agent-hub-chat ol { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0 -6px 0 0; padding: 10px 6px 2px 0; -webkit-mask: linear-gradient(transparent, #000 18px); mask: linear-gradient(transparent, #000 18px); scrollbar-width: thin; scrollbar-color: ${hairline} transparent; }
.agent-hub-chat ol::-webkit-scrollbar { width: 6px; }
.agent-hub-chat ol > li.agent-hub-chat-space { width: 100%; max-width: none; height: calc(100% + 10px); margin: 0; padding: 0; border: 0; background: none; box-shadow: none; -webkit-backdrop-filter: none; backdrop-filter: none; display: flex; align-items: flex-start; justify-content: center; border-top: 1px dashed ${hairline}; }
.agent-hub-chat ol > li.agent-hub-chat-space span { margin-top: 4px; color: ${palette.mist}; font-size: 10px; letter-spacing: 0.04em; opacity: 0.7; }
.agent-hub-chat ol::-webkit-scrollbar-thumb { border-radius: 3px; background: ${seeThrough("#ffffff", 0.14)}; }
.agent-hub-chat[data-loaded="yes"] ol:empty { flex: 0; }
/* Cool for them, warm for you: crew turns are steel glass with a breath of their colour, the owner's are plum warmed by the lamp. */
.agent-hub-chat li { width: fit-content; max-width: 86%; box-sizing: border-box; margin: 0 0 6px; padding: 6px 11px 7px; border: 1px solid ${seeThrough("#ffffff", 0.08)}; border-radius: 14px 14px 14px 6px; background: linear-gradient(180deg, color-mix(in srgb, var(--agent-colour) 6%, ${seeThrough(palette.mist, 0.09)}), ${seeThrough(palette.mist, 0.05)}); box-shadow: inset 0 1px 0 ${seeThrough("#ffffff", 0.06)}; white-space: pre-wrap; overflow-wrap: anywhere; color: ${palette.cloud}; font-size: 12.5px; }
.agent-hub-chat li[data-who="you"] { margin-left: auto; border-color: ${seeThrough(palette.peach, 0.14)}; border-radius: 14px 14px 6px 14px; background: linear-gradient(180deg, ${seeThrough(palette.mauve, 0.42)}, ${seeThrough(palette.plum, 0.5)}); }
/* Older turns recede: smaller and quieter, still easy to read when looking back. A bubble stays put across updates, so the change glides. */
.agent-hub-chat li { transition: font-size 320ms ease-out, color 320ms ease-out, background 320ms ease-out, border-color 320ms ease-out, box-shadow 320ms ease-out; }
.agent-hub-chat li[data-age="older"] { font-size: 12px; color: ${palette.mist}; }
.agent-hub-chat li[data-age="older"][data-who="you"] { color: ${palette.cloud}; }
.agent-hub-chat li[data-age="current"] { font-size: 13.5px; line-height: 1.5; color: ${palette.cream}; box-shadow: 0 8px 22px -12px rgba(0, 0, 0, 0.6), inset 0 1px 0 ${seeThrough("#ffffff", 0.08)}; }
.agent-hub-chat li[data-age="current"][data-who="you"] { border-color: ${seeThrough(palette.peach, 0.28)}; background: radial-gradient(120% 140% at 100% 0%, ${seeThrough(palette.lamp, 0.16)}, transparent 55%), linear-gradient(180deg, ${palette.mauve}, ${palette.plum}); box-shadow: 0 8px 22px -12px ${palette.plum}, inset 0 1px 0 ${seeThrough(palette.peach, 0.25)}; }
.agent-hub-chat li[data-newest="yes"] { border-color: color-mix(in srgb, var(--agent-colour) 38%, ${seeThrough("#ffffff", 0.1)}); background: linear-gradient(180deg, color-mix(in srgb, var(--agent-colour) 9%, ${seeThrough(palette.mist, 0.12)}), ${seeThrough(palette.mist, 0.06)}); box-shadow: 0 0 22px -12px var(--agent-colour), 0 8px 22px -12px rgba(0, 0, 0, 0.6), inset 0 1px 0 ${seeThrough("#ffffff", 0.08)}; }
.agent-hub-chat li[data-fresh="yes"] { animation: agent-hub-chat-surface 420ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.agent-hub-chat li[data-fresh="yes"][data-who="you"] { transform-origin: 100% 100%; }
.agent-hub-chat .agent-hub-chat-word { animation: agent-hub-chat-word 350ms ease-out both; }
.agent-hub-chat li b { display: flex; align-items: center; gap: 0; margin-bottom: 2px; font: 600 11px/1.4 ${MONO}; color: ${named}; white-space: nowrap; }
.agent-hub-chat li b span { white-space: pre; font-weight: 400; color: ${palette.mist}; }
.agent-hub-chat li[data-who="clock"] { margin: 2px auto 8px; padding: 0; border: 0; background: none; box-shadow: none; font-size: 11.5px; color: ${palette.cloud}; opacity: 0.75; }
.agent-hub-chat li[data-who="you"] b { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.agent-hub-chat li strong { font-weight: 600; color: ${palette.cream}; }
.agent-hub-chat li code { padding: 0 4px; border-radius: 4px; background: ${seeThrough("#ffffff", 0.07)}; font: 0.9em ${MONO}; color: ${palette.peach}; }
.agent-hub-chat .agent-hub-chat-bullet { display: block; padding-left: 14px; text-indent: -10px; }
.agent-hub-chat .agent-hub-chat-bullet::before { content: "• "; color: ${palette.mist}; }
.agent-hub-chat li img { display: block; max-width: 120px; max-height: 90px; margin-top: 6px; border-radius: 8px; border: 1px solid ${hairline}; }
.agent-hub-chat .agent-hub-chat-typing { display: inline-flex; gap: 4px; margin-left: 8px; }
.agent-hub-chat .agent-hub-chat-typing i { width: 5px; height: 5px; border-radius: 50%; background: var(--agent-colour); box-shadow: 0 0 6px var(--agent-colour); animation: agent-hub-chat-dot 1s ease-in-out infinite; }
.agent-hub-chat .agent-hub-chat-typing i:nth-child(2) { animation-delay: 0.16s; }
.agent-hub-chat .agent-hub-chat-typing i:nth-child(3) { animation-delay: 0.32s; }
.agent-hub-chat .agent-hub-chat-empty { display: none; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: ${palette.stone}; }
.agent-hub-chat[data-loaded="yes"] ol:empty + .agent-hub-chat-empty { display: flex; }
.agent-hub-chat .agent-hub-chat-attached { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 10px; background: ${glass}; color: ${palette.cloud}; font: 11px/1.4 ${MONO}; }
.agent-hub-chat .agent-hub-chat-attached[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-attached img { max-width: 48px; max-height: 36px; border-radius: 6px; border: 1px solid ${hairline}; }
.agent-hub-chat .agent-hub-chat-attached span { flex: 1; }
.agent-hub-chat .agent-hub-chat-said { display: flex; align-items: center; gap: 8px; margin: 0; min-height: 1.45em; color: ${palette.mist}; font: 11px/1.45 ${MONO}; }
.agent-hub-chat .agent-hub-chat-said[data-busy="yes"] { color: transparent; background: linear-gradient(90deg, ${palette.mist} 0%, ${palette.mist} 35%, ${palette.cream} 50%, ${palette.mist} 65%, ${palette.mist} 100%) 0 0 / 200% 100%; -webkit-background-clip: text; background-clip: text; animation: agent-hub-chat-shimmer 2.2s linear infinite; }
.agent-hub-chat .agent-hub-chat-said[data-busy="yes"]:not(:empty)::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: ${palette.cyan}; box-shadow: 0 0 8px ${palette.cyan}; animation: agent-hub-chat-pulse 1.4s ease-in-out infinite; }
.agent-hub-chat form { display: flex; align-items: stretch; gap: 6px; }
.agent-hub-chat textarea {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  margin: 0;
  padding: 7px 10px;
  resize: none;
  overflow-y: auto;
  appearance: none;
  border: 1px solid ${hairline};
  border-radius: 12px;
  background: ${palette.night};
  box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.45);
  color: ${palette.cream};
  font: 400 13px/1.45 ${SANS};
  transition: border-color var(--pulse-ms, 160ms) ease-out, box-shadow var(--pulse-ms, 160ms) ease-out;
}
.agent-hub-chat textarea::placeholder { color: ${palette.mist}; }
.agent-hub-chat textarea:focus { outline: none; border-color: ${seeThrough(palette.cyan, 0.6)}; box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.45), 0 0 0 3px ${seeThrough(palette.cyan, 0.15)}; }
/* The typing pulse (typing-pulse.js): each key a soft beat in the band, a send one sweep round, the band spinning past 75 wpm. */
@property --pulse-hue { syntax: "<angle>"; initial-value: 0deg; inherits: false; }
@keyframes agent-hub-chat-hue { to { --pulse-hue: 360deg; } }
.agent-hub-chat[data-typing="yes"] textarea, .agent-hub-chat[data-sweep="yes"] textarea { border-color: var(--pulse-colour); box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.45), 0 0 var(--pulse-glow) var(--pulse-glow-colour); }
.agent-hub-chat[data-rainbow="yes"] textarea, .agent-hub-chat[data-sweep="yes"] textarea { border-color: transparent; background-image: linear-gradient(${palette.night}, ${palette.night}), conic-gradient(from var(--pulse-hue), ${palette.cyan}, ${palette.pink}, ${palette.lamp}, ${palette.grass}, ${palette.cyan}); background-origin: border-box; background-clip: padding-box, border-box; }
.agent-hub-chat .agent-hub-chat-pulse-rim { position: absolute; inset: 0; z-index: 2; padding: 5px; border-radius: inherit; pointer-events: none; opacity: 0; filter: drop-shadow(0 0 calc(var(--pulse-glow, 0px) * 3) var(--pulse-glow-colour, transparent)); transition: opacity var(--pulse-ms, 200ms) ease-out; -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); background: var(--pulse-colour, transparent); }
.agent-hub-chat[data-typing="yes"] .agent-hub-chat-pulse-rim, .agent-hub-chat[data-sweep="yes"] .agent-hub-chat-pulse-rim, .agent-hub-chat[data-rainbow="yes"] .agent-hub-chat-pulse-rim { opacity: 1; }
.agent-hub-chat[data-rainbow="yes"] .agent-hub-chat-pulse-rim, .agent-hub-chat[data-sweep="yes"] .agent-hub-chat-pulse-rim { background: conic-gradient(from var(--pulse-hue), ${palette.cyan}, ${palette.pink}, ${palette.lamp}, ${palette.grass}, ${palette.cyan}); }
.agent-hub-chat[data-rainbow="yes"] .agent-hub-chat-pulse-rim { animation: agent-hub-chat-hue 2.5s linear infinite; }
.agent-hub-chat[data-sweep="yes"] .agent-hub-chat-pulse-rim { animation: agent-hub-chat-hue ${SWEEP_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.agent-hub-chat[data-typing="yes"], .agent-hub-chat[data-sweep="yes"] { box-shadow: 0 24px 60px -16px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(0, 0, 0, 0.35), 0 0 calc(var(--pulse-glow, 0px) * 16) calc(var(--pulse-glow, 0px) * 4) var(--pulse-glow-colour, transparent), 0 0 calc(var(--pulse-glow, 0px) * 4) calc(var(--pulse-glow, 0px) * 1) var(--pulse-colour, transparent), inset 0 0 calc(var(--pulse-glow, 0px) * 10) var(--pulse-glow-colour, transparent); }
.agent-hub-chat[data-rainbow="yes"] textarea { animation: agent-hub-chat-hue 2.5s linear infinite; }
.agent-hub-chat[data-sweep="yes"] textarea { animation: agent-hub-chat-hue ${SWEEP_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1); }
/* The spark thread: from the working agent's name in the header, down the panel's edge, into their reply. */
.agent-hub-chat .agent-hub-chat-thread { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; z-index: 1; }
.agent-hub-chat .agent-hub-chat-thread[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-thread path { fill: none; stroke: var(--agent-colour); stroke-linecap: round; stroke-linejoin: round; }
.agent-hub-chat .agent-hub-chat-thread path:first-child { stroke-width: 1; opacity: 0.22; }
.agent-hub-chat .agent-hub-chat-thread path:last-child { stroke-width: 2; stroke-dasharray: 2.5 97.5; filter: drop-shadow(0 0 3px var(--agent-colour)); animation: agent-hub-chat-spark 2.6s linear infinite; }
@keyframes agent-hub-chat-spark { from { stroke-dashoffset: 100; } to { stroke-dashoffset: 0; } }
.agent-hub-chat button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 24px;
  padding: 2px 10px;
  border: 1px solid ${hairline};
  border-radius: 9px;
  background: ${glass};
  color: ${palette.cream};
  font: 500 11.5px/1.3 ${MONO};
  cursor: pointer;
  transition: transform 110ms ease-out, box-shadow 160ms, border-color 160ms, background-color 160ms, color 160ms;
}
.agent-hub-chat button:hover { border-color: ${seeThrough(palette.cyan, 0.45)}; box-shadow: 0 0 14px -4px ${seeThrough(palette.cyan, 0.6)}; color: ${palette.cream}; }
.agent-hub-chat button:active:not([aria-disabled="true"]) { transform: translateY(1px) scale(0.97); box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.5); }
.agent-hub-chat button[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-icon { min-width: 26px; padding: 2px 6px; line-height: 0; }
.agent-hub-chat header .agent-hub-chat-icon { min-height: 26px; border-color: transparent; border-radius: 50%; background: transparent; color: ${palette.cloud}; }
.agent-hub-chat header .agent-hub-chat-icon:hover { border-color: ${hairline}; background: ${glass}; color: ${palette.cream}; }
.agent-hub-chat form button { min-width: 38px; border-radius: 12px; }
.agent-hub-chat form button[type="submit"] { border-color: ${palette.cyan}; background: linear-gradient(180deg, ${palette.cyan}, ${palette.teal}); color: ${palette.ink}; box-shadow: 0 0 16px -6px ${palette.cyan}, inset 0 1px 0 ${seeThrough("#ffffff", 0.35)}; }
.agent-hub-chat form button[type="submit"]:hover { box-shadow: 0 0 20px -4px ${palette.cyan}, inset 0 1px 0 ${seeThrough("#ffffff", 0.35)}; color: ${palette.ink}; }
.agent-hub-chat form .agent-hub-chat-stop { border-color: ${palette.ember}; background: ${palette.ember}; color: ${palette.cream}; box-shadow: 0 0 16px -6px ${palette.ember}; }
.agent-hub-chat form .agent-hub-chat-stop:hover { border-color: ${palette.sunset}; background: ${palette.sunset}; box-shadow: 0 0 18px -4px ${palette.ember}; color: ${palette.cream}; }
.agent-hub-chat .agent-hub-chat-sounds[data-on="no"] { color: ${palette.mist}; }
.agent-hub-chat header .agent-hub-chat-sounds[aria-expanded="true"] { border-color: ${hairline}; background: ${glass}; }
.agent-hub-chat .agent-hub-chat-volume { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border: 1px solid ${hairline}; border-radius: 12px; background: ${glass}; color: ${palette.cloud}; animation: agent-hub-chat-glide 200ms ease-out; }
.agent-hub-chat .agent-hub-chat-volume[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-volume output { min-width: 4ch; text-align: right; color: ${palette.cream}; font: 11px ${MONO}; }
.agent-hub-chat input[type="range"] { flex: 1; min-width: 0; height: 16px; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; }
.agent-hub-chat input[type="range"]::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, ${palette.cyan} var(--volume, 50%), ${seeThrough("#ffffff", 0.12)} var(--volume, 50%)); }
.agent-hub-chat input[type="range"]::-webkit-slider-thumb { width: 14px; height: 14px; margin-top: -5px; border: 2px solid ${palette.ink}; border-radius: 50%; background: ${palette.cream}; box-shadow: 0 0 10px ${seeThrough(palette.cyan, 0.6)}; -webkit-appearance: none; appearance: none; }
.agent-hub-chat input[type="range"]:focus-visible { outline: 2px solid ${palette.cyan}; outline-offset: 2px; }
.agent-hub-chat .agent-hub-chat-approvals { display: flex; flex-direction: column; gap: 8px; }
.agent-hub-chat .agent-hub-chat-approvals:empty { display: none; }
/* Glass cards with a glowing edge in their risk colour: green to look, lamp to change, ember for anything risky. */
.agent-hub-chat .agent-hub-chat-approval { --risk: ${palette.lamp}; display: flex; flex-direction: column; gap: 8px; padding: 10px; border: 1px solid color-mix(in srgb, var(--risk) 55%, transparent); border-radius: 14px; background: linear-gradient(180deg, color-mix(in srgb, var(--risk) 8%, ${seeThrough(palette.night, 0.85)}), ${seeThrough(palette.ink, 0.9)}); box-shadow: 0 0 24px -8px color-mix(in srgb, var(--risk) 60%, transparent), 0 12px 28px -14px rgba(0, 0, 0, 0.8), inset 0 1px 0 ${seeThrough("#ffffff", 0.06)}; animation: agent-hub-chat-lift 340ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.agent-hub-chat .agent-hub-chat-approvals .agent-hub-chat-approval:not([data-fresh="yes"]) { animation: none; }
.agent-hub-chat .agent-hub-chat-approval[data-risk="read"] { --risk: ${palette.grass}; }
.agent-hub-chat .agent-hub-chat-approval[data-risk="risky"] { --risk: ${palette.ember}; }
.agent-hub-chat .agent-hub-chat-approval[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-approval p { display: flex; align-items: flex-start; gap: 10px; margin: 0; overflow-wrap: anywhere; color: ${palette.cream}; }
.agent-hub-chat .agent-hub-chat-approval p .agent-hub-glyph { margin-top: 3px; color: ${palette.lamp}; }
.agent-hub-chat .agent-hub-chat-approval p strong { font-weight: 600; color: color-mix(in srgb, var(--agent-colour, ${palette.cream}) 72%, ${palette.cream}); }
.agent-hub-chat .agent-hub-chat-approval p .agent-hub-chat-icon { flex: none; margin-left: auto; }
.agent-hub-chat .agent-hub-chat-approval pre { max-height: 160px; margin: 0; padding: 6px 10px; overflow: auto; border: 1px solid ${hairline}; border-radius: 8px; background: ${seeThrough("#000000", 0.35)}; color: ${palette.cream}; font: 11.5px/1.45 ${MONO}; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-hub-chat .agent-hub-chat-approval pre[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-approval div { display: flex; gap: 8px; }
.agent-hub-chat .agent-hub-chat-approval div button { flex: 1; min-height: 30px; border-radius: 10px; }
.agent-hub-chat .agent-hub-chat-approval .agent-hub-chat-yes { border-color: ${palette.grass}; background: ${palette.grass}; color: ${palette.ink}; }
.agent-hub-chat .agent-hub-chat-approval .agent-hub-chat-yes:hover { border-color: ${palette.lime}; background: ${palette.lime}; color: ${palette.ink}; box-shadow: 0 0 16px -4px ${palette.grass}; }
/* Filled green only when Allow just lets it look; outlined for anything that changes something. */
.agent-hub-chat .agent-hub-chat-approval:not([data-risk="read"]) .agent-hub-chat-yes { background: transparent; color: ${palette.grass}; }
.agent-hub-chat .agent-hub-chat-approval:not([data-risk="read"]) .agent-hub-chat-yes:hover { background: ${seeThrough(palette.grass, 0.1)}; color: ${palette.lime}; }
.agent-hub-chat .agent-hub-chat-approval code { padding: 0 5px; border: 1px solid ${hairline}; border-radius: 5px; background: ${seeThrough("#000000", 0.35)}; color: ${palette.cream}; font: 0.92em ${MONO}; white-space: pre-wrap; }
.agent-hub-chat .agent-hub-chat-clock { position: relative; flex: none; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; margin: -3px 0; color: ${palette.lamp}; }
.agent-hub-chat .agent-hub-chat-clock::before { content: ""; position: absolute; inset: 0; border-radius: 50%; background: conic-gradient(currentColor calc(var(--left, 1) * 360deg), ${seeThrough("#ffffff", 0.1)} 0); -webkit-mask: radial-gradient(circle, transparent 8.5px, #000 9px); mask: radial-gradient(circle, transparent 8.5px, #000 9px); filter: drop-shadow(0 0 3px currentColor); }
.agent-hub-chat .agent-hub-chat-approval p .agent-hub-chat-clock .agent-hub-glyph { margin-top: 0; color: inherit; }
.agent-hub-chat .agent-hub-chat-clock[data-late="yes"] { color: ${palette.ember}; }
.agent-hub-chat .agent-hub-chat-end { display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 12px; border: 1px solid ${seeThrough(palette.ember, 0.45)}; border-radius: 14px; background: ${seeThrough(palette.night, 0.7)}; box-shadow: 0 0 20px -10px ${palette.ember}; color: ${palette.cloud}; font: 11.5px/1.4 ${MONO}; animation: agent-hub-chat-lift 300ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.agent-hub-chat .agent-hub-chat-end[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-end > .agent-hub-glyph { color: ${palette.ember}; }
.agent-hub-chat .agent-hub-chat-end span { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.agent-hub-chat .agent-hub-chat-end button { min-height: 30px; padding: 2px 16px; border-color: ${palette.lamp}; border-radius: 10px; background: ${palette.lamp}; color: ${palette.ink}; box-shadow: 0 0 16px -6px ${palette.lamp}; }
.agent-hub-chat .agent-hub-chat-end button:hover { border-color: ${palette.peach}; background: ${palette.peach}; color: ${palette.ink}; box-shadow: 0 0 20px -4px ${palette.lamp}; }
.agent-hub-chat .agent-hub-chat-routed { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: -4px 0 0; color: ${named}; font: 11px/1.4 ${MONO}; animation: agent-hub-chat-glide 200ms ease-out; }
.agent-hub-chat .agent-hub-chat-routed[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-routed > i { width: 6px; height: 6px; border-radius: 50%; background: var(--agent-colour); box-shadow: 0 0 6px var(--agent-colour); }
.agent-hub-chat .agent-hub-chat-routed .agent-hub-chat-icon { min-height: 20px; border-color: ${hairline}; border-radius: 999px; background: ${glass}; color: ${palette.cloud}; }
.agent-hub-chat .agent-hub-chat-picker { display: flex; flex-wrap: wrap; gap: 4px; flex-basis: 100%; }
.agent-hub-chat .agent-hub-chat-picker[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-picker button { min-height: 22px; padding: 0 10px; border-radius: 999px; color: ${named}; font-size: 11px; font-weight: 400; }
.agent-hub-chat .agent-hub-chat-picker button::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--agent-colour); }
.agent-hub-chat .agent-hub-chat-approval .agent-hub-chat-no { background: transparent; color: ${palette.cloud}; }
.agent-hub-chat .agent-hub-chat-approval .agent-hub-chat-no:hover { border-color: ${palette.ember}; box-shadow: 0 0 14px -4px ${palette.ember}; color: ${palette.cream}; }
.agent-hub-chat button[aria-disabled="true"] { opacity: 0.5; cursor: progress; box-shadow: none; }
.agent-hub-chat .agent-hub-chat-approval .agent-hub-chat-yes[data-unread="yes"] { cursor: not-allowed; }
.agent-hub-chat .agent-hub-chat-status { display: flex; flex-wrap: wrap; gap: 4px; margin: -2px 0 0; color: ${palette.cloud}; font: 11px/1.4 ${MONO}; }
.agent-hub-chat .agent-hub-chat-status[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-status > span { display: inline-flex; align-items: center; gap: 5px; padding: 1px 8px; border: 1px solid ${seeThrough("#ffffff", 0.07)}; border-radius: 999px; background: ${seeThrough("#ffffff", 0.035)}; white-space: nowrap; }
.agent-hub-chat .agent-hub-chat-status [data-tone="ok"] { color: ${palette.grass}; }
.agent-hub-chat .agent-hub-chat-status [data-tone="warn"] { color: ${palette.sunset}; }
.agent-hub-chat .agent-hub-chat-status [data-tone="off"] { color: ${palette.mist}; }
.agent-hub-chat .agent-hub-chat-status [data-tone="live"] { color: ${palette.lamp}; }
.agent-hub-chat .agent-hub-chat-status [data-tone="fun"] { color: ${palette.cyan}; }
.agent-hub-chat .agent-hub-chat-status [data-tone="live"] .agent-hub-glyph { animation: agent-hub-chat-blink 1.2s ease-in-out infinite; }
.agent-hub-chat .agent-hub-chat-status .agent-hub-chat-unseen, .agent-hub-chat .agent-hub-chat-unseen { position: absolute; width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.agent-hub-chat .agent-hub-chat-pinned { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid ${seeThrough(palette.cyan, 0.4)}; border-radius: 14px; background: ${seeThrough(palette.night, 0.7)}; box-shadow: 0 0 20px -10px ${palette.cyan}; font: 11.5px/1.4 ${MONO}; animation: agent-hub-chat-lift 300ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.agent-hub-chat .agent-hub-chat-pinned[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-pinned > .agent-hub-glyph { align-self: flex-start; margin-top: 3px; color: ${palette.cyan}; }
.agent-hub-chat .agent-hub-chat-pinned canvas { flex: none; border-radius: 6px; image-rendering: pixelated; }
.agent-hub-chat .agent-hub-chat-pinned span { flex: 1; min-width: 0; overflow-wrap: anywhere; color: ${palette.cream}; -webkit-user-select: all; user-select: all; }
.agent-hub-chat .agent-hub-chat-pinned button { align-self: flex-start; }
/* Two groups: looks on the left, costly asks on the right behind a divider; on a narrow panel the right one wraps, still on the right. */
.agent-hub-chat .agent-hub-chat-quick { display: flex; flex-wrap: wrap; gap: 6px 16px; }
.agent-hub-chat .agent-hub-chat-quick > div { display: flex; flex-wrap: wrap; gap: 6px; }
.agent-hub-chat .agent-hub-chat-quick > div:last-child { margin-left: auto; padding-left: 12px; border-left: 1px solid ${hairline}; }
.agent-hub-chat .agent-hub-chat-quick button { min-height: 28px; padding: 2px 11px; border-radius: 999px; color: ${palette.cloud}; font-size: 11px; font-weight: 500; }
.agent-hub-chat .agent-hub-chat-quick .agent-hub-glyph { color: ${palette.mist}; }
/* No dead end: once a reply is done, Next step is lit as the way on. */
.agent-hub-chat[data-loaded="yes"]:not([data-running="yes"]) ol:not(:empty) ~ .agent-hub-chat-quick [data-ask="next"] { border-color: ${seeThrough(palette.cyan, 0.55)}; background: ${seeThrough(palette.cyan, 0.1)}; color: ${palette.cream}; box-shadow: 0 0 14px -5px ${palette.cyan}; }
.agent-hub-chat[data-loaded="yes"]:not([data-running="yes"]) ol:not(:empty) ~ .agent-hub-chat-quick [data-ask="next"] .agent-hub-glyph { color: ${palette.cyan}; }
.agent-hub-chat .agent-hub-chat-quick .agent-hub-chat-costly { border-color: ${seeThrough(palette.ember, 0.75)}; background-color: transparent; }
.agent-hub-chat .agent-hub-chat-quick .agent-hub-chat-costly:hover { border-color: ${palette.ember}; box-shadow: 0 0 14px -4px ${palette.ember}; }
.agent-hub-chat .agent-hub-chat-quick .agent-hub-chat-costly .agent-hub-glyph { color: ${palette.ember}; }
/* Parallel fills ember while it is held; a plain click does nothing. */
.agent-hub-chat .agent-hub-chat-quick [data-ask="parallel"] { background-image: linear-gradient(${palette.ember}, ${palette.ember}); background-repeat: no-repeat; background-size: 0% 100%; }
.agent-hub-chat .agent-hub-chat-quick [data-ask="parallel"][data-holding="yes"] { background-size: 100% 100%; transition: background-size ${PARALLEL_HOLD_MS}ms linear; }
.agent-hub-chat .agent-hub-chat-quick [data-ask="parallel"][data-holding="yes"] .agent-hub-glyph { color: ${palette.cream}; }
.agent-hub-chat .agent-hub-chat-approval .agent-hub-chat-preview { display: inline-flex; align-items: center; gap: 4px; color: ${palette.cream}; font-family: ${MONO}; }
.agent-hub-chat .agent-hub-chat-approval .agent-hub-chat-preview .agent-hub-glyph { margin-top: 0; }
.agent-hub-chat .agent-hub-chat-approval .agent-hub-chat-preview:last-child .agent-hub-glyph { color: ${palette.ember}; }
.agent-hub-chat .agent-hub-chat-chips { display: flex; gap: 6px; margin-top: 6px; white-space: normal; }
.agent-hub-chat .agent-hub-chat-chips button { min-height: 22px; padding: 0 10px; border-radius: 999px; background: ${seeThrough("#000000", 0.2)}; color: ${palette.cloud}; font-size: 11px; font-weight: 400; }
.agent-hub-chat button:focus-visible { outline: 2px solid ${palette.cyan}; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .agent-hub-chat, .agent-hub-chat *, .agent-hub-chat::before, .agent-hub-chat header::after { animation: none !important; transition: none !important; }
  .agent-hub-chat .agent-hub-chat-typing, .agent-hub-chat .agent-hub-chat-thread { display: none; }
  .agent-hub-chat .agent-hub-chat-said[data-busy="yes"] { color: ${palette.mist}; background: none; }
}
`;
}

// The panel's glyphs (step 62c), drawn on a 7 by 7 grid like the speaker below.
export const GLYPH_SIZE = 7;
const GLYPH_PIXEL = 2;
const HINT_GLYPH_PIXEL = 4;
export const GLYPH_ROWS = {
  next: ["#....#.", "##...#.", "###..#.", "####.#.", "###..#.", "##...#.", "#....#."],
  left: [".......", "#.#####", ".......", "#.#####", ".......", "#.#####", "......."],
  commit: ["#######", "...#...", "..###..", ".#.#.#.", "...#...", "...#...", "...#..."],
  phone: [".#####.", ".#...#.", ".#...#.", ".#...#.", ".#...#.", ".#.#.#.", ".#####."],
  parallel: ["....###", "...#...", "..#....", "#######", "..#....", "...#...", "....###"],
  resume: [".#.....", ".##....", ".###...", ".####..", ".###...", ".##....", ".#....."],
  send: ["...#...", "....#..", ".....#.", "#######", ".....#.", "....#..", "...#..."],
  stop: [".......", ".#####.", ".#####.", ".#####.", ".#####.", ".#####.", "......."],
  close: ["#.....#", ".#...#.", "..#.#..", "...#...", "..#.#..", ".#...#.", "#.....#"],
  allow: [".......", "......#", ".....#.", "#...#..", ".#.#...", "..#....", "......."],
  terminal: ["#......", ".#.....", "..#....", ".#.....", "#......", ".......", "...####"],
  timeout: ["#######", ".#...#.", "..#.#..", "...#...", "..#.#..", ".#...#.", "#######"],
  finished: ["#......", "####...", "#######", "####...", "#......", "#......", "#......"],
  step: ["#####..", "#####..", "#####..", "#......", "#......", "#......", "#......"],
  changed: ["####...", "#..##..", "#...##.", "#....#.", "#....#.", "#....#.", "######."],
  branch: [".#...#.", ".#...#.", ".#..#..", ".#.#...", ".##....", ".#.....", ".#....."],
  server: ["#######", "#...#.#", "#######", ".......", "#######", "#...#.#", "#######"],
  crew: ["..###..", "..###..", ".......", ".#####.", ".#####.", ".#####.", ".#...#."],
  ask: ["..###..", "..###..", "..###..", "..###..", ".......", "..###..", "..###.."],
  bubble: ["#######", "#.....#", "#.#.#.#", "#.....#", "#######", ".##....", ".#....."],
  down: ["...#...", "...#...", "...#...", "#..#..#", ".#.#.#.", "..###..", "...#..."],
  more: [".......", ".......", ".......", "##.#.##", "##.#.##", ".......", "......."],
  space: ["#######", ".......", "...#...", "..###..", ".#.#.#.", "...#...", "......."],
};
const QUICK_GLYPHS = { next: "next", left: "left", commit: "commit", phone: "phone" };

/** A glyph's lit squares as [x, y] pairs, read off its rows. */
export function glyphPixelsOf(name) {
  return GLYPH_ROWS[name].flatMap((row, y) => [...row].flatMap((mark, x) => (mark === "#" ? [[x, y]] : [])));
}

/**
 * The status strip's line as chips: "Step 2 · 1 changed · not pushed yet · server :3000 up"
 * becomes a flag 2, a file 1, an arrow up and a server :3000, each with its words as a tooltip.
 * `tone` colours the chip: "ok", "warn", "off", "live", or "plain".
 * @param {string} line
 * @returns {{ glyph: string | null, text: string, words: string, tone: string }[]}
 */
export function statusChipsOf(line) {
  const parallel = /^parallel · (\d+) working$/.exec(line);
  if (parallel) return [{ glyph: null, text: `${parallel[1]} agents working`, words: line, tone: "live" }];
  return line.split(" · ").flatMap((words) => {
    let match;
    // The step is already in the plan line above; no git and no server say nothing worth reading.
    if (/^Step /.test(words) || words === "no git" || words === "no server") return [];
    if ((match = /^(\d+) changed$/.exec(words))) return [{ glyph: null, text: `${match[1]} ${match[1] === "1" ? "file" : "files"} changed, not saved`, words, tone: "warn" }];
    if ((match = /^(\d+) to push$/.exec(words))) return [{ glyph: null, text: `${match[1]} ${match[1] === "1" ? "save" : "saves"} not on GitHub`, words, tone: "warn" }];
    if (words === "not pushed yet") return [{ glyph: null, text: "not on GitHub yet", words, tone: "warn" }];
    if (words === "pushed") return [{ glyph: null, text: "all on GitHub", words, tone: "ok" }];
    if (/^server :\d+ up$/.test(words)) return [{ glyph: null, text: "site running", words, tone: "ok" }];
    if (/^(\d+ saves? today|\d+-day streak|day \d+|[\d,]+ saves? total)$/.test(words)) return [{ glyph: null, text: words, words, tone: "fun" }];
    return [{ glyph: null, text: words, words, tone: "plain" }];
  });
}

/** The crew member's own colour, as their cottage door and head stripe show it; a quiet grey for anyone else, such as a Parallel run. */
export function agentColourOf(agent, cottages, palette) {
  const cottage = cottages.find((each) => each.name === agent);
  return palette[cottage?.colour ?? UNKNOWN_AGENT_COLOUR];
}

/**
 * How each turn stands out: the current exchange (from the owner's last message on) is "current",
 * all before it "older". `newest` marks the latest reply to that message, `live` the reply still coming,
 * and `latestReply` the last reply of all, which carries Simplify / Elaborate once nothing runs.
 * @param {{ who: string }[]} turns
 * @param {boolean} isRunning
 * @returns {{ age: "current" | "older", newest: boolean, live: boolean, latestReply: boolean }[]}
 */
export function turnLooksOf(turns, isRunning) {
  const whos = turns.map((turn) => turn.who);
  // A clock-started build opens an exchange the way Keani's own message does.
  const currentFrom = Math.max(0, whos.lastIndexOf("you"), whos.lastIndexOf("clock"));
  const latestAgentAt = whos.lastIndexOf("agent");
  return turns.map((turn, at) => ({
    age: at >= currentFrom ? "current" : "older",
    newest: at === latestAgentAt && at >= currentFrom,
    live: isRunning && turn.who === "agent" && at === turns.length - 1,
    latestReply: at === latestAgentAt,
  }));
}

/**
 * Whether the conversation should land on its newest turn after an update: always the first time,
 * and when a phone link has just pinned (it was asked for, and its turn is the newest); otherwise
 * only for someone already reading the bottom, measured before the update moved anything.
 */
export function sticksToNewest({ firstShow, gapBeforePx, pinAppeared }) {
  return firstShow || pinAppeared || gapBeforePx <= STICK_PX;
}

/**
 * An approval's clock: the share of its wait still left, in whole ring steps (rounded up, so a fresh
 * request shows a full ring), and whether it is in its last three minutes.
 * @returns {{ left: number, late: boolean }}
 */
export function clockOf(askedAt, nowMs, timeoutMs) {
  const leftMs = Math.min(timeoutMs, Math.max(0, Date.parse(askedAt) + timeoutMs - nowMs));
  if (Number.isNaN(leftMs)) return { left: 1, late: false };
  return { left: Math.ceil((leftMs / timeoutMs) * CLOCK_STEPS) / CLOCK_STEPS, late: leftMs <= CLOCK_LATE_MS };
}

/**
 * The approval card's text in its parts: who, what they want to do, and the chip with exactly what Allow
 * approves. A cut request keeps its cut words whole, with no chip: its full text is behind "more".
 * @returns {{ who: string | null, wants: string, chip: string | null }}
 */
export function approvalPartsOf(request) {
  const at = request.words.indexOf(" wants ");
  const who = at < 0 ? null : request.words.slice(0, at);
  const rest = at < 0 ? request.words : request.words.slice(at);
  const chip = typeof request.chip === "string" && request.chip !== "" && request.truncated !== true && rest.endsWith(` ${request.chip}`) ? request.chip : null;
  return { who, wants: chip === null ? rest : rest.slice(0, -chip.length), chip };
}

/**
 * The end-of-reply card for a reply that didn't end well, or null: its glyph and words for how it ended,
 * its last step, and whether its button runs Parallel again rather than Resume.
 */
export function endCardOf(ended, isRunning) {
  if (isRunning || ended === null || ended === undefined || !(ended.how in END_GLYPHS)) return null;
  return { glyph: END_GLYPHS[ended.how], words: END_WORDS[ended.how], lastDone: ended.lastDone ?? null, parallel: ended.parallel === true };
}

/** The quick asks split by cost: looks on the left, anything that commits or pushes on the right. */
export function quickGroupsOf(asks) {
  return { safe: asks.filter((ask) => !COSTLY_ASKS.has(ask.id)), costly: asks.filter((ask) => COSTLY_ASKS.has(ask.id)) };
}

/** The Parallel confirm's count of steps it would build, from the plan brief; "?" when the house has no plan to read. */
export function stepsLeftShownOf(stepsLeft) {
  if (!Number.isInteger(stepsLeft) || stepsLeft < 0) return { text: "?", words: "Steps left unknown" };
  return { text: String(stepsLeft), words: `${stepsLeft} step${stepsLeft === 1 ? "" : "s"} left` };
}

/** The message that sends the same words to another crew member: their name first, which the hub's routing obeys. */
export function resentMessageFor(display, message) {
  return `${display}, ${message}`;
}

// The speaker glyph on an 8 by 7 grid: the speaker, then one or two waves by volume, or a cross at 0.
// Drawn as CSS box-shadow squares: Übersicht's WebKit showed step 58's inline SVG as an empty button.
const SPEAKER_WIDTH = 8;
const SPEAKER_HEIGHT = 7;
const SPEAKER_PIXEL = 2;
const SPEAKER_PIXELS = [[3, 0], [2, 1], [3, 1], [0, 2], [1, 2], [2, 2], [3, 2], [0, 3], [1, 3], [2, 3], [3, 3], [0, 4], [1, 4], [2, 4], [3, 4], [2, 5], [3, 5], [3, 6]];
const NEAR_WAVE_PIXELS = [[5, 2], [5, 3], [5, 4]];
const FAR_WAVE_PIXELS = [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]];
const CROSS_PIXELS = [[5, 2], [7, 2], [6, 3], [5, 4], [7, 4]];

export function speakerPixelsAt(volume) {
  if (volume === 0) return [...SPEAKER_PIXELS, ...CROSS_PIXELS];
  return [...SPEAKER_PIXELS, ...NEAR_WAVE_PIXELS, ...(volume > 50 ? FAR_WAVE_PIXELS : [])];
}

/** One box-shadow square per pixel, in the text's colour, so hover and the dimmed muted look still apply. */
function pixelShadows(pixels, size) {
  return pixels.map(([x, y]) => `${x * size}px ${y * size}px 0 currentColor`).join(", ");
}

/** A glyph as a span of box-shadow squares, `pixel` CSS pixels each; hidden from screen readers, so the button's name speaks. */
function glyphOf(page, pixels, { width = GLYPH_SIZE, height = GLYPH_SIZE, pixel = GLYPH_PIXEL } = {}) {
  const glyph = page.createElement("span");
  glyph.className = "agent-hub-glyph";
  glyph.setAttribute("aria-hidden", "true");
  glyph.style.width = `${width * pixel}px`;
  glyph.style.height = `${height * pixel}px`;
  const squares = page.createElement("i");
  squares.style.width = `${pixel}px`;
  squares.style.height = `${pixel}px`;
  squares.style.boxShadow = pixelShadows(pixels, pixel);
  glyph.append(squares);
  return glyph;
}

function shellQuoted(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The message as base64 of its UTF-8, so neither the shell nor npm ever reads what the owner typed. */
export function messageAsBase64(text) {
  let letters = "";
  for (const byte of new TextEncoder().encode(text)) letters += String.fromCharCode(byte);
  return btoa(letters);
}

/** The shell command for the owner's click on a request: Allow or Deny. */
export function answerCommandFor(chatCommand, project, id, choice) {
  return [chatCommand, "answer", shellQuoted(project), shellQuoted(id), shellQuoted(choice)].join(" ");
}

/** The whole shell command for one chat call: the widget's chat command, what to do, the house, and a send's message and screenshot id. */
export function chatCommandFor(chatCommand, what, project, message, screenshotId) {
  const words = [chatCommand, what, shellQuoted(project)];
  // Over the cap, a letter more than the cap still goes, so the hub answers "too long" instead of the shell failing.
  if (message !== undefined) words.push(shellQuoted(messageAsBase64(message.length > MESSAGE_LETTERS_AT_MOST ? message.slice(0, MESSAGE_LETTERS_AT_MOST + 1) : message)));
  if (screenshotId !== undefined) words.push(shellQuoted(screenshotId));
  return words.join(" ");
}

/** The shell commands that hand a screenshot (base64) to the hub, piece by piece, before the send that uses it. */
export function screenshotCommandsFor(chatCommand, project, id, base64) {
  const commands = [];
  for (let at = 0; at === 0 || at * SCREENSHOT_PIECE_LETTERS < base64.length; at += 1) {
    const piece = base64.slice(at * SCREENSHOT_PIECE_LETTERS, (at + 1) * SCREENSHOT_PIECE_LETTERS);
    commands.push([chatCommand, "screenshot", shellQuoted(project), shellQuoted(id), String(at), shellQuoted(piece)].join(" "));
  }
  return commands;
}

const INLINE_MARKS = /(\*\*[^*\n]+?\*\*|`[^`\n]+`)/;
const BULLET_LINE = /^\s*- +(.*)$/;

/**
 * A reply's lines with the little markdown the chat shows (step 60e): **bold**,
 * `code` and "- " bullets. Every other letter stays plain text; the box only
 * ever sets it as textContent, never as HTML.
 */
export function replyLinesOf(text) {
  return String(text).split("\n").map((line) => {
    const bullet = BULLET_LINE.exec(line);
    const parts = (bullet ? bullet[1] : line).split(INLINE_MARKS).filter((part) => part !== "").map((part) => {
      if (/^\*\*[^*\n]+?\*\*$/.test(part)) return { kind: "bold", text: part.slice(2, -2) };
      if (/^`[^`\n]+`$/.test(part)) return { kind: "code", text: part.slice(1, -1) };
      return { kind: "text", text: part };
    });
    return { bullet: bullet !== null, parts };
  });
}

/** The reply as nodes for its turn: a bullet is a line of its own, and any other line ends with a newline (the turn keeps white space). */
function replyNodesOf(page, text) {
  const lines = replyLinesOf(text);
  return lines.flatMap((line, at) => {
    const pieces = line.parts.map((part) => {
      if (part.kind === "text") return page.createTextNode(part.text);
      const node = page.createElement(part.kind === "bold" ? "strong" : "code");
      node.textContent = part.text;
      return node;
    });
    if (line.bullet) {
      const row = page.createElement("span");
      row.className = "agent-hub-chat-bullet";
      row.append(...pieces);
      return [row];
    }
    const next = lines[at + 1];
    return next === undefined || next.bullet ? pieces : [...pieces, page.createTextNode("\n")];
  });
}

/** A fresh uuid for a screenshot. crypto.randomUUID needs a secure page, which the widget's may not be; getRandomValues doesn't. */
export function screenshotIdFrom(crypto) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Draws `text`'s QR code on `canvas`, crisp on a Retina screen; false when it is too long for one. */
export function drawQr(canvas, text, { dark, light }) {
  const modules = qrModulesOf(text);
  if (modules === null) return false;
  const side = modules.length + QR_QUIET_MODULES * 2;
  const scale = canvas.ownerDocument.defaultView.devicePixelRatio || 1;
  canvas.width = side * QR_MODULE_PX * scale;
  canvas.height = side * QR_MODULE_PX * scale;
  canvas.style.width = `${side * QR_MODULE_PX}px`;
  canvas.style.height = `${side * QR_MODULE_PX}px`;
  const pen = canvas.getContext("2d");
  const unit = QR_MODULE_PX * scale;
  pen.fillStyle = light;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = dark;
  modules.forEach((row, y) => row.forEach((isDark, x) => {
    if (isDark) pen.fillRect((x + QR_QUIET_MODULES) * unit, (y + QR_QUIET_MODULES) * unit, unit, unit);
  }));
  return true;
}

/** The crew member's name a reply is signed with: "Hexx" from "Hexx · builder". */
function signedName(label) {
  return label.split(" · ")[0];
}

function answerFrom(output) {
  const last = String(output ?? "").trim().split("\n").pop() ?? "";
  try {
    const answer = JSON.parse(last);
    return typeof answer === "object" && answer !== null ? answer : null;
  } catch {
    return null;
  }
}

/** Spread over about one ask (500 ms), so a streaming reply writes itself out instead of jumping. */
const STREAM_SPREAD_MS = 450;
const STREAM_STEP_MS = 38;

/**
 * Wraps each word in `holder` after the first `known` ones in a span that fades in after the last, and
 * returns how many words the nodes hold. The text stays the same; only its arrival is paced.
 */
export function streamInWords(page, holder, known) {
  const texts = [];
  const walk = (node) => {
    if (node.nodeType === 3) texts.push(node);
    else for (const child of node.childNodes) walk(child);
  };
  walk(holder);
  const total = texts.reduce((sum, text) => sum + (text.data.match(/\S+/g)?.length ?? 0), 0);
  const fresh = total - known;
  if (!(fresh > 0)) return total;
  const step = Math.min(STREAM_STEP_MS, STREAM_SPREAD_MS / fresh);
  let seen = 0;
  for (const text of texts) {
    const parts = text.data.split(/(\S+)/);
    if (parts.length === 1) continue;
    const pieces = parts.filter((part) => part !== "").map((part) => {
      if (/^\s/.test(part) || seen++ < known) return page.createTextNode(part);
      const word = page.createElement("span");
      word.className = "agent-hub-chat-word";
      word.style.animationDelay = `${Math.round((seen - known - 1) * step)}ms`;
      word.textContent = part;
      return word;
    });
    text.replaceWith(...pieces);
  }
  return total;
}

/**
 * Builds the chat panel inside `host` and returns `open(house, door)` and
 * `close()`. `door.run(command)` runs a shell command (Übersicht's own `run`)
 * and `door.chatCommand` is the widget's chat command from install.ts;
 * `door.soundsFolder` is where the installed widget keeps its WAV files.
 * `onWorking(project or null, agent)` says which house's reply runs right now
 * and which crew member ("hexx") answers it, and
 * `onClose(house)` hands the focus back.
 * `dock(panel, house)` lays the open panel out beside the island and
 * `undock()` is told when it closes.
 */
/** The chat panel's look, added to the page once; the community hall's panel wears it too. */
function addChatLook(page, palette) {
  if (page.getElementById(LOOK_ID)) return;
  const look = page.createElement("style");
  look.id = LOOK_ID;
  look.textContent = lookOf(palette);
  page.head.append(look);
}

export function startChat(host, village, { onWorking, onClose, dock, undock }) {
  const page = host.ownerDocument;
  addChatLook(page, village.engine.palette);

  const box = page.createElement("section");
  box.className = "agent-hub-chat";
  box.hidden = true;
  box.setAttribute("role", "dialog");
  const header = page.createElement("header");
  const title = page.createElement("h2");
  /** A button that is only a glyph: its name is for screen readers, its tooltip for the mouse. */
  const iconButton = (glyph, name, tip = name) => {
    const button = page.createElement("button");
    button.type = "button";
    button.className = "agent-hub-chat-icon";
    button.setAttribute("aria-label", name);
    button.title = tip;
    button.append(glyphOf(page, glyphPixelsOf(glyph)));
    return button;
  };
  const closeButton = iconButton("close", "Close the chat", "Close (Esc)");
  const soundsButton = page.createElement("button");
  soundsButton.type = "button";
  soundsButton.className = "agent-hub-chat-icon agent-hub-chat-sounds";
  soundsButton.setAttribute("aria-label", "Sound volume");
  soundsButton.title = "Volume";
  soundsButton.setAttribute("aria-expanded", "false");
  const speaker = glyphOf(page, [], { width: SPEAKER_WIDTH, height: SPEAKER_HEIGHT, pixel: SPEAKER_PIXEL });
  speaker.classList.add("agent-hub-speaker");
  const speakerPixels = speaker.firstChild;
  soundsButton.append(speaker);
  const fullView = iconButton("terminal", "Open the full view", "Open in Terminal");
  // Who is answering right now, in their colour; the status line says it in words for screen readers.
  const workingName = page.createElement("span");
  workingName.className = "agent-hub-chat-working";
  workingName.setAttribute("aria-hidden", "true");
  workingName.hidden = true;
  header.append(title, workingName, fullView, soundsButton, closeButton);
  const volumePanel = page.createElement("div");
  volumePanel.className = "agent-hub-chat-volume";
  volumePanel.id = "agent-hub-chat-volume";
  volumePanel.hidden = true;
  soundsButton.setAttribute("aria-controls", volumePanel.id);
  const volumeSlider = page.createElement("input");
  volumeSlider.type = "range";
  volumeSlider.min = "0";
  volumeSlider.max = "100";
  volumeSlider.step = "10";
  volumeSlider.setAttribute("aria-label", "Sound volume");
  const volumeShown = page.createElement("output");
  volumeShown.setAttribute("aria-hidden", "true");
  volumePanel.append(volumeSlider, volumeShown);
  const plan = page.createElement("div");
  plan.className = "agent-hub-chat-plan";
  const log = page.createElement("ol");
  log.setAttribute("role", "log");
  log.setAttribute("aria-live", "polite");
  // Shown only while a loaded conversation is empty (CSS): a speech bubble over an arrow to the buttons and the box.
  const emptyHint = page.createElement("div");
  emptyHint.className = "agent-hub-chat-empty";
  emptyHint.setAttribute("aria-hidden", "true");
  emptyHint.append(glyphOf(page, glyphPixelsOf("bubble"), { pixel: HINT_GLYPH_PIXEL }), glyphOf(page, glyphPixelsOf("down")));
  const said = page.createElement("p");
  said.className = "agent-hub-chat-said";
  said.setAttribute("role", "status");
  const form = page.createElement("form");
  // A textarea, never a password input: macOS Secure Event Input would mute every key sound while it has focus.
  const field = page.createElement("textarea");
  field.rows = 2;
  field.autocomplete = "off";
  const send = iconButton("send", "Send", "Send (Enter)");
  send.type = "submit";
  const stopButton = iconButton("stop", "Stop the reply", "Stop");
  stopButton.classList.add("agent-hub-chat-stop");
  stopButton.hidden = true;
  form.append(field, send, stopButton);
  const attachedRow = page.createElement("div");
  attachedRow.className = "agent-hub-chat-attached";
  attachedRow.hidden = true;
  const attachedThumb = page.createElement("img");
  attachedThumb.alt = "";
  const attachedWords = page.createElement("span");
  attachedWords.textContent = "Screenshot attached";
  const unattach = iconButton("close", "Remove the screenshot");
  attachedRow.append(attachedThumb, attachedWords, unattach);
  const approvals = page.createElement("div");
  approvals.className = "agent-hub-chat-approvals";
  const status = page.createElement("p");
  status.className = "agent-hub-chat-status";
  status.hidden = true;
  const pinned = page.createElement("div");
  pinned.className = "agent-hub-chat-pinned";
  pinned.setAttribute("role", "group");
  pinned.setAttribute("aria-label", "Phone link");
  pinned.hidden = true;
  const pinnedQr = page.createElement("canvas");
  pinnedQr.setAttribute("role", "img");
  pinnedQr.setAttribute("aria-label", "QR code of the phone link");
  const pinnedLink = page.createElement("span");
  const unpin = iconButton("close", "Unpin the phone link", "Unpin");
  pinned.append(glyphOf(page, glyphPixelsOf("phone")), pinnedQr, pinnedLink, unpin);
  const quickRow = page.createElement("div");
  quickRow.className = "agent-hub-chat-quick";
  /** A quick button: its glyph, then its few words. */
  const quickButton = (glyph, words) => {
    const button = page.createElement("button");
    button.type = "button";
    button.append(glyphOf(page, glyphPixelsOf(glyph)), words);
    return button;
  };
  const { safe, costly } = quickGroupsOf(village.chat.QUICK_ASKS);
  const quickButtons = [...safe, ...costly].map((ask) => {
    const button = quickButton(QUICK_GLYPHS[ask.id] ?? "next", ask.label);
    button.dataset.ask = ask.id;
    if (COSTLY_ASKS.has(ask.id)) button.classList.add("agent-hub-chat-costly");
    button.addEventListener("click", () => sendMessage(ask.message));
    return button;
  });
  const parallelButton = quickButton("parallel", village.chat.PARALLEL_LABEL);
  parallelButton.dataset.ask = "parallel";
  parallelButton.classList.add("agent-hub-chat-costly");
  parallelButton.title = "Hold to run";
  // Asked once in the panel, in the approvals' look: the click on Run is the owner's go-ahead for the whole run.
  const parallelConfirm = page.createElement("div");
  parallelConfirm.className = "agent-hub-chat-approval";
  parallelConfirm.setAttribute("role", "alertdialog");
  parallelConfirm.hidden = true;
  const parallelWords = page.createElement("p");
  const preview = (glyph) => {
    const shown = page.createElement("span");
    shown.className = "agent-hub-chat-preview";
    shown.append(glyphOf(page, glyphPixelsOf(glyph)));
    return shown;
  };
  const parallelSteps = preview("step");
  const parallelStepsCount = page.createTextNode("");
  parallelSteps.append(parallelStepsCount);
  const parallelPushes = preview("commit");
  parallelPushes.title = "Pushes each wave";
  parallelWords.append(glyphOf(page, glyphPixelsOf("parallel")), parallelSteps, parallelPushes);
  const parallelRow = page.createElement("div");
  const parallelRun = page.createElement("button");
  parallelRun.type = "button";
  parallelRun.className = "agent-hub-chat-yes";
  parallelRun.textContent = "Run";
  const parallelCancel = page.createElement("button");
  parallelCancel.type = "button";
  parallelCancel.className = "agent-hub-chat-no";
  parallelCancel.textContent = "Cancel";
  parallelRow.append(parallelRun, parallelCancel);
  parallelConfirm.append(parallelWords, parallelRow);
  const safeGroup = page.createElement("div");
  const costlyGroup = page.createElement("div");
  const spaceButton = quickButton("space", "Make space");
  spaceButton.dataset.ask = "space";
  spaceButton.setAttribute("aria-label", "Make space: clear the screen, earlier talk stays a scroll up");
  spaceButton.addEventListener("click", () => {
    if (house === null || shownTurnsNow === null) return;
    makeSpace(spaceStorage, house.project, shownTurnsNow.turns.length);
    showTurns(shownTurnsNow.turns, shownTurnsNow.isRunning);
    log.scrollTop = log.scrollHeight;
  });
  safeGroup.append(...quickButtons.slice(0, safe.length));
  // Its own group, so it takes the free spot left of Commit + push instead of a line to itself.
  const spaceGroup = page.createElement("div");
  spaceGroup.append(spaceButton);
  costlyGroup.append(...quickButtons.slice(safe.length), parallelButton);
  quickRow.append(safeGroup, spaceGroup, costlyGroup);
  // How a reply that didn't end well ended, its last step, and one big Resume (or Parallel again, for a Parallel run).
  const endCard = page.createElement("div");
  endCard.className = "agent-hub-chat-end";
  endCard.setAttribute("role", "group");
  endCard.hidden = true;
  let endGlyph = page.createElement("span");
  const endLast = page.createElement("span");
  const resumeButton = page.createElement("button");
  resumeButton.type = "button";
  endCard.append(endGlyph, endLast, resumeButton);
  // Who got the message just sent, in their colour, with "send to…" to give it to someone else.
  const routed = page.createElement("div");
  routed.className = "agent-hub-chat-routed";
  routed.hidden = true;
  const routedName = page.createElement("span");
  const sendElsewhere = iconButton("more", "Give it to someone else", "Send to…");
  sendElsewhere.setAttribute("aria-expanded", "false");
  const picker = page.createElement("div");
  picker.className = "agent-hub-chat-picker";
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "Send to");
  picker.hidden = true;
  routed.append(page.createElement("i"), routedName, sendElsewhere, picker);
  const SVG = "http://www.w3.org/2000/svg";
  const thread = page.createElementNS(SVG, "svg");
  thread.setAttribute("class", "agent-hub-chat-thread");
  thread.setAttribute("aria-hidden", "true");
  thread.setAttribute("hidden", "");
  const [threadLine, threadSpark] = [0, 1].map(() => {
    const path = page.createElementNS(SVG, "path");
    path.setAttribute("pathLength", "100");
    thread.append(path);
    return path;
  });
  box.append(header, status, volumePanel, plan, pinned, log, emptyHint, said, routed, approvals, endCard, attachedRow, parallelConfirm, quickRow, form, thread);
  host.append(box);

  // The house the panel is for: open, or hidden while its reply still runs.
  let house = null;
  let isOpen = false;
  let door = null;
  let running = false;
  let asking = null;
  let shownTurns = "";
  /** The turns last drawn, so Make space can draw them again with the new room. */
  let shownTurnsNow = null;
  /** Each turn's bubble as last drawn, with what it showed, so unchanged turns are kept rather than rebuilt. */
  const shownItems = [];
  const spaceStorage = page.defaultView.localStorage;
  let shownApprovals = "";
  let seenApprovals = new Set();
  /** How many turns the log showed last time, so only new ones glide in; null before the first show. */
  let shownTurnCount = null;
  /** The reply streaming in: its place in the log and how many of its words are already on screen. */
  let streaming = { at: -1, words: 0 };
  /** Cut requests whose whole text the owner has opened: only those can be allowed. */
  const readWhole = new Set();
  // A box opened again starts its own round of asking; answers to an older round are dropped.
  let round = 0;
  /** The screenshot waiting for the next send: { id, extension, dataUrl }, or null. */
  let attached = null;
  /** Thumbnails already fetched, by file name, so each is asked for once. */
  const screenshots = new Map();
  /** Who gave the last reply ({ agent, display }), for Resume; null before the first. */
  let lastAgent = null;
  let shownPin = null;
  const palette = village.engine.palette;
  const colourOf = (agent) => agentColourOf(agent, village.plaza.plazaLayout.cottages, palette);
  /** Who answers right now, by file name; their colour marks the requests they make. */
  let answeringAgent = null;
  /** The house's crew ({ agent, display }) for "send to…", and the steps a Parallel run would build. */
  let crew = [];
  let stepsLeft = null;
  /** The words of the last plain send, which "send to…" sends again; null for a screenshot or Parallel. */
  let lastSent = null;
  let routedTimer = null;
  let routedTo = null;
  /** A message waiting for the reply it replaces to stop, before it goes to someone else. */
  let pendingResend = null;
  let holdTimer = null;
  /** The key holding Parallel down, so its release doesn't also press the confirm's focused Cancel. */
  let holdKey = null;
  const sounds = startSounds({ storage: page.defaultView.localStorage, player: afplayPlayer(() => door) });

  function showVolume() {
    const volume = sounds.volume;
    soundsButton.dataset.on = volume > 0 ? "yes" : "no";
    speakerPixels.style.boxShadow = pixelShadows(speakerPixelsAt(volume), SPEAKER_PIXEL);
    volumeSlider.value = String(volume);
    volumeSlider.style.setProperty("--volume", `${volume}%`);
    volumeSlider.setAttribute("aria-valuetext", volume === 0 ? "Muted" : `${volume}%`);
    volumeShown.textContent = volume === 0 ? "Off" : `${volume}%`;
  }
  showVolume();

  function showVolumePanel(shown) {
    volumePanel.hidden = !shown;
    soundsButton.setAttribute("aria-expanded", String(shown));
  }

  function run(what, message, screenshotId) {
    return door.run(chatCommandFor(door.chatCommand, what, house.project, message, screenshotId)).then(answerFrom, () => null);
  }

  /** `agent` is who answers; until the hub has said, nobody is shown walking over. */
  function setRunning(isRunning, agent = null) {
    running = isRunning;
    for (const button of [send, ...quickButtons, parallelButton, ...log.querySelectorAll(".agent-hub-chat-chips button")]) button.setAttribute("aria-disabled", String(isRunning));
    if (isRunning) endCard.hidden = true;
    stopButton.hidden = !isRunning;
    said.dataset.busy = isRunning ? "yes" : "no";
    box.dataset.running = isRunning ? "yes" : "no";
    if (!isRunning || agent === null) workingName.hidden = true;
    if (!isRunning) thread.setAttribute("hidden", "");
    onWorking(isRunning && agent !== null ? house.project : null, agent);
  }

  function onItWords(answer) {
    const who = answer.answering?.display ?? "The crew";
    // The card says it already.
    if (answer.approvals?.length > 0) return "";
    return answer.working === null || answer.working === "Thinking" ? `${who} is on it...` : `${who} is on it (${answer.working})...`;
  }

  function answerRequest(id, choice, buttons) {
    for (const button of buttons) button.setAttribute("aria-disabled", "true");
    const thisRound = round;
    door.run(answerCommandFor(door.chatCommand, house.project, id, choice)).then(answerFrom, () => null).then((outcome) => {
      if (thisRound !== round) return;
      if (outcome?.answered !== true) said.textContent = outcome?.reason ?? CANT_REACH_WORDS;
      clearTimeout(asking);
      ask(thisRound);
    });
  }

  function showApprovals(pending) {
    const written = JSON.stringify(pending);
    if (written === shownApprovals) return;
    shownApprovals = written;
    const seenBefore = seenApprovals;
    seenApprovals = new Set(pending.map((request) => request.id));
    approvals.replaceChildren(
      ...pending.map((request) => {
        const item = page.createElement("div");
        item.className = "agent-hub-chat-approval";
        item.setAttribute("role", "group");
        item.setAttribute("aria-label", request.words);
        item.dataset.risk = ["read", "change"].includes(request.risk) ? request.risk : "risky";
        if (!seenBefore.has(request.id)) item.dataset.fresh = "yes";
        if (answeringAgent !== null) item.style.setProperty("--agent-colour", colourOf(answeringAgent));
        // "Jig wants to read PLAN.md": the who in their colour, the what after it in a chip, beside the village's "!" in its clock.
        const words = page.createElement("p");
        const wording = page.createElement("span");
        const parts = approvalPartsOf(request);
        if (parts.who !== null) {
          const who = page.createElement("strong");
          who.textContent = parts.who;
          wording.append(who);
        }
        wording.append(parts.wants);
        if (parts.chip !== null) {
          const chip = page.createElement("code");
          chip.textContent = parts.chip;
          wording.append(chip);
        }
        const clock = page.createElement("span");
        clock.className = "agent-hub-chat-clock";
        clock.dataset.askedAt = String(request.askedAt ?? "");
        clock.dataset.timeoutMs = String(request.timeoutMs ?? 0);
        clock.append(glyphOf(page, glyphPixelsOf("ask")));
        words.append(clock, wording);
        const row = page.createElement("div");
        const buttons = [
          ["Allow", "allow", "agent-hub-chat-yes"],
          ["Deny", "close", "agent-hub-chat-no"],
        ].map(([name, glyph, look]) => {
          const button = page.createElement("button");
          button.type = "button";
          button.className = look;
          button.append(glyphOf(page, glyphPixelsOf(glyph)), name);
          return button;
        });
        buttons.forEach((button, at) => button.addEventListener("click", () => {
          if (button.getAttribute("aria-disabled") === "true") return;
          answerRequest(request.id, at === 0 ? "allow" : "deny", buttons);
        }));
        row.append(...buttons);
        // Allow approves the whole request, so a cut one can't be allowed until its whole text has been opened.
        if (request.truncated === true && typeof request.fullWords === "string") {
          const [allow, deny] = buttons;
          const more = iconButton("more", "Show the whole request");
          more.setAttribute("aria-expanded", "false");
          const whole = page.createElement("pre");
          whole.textContent = request.fullWords;
          whole.tabIndex = 0;
          whole.hidden = true;
          if (!readWhole.has(request.id)) {
            allow.setAttribute("aria-disabled", "true");
            allow.dataset.unread = "yes";
            allow.title = "Open the whole request first";
          }
          more.addEventListener("click", () => {
            whole.hidden = !whole.hidden;
            more.setAttribute("aria-expanded", String(!whole.hidden));
            if (whole.hidden || allow.dataset.unread !== "yes") return;
            readWhole.add(request.id);
            delete allow.dataset.unread;
            allow.removeAttribute("title");
            // Already answered (Deny clicked): both stay off.
            if (deny.getAttribute("aria-disabled") !== "true") allow.removeAttribute("aria-disabled");
          });
          words.append(more);
          item.append(words, whole, row);
        } else item.append(words, row);
        return item;
      }),
    );
  }

  function showClocks() {
    for (const clock of approvals.querySelectorAll(".agent-hub-chat-clock")) {
      const timeoutMs = Number(clock.dataset.timeoutMs);
      if (!(timeoutMs > 0)) continue;
      const { left, late } = clockOf(clock.dataset.askedAt, Date.now(), timeoutMs);
      clock.style.setProperty("--left", String(left));
      clock.dataset.late = late ? "yes" : "no";
      clock.title = `${Math.ceil(left * timeoutMs / 60000)} min left`;
    }
  }

  function showEnd(ended, isRunning) {
    const card = endCardOf(ended, isRunning);
    endCard.hidden = card === null || (!card.parallel && lastAgent === null);
    if (endCard.hidden) return;
    endGlyph.replaceWith((endGlyph = glyphOf(page, glyphPixelsOf(card.glyph))));
    endGlyph.title = card.words;
    endLast.textContent = card.lastDone ?? "";
    endLast.title = card.lastDone ?? "";
    endCard.setAttribute("aria-label", card.lastDone === null ? card.words : `${card.words}: ${card.lastDone}`);
    endCard.dataset.parallel = card.parallel ? "yes" : "no";
    resumeButton.replaceChildren(glyphOf(page, glyphPixelsOf(card.parallel ? "parallel" : "resume")), card.parallel ? "" : "Resume");
    resumeButton.setAttribute("aria-label", card.parallel ? "Run Parallel again" : "Resume");
  }

  function hideRouted() {
    clearTimeout(routedTimer);
    routedTimer = null;
    routed.hidden = true;
    picker.hidden = true;
    sendElsewhere.setAttribute("aria-expanded", "false");
  }

  /** Shows who got the send for a moment; "send to…" only for plain words someone else could answer. */
  function showRouted(answering) {
    hideRouted();
    if (answering === undefined || answering === null) return;
    routed.style.setProperty("--agent-colour", colourOf(answering.agent));
    routedName.textContent = answering.display;
    routed.setAttribute("aria-label", `Sent to ${answering.display}`);
    routedTo = answering.agent;
    fillPicker();
    routed.hidden = false;
    routedTimer = setTimeout(hideRouted, ROUTED_SHOW_MS);
  }

  function fillPicker() {
    const others = lastSent === null ? [] : crew.filter((member) => member.agent !== routedTo);
    sendElsewhere.hidden = others.length === 0;
    picker.replaceChildren(...others.map((member) => {
      const choice = page.createElement("button");
      choice.type = "button";
      choice.textContent = member.display;
      choice.style.setProperty("--agent-colour", colourOf(member.agent));
      choice.addEventListener("click", () => resendTo(member));
      return choice;
    }));
  }

  /** The last send again, to `member`: the reply still coming for it is stopped first. */
  function resendTo(member) {
    if (lastSent === null || house === null) return;
    const message = resentMessageFor(member.display, lastSent);
    hideRouted();
    if (!running) {
      sendMessage(message);
      return;
    }
    pendingResend = message;
    const thisRound = round;
    run("stop").then(() => {
      if (thisRound !== round) return;
      clearTimeout(asking);
      ask(thisRound);
    });
  }

  function showPlan(chatPlan) {
    plan.replaceChildren(
      ...village.chat.planHeaderLines(chatPlan ?? null).map((words) => {
        const line = page.createElement("p");
        line.textContent = words;
        line.title = words;
        return line;
      }),
    );
  }

  function fitField() {
    const lineHeight = parseFloat(page.defaultView.getComputedStyle(field).lineHeight);
    const borders = field.offsetHeight - field.clientHeight;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight + borders, lineHeight * FIELD_MOST_LINES + borders + 8)}px`;
  }

  function attach(file) {
    if (!SCREENSHOT_TYPES.includes(file.type)) {
      said.textContent = "Only a PNG or JPG screenshot can be sent.";
      return;
    }
    if (file.size > SCREENSHOT_BYTES_AT_MOST) {
      said.textContent = "That screenshot is too big: 5 MB at most.";
      return;
    }
    const reader = new page.defaultView.FileReader();
    reader.addEventListener("load", () => {
      attached = { id: screenshotIdFrom(page.defaultView.crypto), extension: file.type === "image/png" ? "png" : "jpg", dataUrl: String(reader.result) };
      attachedThumb.src = attached.dataUrl;
      attachedRow.hidden = false;
      said.textContent = "";
      field.focus({ preventScroll: true });
    });
    reader.readAsDataURL(file);
  }

  function unattachScreenshot() {
    attached = null;
    attachedThumb.removeAttribute("src");
    attachedRow.hidden = true;
  }

  function showScreenshot(image, file) {
    if (screenshots.has(file)) {
      image.src = screenshots.get(file);
      return;
    }
    const command = [door.chatCommand, "show-screenshot", shellQuoted(house.project), shellQuoted(file)].join(" ");
    door.run(command).then(answerFrom, () => null).then((answer) => {
      if (typeof answer?.screenshot !== "string") return;
      screenshots.set(file, answer.screenshot);
      image.src = answer.screenshot;
    });
  }

  /** Hands the screenshot to the hub piece by piece; the reason it couldn't, or null once all of it is there. */
  async function sendScreenshot(shot) {
    const base64 = shot.dataUrl.slice(shot.dataUrl.indexOf(",") + 1);
    for (const command of screenshotCommandsFor(door.chatCommand, house.project, shot.id, base64)) {
      const outcome = await door.run(command).then(answerFrom, () => null);
      if (outcome?.added !== true) return outcome?.reason ?? CANT_REACH_WORDS;
    }
    return null;
  }

  const chipPurposeOf = (words) => ({ Simplify: "say it simpler", Elaborate: "go deeper", "Teach me": "teach you what they're doing" })[words];

  /** Simplify / Elaborate / Teach me under a reply: each asks the crew member who gave it, by name. */
  function chipsFor(name) {
    const chips = page.createElement("div");
    chips.className = "agent-hub-chat-chips";
    const asks = [
      ["Simplify", village.chat.simplerMessageFor(name)],
      ["Elaborate", village.chat.deeperMessageFor(name)],
      ["Teach me", village.chat.teachMessageFor(name)],
    ];
    chips.append(...asks.map(([words, message]) => {
      const chip = page.createElement("button");
      chip.type = "button";
      chip.textContent = words;
      chip.setAttribute("aria-label", `${words}: ask ${name} to ${chipPurposeOf(words)}`);
      chip.setAttribute("aria-disabled", String(running));
      chip.addEventListener("click", () => sendMessage(message));
      return chip;
    }));
    return chips;
  }

  function showPin(link) {
    if (link === shownPin) return;
    shownPin = link;
    pinned.hidden = link === null;
    if (link === null) return;
    pinnedLink.textContent = link;
    pinnedQr.hidden = !drawQr(pinnedQr, link, { dark: palette.night, light: palette.cream });
  }

  function showStatus(line) {
    status.hidden = typeof line !== "string";
    status.title = line ?? "";
    if (typeof line !== "string") return status.replaceChildren();
    // The line in words for screen readers; the chips are for the eye.
    const words = page.createElement("span");
    words.className = "agent-hub-chat-unseen";
    words.textContent = line;
    status.replaceChildren(
      words,
      ...statusChipsOf(line).map((chip) => {
        const shown = page.createElement("span");
        shown.dataset.tone = chip.tone;
        shown.title = chip.words;
        shown.setAttribute("aria-hidden", "true");
        if (chip.glyph !== null) shown.append(glyphOf(page, glyphPixelsOf(chip.glyph)));
        if (chip.text !== "") shown.append(chip.text);
        return shown;
      }),
    );
  }

  /** Only the latest finished agent reply gets chips, and none while a reply runs or under a Parallel run's report. */
  function showTurns(turns, isRunning) {
    const spaces = spacesOf(spaceStorage, house.project, turns.length);
    const written = JSON.stringify([turns, isRunning, spaces]);
    if (written === shownTurns) return;
    shownTurns = written;
    shownTurnsNow = { turns, isRunning };
    const looks = turnLooksOf(turns, isRunning);
    const before = shownTurnCount;
    shownTurnCount = turns.length;
    const items = turns.map((turn, at) => {
        const chipsWanted = looks[at].latestReply && !isRunning && turn.agent !== PARALLEL_SESSION;
        // A turn that hasn't changed keeps its bubble: rebuilding every bubble each update made the one above flicker.
        const key = JSON.stringify([turn, looks[at].live]);
        const kept = shownItems[at];
        if (kept?.key === key && streaming.at !== at) {
          dressTurn(kept.item, looks[at]);
          showChips(kept.item, turn, chipsWanted);
          return kept.item;
        }
        const item = page.createElement("li");
        shownItems[at] = { key, item };
        item.dataset.who = turn.who;
        if (turn.who === "clock") {
          item.textContent = turn.text;
          return item;
        }
        dressTurn(item, looks[at]);
        if (before !== null && at >= before) item.dataset.fresh = "yes";
        item.style.setProperty("--agent-colour", turn.who === "you" ? palette[OWNER_COLOUR] : colourOf(turn.agent));
        const who = page.createElement("b");
        if (turn.who === "you") who.textContent = "You";
        else {
          // "Hexx · builder": the name in their colour, the role quieter.
          const [name, ...role] = turn.label.split(" · ");
          const roleShown = page.createElement("span");
          roleShown.textContent = role.length > 0 ? ` · ${role.join(" · ")}` : "";
          who.append(name, roleShown);
        }
        if (looks[at].live) who.append(typingDots());
        const words = page.createDocumentFragment();
        words.append(...(turn.who === "you" ? [page.createTextNode(village.chat.ownerWordsOf(turn.text))] : replyNodesOf(page, turn.text)));
        if (turn.who === "agent" && (looks[at].live || streaming.at === at)) {
          // Only words that arrived since the last look write themselves in; a reply that came whole just shows.
          const known = streaming.at === at ? streaming.words : before !== null && at >= before ? 0 : Infinity;
          streaming = { at, words: streamInWords(page, words, known) };
          if (!looks[at].live) streaming = { at: -1, words: 0 };
        }
        item.append(who, words);
        showChips(item, turn, chipsWanted);
        if (turn.who === "you" && typeof turn.screenshot === "string") {
          const image = page.createElement("img");
          image.alt = "Screenshot";
          item.append(image);
          showScreenshot(image, turn.screenshot);
        }
        return item;
      });
    shownItems.length = turns.length;
    placeInLog(withSpaceAfter(items, spaces, spacer));
  }

  /** A bubble's age, newest and live marks, set in place so a kept bubble can glide between looks. */
  function dressTurn(item, look) {
    item.dataset.age = look.age;
    for (const [mark, on] of [["newest", look.newest], ["live", look.live]]) {
      if (on) item.dataset[mark] = "yes";
      else delete item.dataset[mark];
    }
  }

  /** Simplify / Elaborate / Teach me under the latest reply only, and only while nobody's answering. */
  function showChips(item, turn, wanted) {
    const chips = item.querySelector(":scope > .agent-hub-chat-chips");
    if (!wanted) chips?.remove();
    else if (chips === null) item.append(chipsFor(signedName(turn.label)));
  }

  /** Puts the log in this order, moving only what changed: a bubble taken out and put back replays its entrance. */
  function placeInLog(nodes) {
    nodes.forEach((node, at) => {
      if (log.children[at] !== node) log.insertBefore(node, log.children[at] ?? null);
    });
    while (log.children.length > nodes.length) log.lastElementChild.remove();
  }

  /** A blank screen's height under the talk so far, with a faint note that it's still up there. */
  function spacer() {
    const item = page.createElement("li");
    item.className = "agent-hub-chat-space";
    item.setAttribute("aria-label", "Space made here; earlier talk is above");
    const note = page.createElement("span");
    note.textContent = "earlier talk is above";
    item.append(note);
    return item;
  }

  /** Lays the spark thread from the working agent's name to their reply, or hides it when either is out of sight. */
  function drawThread() {
    const reply = running && !workingName.hidden && !box.hidden ? log.querySelector('li[data-live="yes"]') : null;
    if (reply === null) return thread.setAttribute("hidden", "");
    const [panel, from, to, view] = [box, workingName, reply, log].map((element) => element.getBoundingClientRect());
    const replyY = to.top + 14;
    if (replyY < view.top || replyY > view.bottom) return thread.setAttribute("hidden", "");
    const startX = from.left + from.width / 2 - panel.left;
    const startY = from.bottom - panel.top;
    const edgeX = panel.width - 6;
    const endY = replyY - panel.top;
    const endX = Math.min(to.right - panel.left + 4, edgeX - 14);
    const d = `M ${startX} ${startY} C ${startX} ${startY + 14} ${edgeX} ${startY + 6} ${edgeX} ${startY + 24} L ${edgeX} ${endY - 12} Q ${edgeX} ${endY} ${edgeX - 12} ${endY} L ${endX} ${endY}`;
    for (const path of [threadLine, threadSpark]) path.setAttribute("d", d);
    thread.style.setProperty("--agent-colour", workingName.style.getPropertyValue("--agent-colour"));
    thread.removeAttribute("hidden");
  }

  /** Three dots beside the name of the crew member still answering. */
  function typingDots() {
    const dots = page.createElement("span");
    dots.className = "agent-hub-chat-typing";
    dots.setAttribute("aria-hidden", "true");
    dots.append(...[0, 1, 2].map(() => page.createElement("i")));
    return dots;
  }

  function show(answer) {
    if (answer === null || !Array.isArray(answer.turns)) {
      said.textContent = CANT_REACH_WORDS;
      setRunning(false);
      return;
    }
    sounds.hear(answer);
    box.dataset.loaded = "yes";
    answeringAgent = answer.answering?.agent ?? null;
    // Measured before the plan, the pin, the turns or a request move anything: each can shrink the history.
    const stick = sticksToNewest({
      firstShow: shownTurns === "",
      gapBeforePx: log.scrollHeight - log.scrollTop - log.clientHeight,
      pinAppeared: (answer.pinned ?? null) !== null && answer.pinned !== shownPin,
    });
    showPlan(answer.plan);
    showStatus(answer.status);
    showPin(answer.pinned ?? null);
    lastAgent = answer.lastAgent ?? null;
    showTurns(answer.turns, answer.running === true);
    if (answer.running === true && answer.answering) {
      workingName.textContent = answer.answering.display;
      workingName.style.setProperty("--agent-colour", colourOf(answer.answering.agent));
      workingName.hidden = false;
    }
    showApprovals(answer.running === true && Array.isArray(answer.approvals) ? answer.approvals : []);
    showClocks();
    crew = Array.isArray(answer.crew) ? answer.crew : [];
    // A send can land before the first read: the picker fills once the crew is known.
    if (!routed.hidden && picker.hidden) fillPicker();
    stepsLeft = answer.stepsLeft ?? null;
    if (stick) log.scrollTop = log.scrollHeight;
    said.textContent = answer.running ? onItWords(answer) : (answer.note ?? "");
    setRunning(answer.running === true, answer.answering?.agent ?? null);
    showEnd(answer.ended ?? null, answer.running === true);
    page.defaultView.requestAnimationFrame(drawThread);
    if (answer.running !== true && pendingResend !== null) {
      const message = pendingResend;
      pendingResend = null;
      sendMessage(message);
    }
  }

  function ask(thisRound) {
    asking = null;
    run("read").then((answer) => {
      if (thisRound !== round) return;
      show(answer);
      if (running) asking = setTimeout(() => ask(thisRound), ASK_EVERY_MS);
      // A hidden box follows its house only until the reply ends.
      else if (!isOpen) forget();
    });
  }

  /** Stops following the house: no more asking, and nobody walks over for it. */
  function forget() {
    clearTimeout(asking);
    asking = null;
    round += 1;
    sounds.forget();
    if (running) setRunning(false);
    pendingResend = null;
    house = null;
  }

  function open(nextHouse, nextDoor) {
    if (isOpen) close({ giveFocusBack: false });
    if (nextDoor === null || nextDoor === undefined || nextHouse.project === null) return;
    // Back to the house whose reply runs hidden: keep following it, so its crew member doesn't turn for home.
    if (house !== null && house.project === nextHouse.project) clearTimeout(asking);
    else if (house !== null) forget();
    house = nextHouse;
    isOpen = true;
    door = nextDoor;
    round += 1;
    sounds.forget();
    shownTurns = "";
    shownItems.length = 0;
    shownApprovals = "";
    seenApprovals = new Set();
    shownTurnCount = null;
    streaming = { at: -1, words: 0 };
    lastAgent = null;
    lastSent = null;
    pendingResend = null;
    endCard.hidden = true;
    hideRouted();
    cancelHold();
    parallelConfirm.hidden = true;
    showStatus(null);
    showPin(null);
    const name = `${house.project} crew`;
    title.textContent = name;
    box.setAttribute("aria-label", `Chat with the ${name}`);
    log.setAttribute("aria-label", `Conversation with the ${name}`);
    field.setAttribute("aria-label", `Message to the ${name}`);
    field.placeholder = "Message the crew";
    box.dataset.loaded = "no";
    field.value = "";
    field.style.height = "";
    unattachScreenshot();
    plan.replaceChildren();
    log.replaceChildren();
    approvals.replaceChildren();
    said.textContent = "Loading...";
    box.hidden = false;
    dock(box, house);
    field.focus({ preventScroll: true });
    ask(round);
  }

  /** Hides the box. A reply still coming keeps going, and is still asked after. */
  function close({ giveFocusBack = true } = {}) {
    if (!isOpen) return;
    const closed = house;
    isOpen = false;
    showVolumePanel(false);
    box.hidden = true;
    undock();
    if (!running) forget();
    if (giveFocusBack) onClose(closed);
  }

  /**
   * Sends one message the normal way: the typed one with any screenshot, or a
   * button's fixed one (`fromField` false), which leaves the box as it was.
   * `parallel` sends nothing of its own: the hub's parallel command knows the message.
   */
  async function sendMessage(message, { shot = null, fromField = false, parallel = false } = {}) {
    if ((message === "" && shot === null) || running || house === null) return;
    if (message.length > MESSAGE_LETTERS_AT_MOST) {
      said.textContent = TOO_LONG_WORDS;
      return;
    }
    const thisRound = round;
    if (fromField) typingPulse.sweep();
    sounds.sent();
    hideRouted();
    setRunning(true);
    said.textContent = shot === null ? "Sending..." : "Sending the screenshot...";
    const shotProblem = shot === null ? null : await sendScreenshot(shot);
    if (thisRound !== round) return;
    if (shotProblem !== null) {
      setRunning(false);
      said.textContent = shotProblem;
      return;
    }
    (parallel ? run("parallel") : run("send", message, shot?.id)).then((outcome) => {
      if (thisRound !== round) return;
      if (outcome?.sent !== true) {
        setRunning(false);
        said.textContent = outcome?.reason ?? CANT_REACH_WORDS;
        return;
      }
      if (shot !== null) {
        screenshots.set(`${shot.id}.${shot.extension}`, shot.dataUrl);
        unattachScreenshot();
      }
      setRunning(true, outcome.answering?.agent ?? null);
      said.textContent = onItWords({ answering: outcome.answering, working: null });
      lastSent = parallel || shot !== null ? null : message;
      showRouted(parallel ? null : outcome.answering);
      if (fromField) {
        field.value = "";
        fitField();
      }
      log.scrollTop = log.scrollHeight;
      clearTimeout(asking);
      ask(thisRound);
    });
  }

  function askParallel() {
    if (running || house === null) return;
    const steps = stepsLeftShownOf(stepsLeft);
    parallelStepsCount.data = steps.text;
    parallelSteps.title = steps.words;
    parallelConfirm.setAttribute("aria-label", `${village.chat.parallelConfirmWords(house.project)} ${steps.words}.`);
    parallelConfirm.hidden = false;
    parallelCancel.focus({ preventScroll: true });
  }

  function cancelHold() {
    clearTimeout(holdTimer);
    holdTimer = null;
    delete parallelButton.dataset.holding;
  }

  /** Parallel builds and pushes the whole plan, so it takes a held press, never a stray click, before it even asks. */
  function startHold() {
    if (running || house === null || holdTimer !== null) return;
    parallelButton.dataset.holding = "yes";
    holdTimer = setTimeout(() => {
      cancelHold();
      askParallel();
    }, PARALLEL_HOLD_MS);
  }

  parallelButton.addEventListener("pointerdown", (event) => {
    if (event.button === 0) startHold();
  });
  for (const letGo of ["pointerup", "pointerleave", "pointercancel"]) parallelButton.addEventListener(letGo, cancelHold);
  parallelButton.addEventListener("keydown", (event) => {
    if ((event.key !== "Enter" && event.key !== " ") || event.repeat) return;
    event.preventDefault();
    holdKey = event.key;
    startHold();
  });
  function letGoOfHoldKey(event) {
    if (event.key !== holdKey) return;
    // A Space let go on the confirm's focused Cancel would press it.
    event.preventDefault();
    holdKey = null;
    cancelHold();
  }
  page.addEventListener("keyup", letGoOfHoldKey, true);
  parallelCancel.addEventListener("click", () => {
    parallelConfirm.hidden = true;
    parallelButton.focus({ preventScroll: true });
  });
  parallelRun.addEventListener("click", () => {
    parallelConfirm.hidden = true;
    sendMessage(village.chat.PARALLEL_MESSAGE, { parallel: true });
  });

  resumeButton.addEventListener("click", () => {
    if (endCard.dataset.parallel === "yes") askParallel();
    else if (lastAgent !== null) sendMessage(village.chat.resumeMessageFor(lastAgent.display));
  });
  sendElsewhere.addEventListener("click", () => {
    picker.hidden = !picker.hidden;
    sendElsewhere.setAttribute("aria-expanded", String(!picker.hidden));
    // Open, it stays until a pick or a second press.
    clearTimeout(routedTimer);
    if (picker.hidden) routedTimer = setTimeout(hideRouted, ROUTED_SHOW_MS);
    else picker.querySelector("button")?.focus({ preventScroll: true });
  });

  // Enter calls this straight away: Übersicht's web view may lack form.requestSubmit.
  const sendFromField = () => sendMessage(field.value.trim(), { shot: attached, fromField: true });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    sendFromField();
  });

  unpin.addEventListener("click", () => {
    if (house === null) return;
    const thisRound = round;
    door.run([door.chatCommand, "unpin", shellQuoted(house.project)].join(" ")).then(answerFrom, () => null).then((outcome) => {
      if (thisRound !== round) return;
      if (outcome === null) said.textContent = CANT_REACH_WORDS;
      else showPin(null);
    });
  });

  const pulseRim = page.createElement("div");
  pulseRim.className = "agent-hub-chat-pulse-rim";
  pulseRim.setAttribute("aria-hidden", "true");
  box.append(pulseRim);
  const typingPulse = startTypingPulse({ field, panel: box, palette });
  log.addEventListener("scroll", () => {
    if (!thread.hasAttribute("hidden") || running) drawThread();
  }, { passive: true });
  field.addEventListener("input", fitField);
  field.addEventListener("paste", (event) => {
    const item = [...(event.clipboardData?.items ?? [])].find((each) => each.kind === "file" && each.type.startsWith("image/"));
    const file = item?.getAsFile();
    if (!file) return;
    event.preventDefault();
    attach(file);
  });
  box.addEventListener("dragover", (event) => {
    if ([...(event.dataTransfer?.types ?? [])].includes("Files")) event.preventDefault();
  });
  box.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    event.preventDefault();
    attach(file);
  });
  unattach.addEventListener("click", () => {
    unattachScreenshot();
    field.focus({ preventScroll: true });
  });
  field.addEventListener("keydown", (event) => {
    // isComposing: Enter that picks a word in an input method isn't a send.
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    sendFromField();
  });

  fullView.addEventListener("click", () => {
    if (house === null) return;
    const thisRound = round;
    run("open").then((outcome) => {
      if (thisRound !== round) return;
      said.textContent = outcome?.sent === true ? "Opened in Terminal." : (outcome?.reason ?? CANT_REACH_WORDS);
    });
  });

  stopButton.addEventListener("click", () => {
    if (!running || house === null) return;
    const thisRound = round;
    run("stop").then(() => {
      if (thisRound !== round) return;
      clearTimeout(asking);
      ask(thisRound);
    });
  });

  closeButton.addEventListener("click", () => close());
  soundsButton.addEventListener("click", () => {
    showVolumePanel(volumePanel.hidden);
    if (!volumePanel.hidden) volumeSlider.focus({ preventScroll: true });
  });
  volumeSlider.addEventListener("input", () => {
    sounds.setVolume(Number(volumeSlider.value));
    showVolume();
  });
  // "change" comes once a drag lets go (and once per arrow key), so a drag previews once, not at every step.
  volumeSlider.addEventListener("change", () => sounds.preview());
  // Web Audio needed a gesture first; afplay doesn't, but a player may. Heard first, so Enter's own send can already blip.
  box.addEventListener("pointerdown", () => sounds.unlock(), true);
  box.addEventListener("keydown", () => sounds.unlock(), true);

  function closeOnEscape(event) {
    if (event.key !== "Escape" || !isOpen) return;
    // Heard before the close look's own Esc, so Esc shuts the volume, then the chat, first.
    event.stopImmediatePropagation();
    if (!volumePanel.hidden) {
      showVolumePanel(false);
      soundsButton.focus({ preventScroll: true });
      return;
    }
    close();
  }
  page.addEventListener("keydown", closeOnEscape, true);

  return {
    open,
    close,
    /** The house whose chat is open; null while none is. */
    get house() {
      return isOpen ? house : null;
    },
    stop() {
      close({ giveFocusBack: false });
      forget();
      page.removeEventListener("keydown", closeOnEscape, true);
      page.removeEventListener("keyup", letGoOfHoldKey, true);
      hideRouted();
      cancelHold();
      box.remove();
    },
  };
}

// Step 77c: the community hall's panel. One group chat with the whole crew, in the house
// chat's panel and look: each crew member's lines carry their cottage colour, name and role,
// and what the room agreed shows as a "Landed on" card. Each call runs the widget's hall
// command once (scripts/hub/hall-chat.ts); while the room answers, the box asks every half second.
const HALL_LOOK_ID = "agent-hub-hall-look";
const HALL_CANT_REACH_WORDS = "The hall couldn't reach the crew.";
const HALL_NO_COMMAND_WORDS = "The hall needs the widget installed again: run npm run widget:install in agent-hub.";

/** The whole shell command for one hall call: the widget's hall command, what to do, and a send's or idea's words as base64, or a topic's id. */
export function hallCommandFor(hallCommand, what, word) {
  if (word === undefined) return `${hallCommand} ${what}`;
  const carried = what === "send" || what === "idea" ? messageAsBase64(word) : word;
  return `${hallCommand} ${what} ${shellQuoted(carried)}`;
}

/** A turn as its bubble shows it: who in words, their role, and whose colour. */
export function hallTurnShownOf(turn, roster) {
  if (turn.who === "you") return { who: "you", name: "You", role: "", agent: null, text: turn.text };
  if (turn.who === "landed") return { who: "landed", name: "Landed on", role: "", agent: null, text: turn.text };
  const member = roster.find((each) => each.agent === turn.agent);
  return { who: "agent", name: turn.name, role: member?.role ?? "", agent: turn.agent, text: turn.text };
}

/** What "That's a project" drops on the ideas list: what the room last landed on, else the topic's title. */
export function ideaTextOf(now) {
  const landed = now.turns.filter((turn) => turn.who === "landed").at(-1);
  return landed?.text ?? now.topic.title;
}

function hallLookOf(palette) {
  return `
.agent-hub-hall .agent-hub-hall-topic { margin: 0; color: ${palette.mist}; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.agent-hub-hall li[data-who="landed"] { border: 1px solid ${palette.lamp}; background: color-mix(in srgb, ${palette.lamp} 12%, transparent); box-shadow: 0 0 16px -8px ${palette.lamp}; }
.agent-hub-hall li[data-who="landed"] b { color: ${palette.lamp}; }
`;
}

/**
 * Builds the hall's panel inside `host` and returns `open(door)` and `close()`.
 * `door.run(command)` runs a shell command and `door.hallCommand` is the
 * widget's hall command from install.ts. `dock(panel)` lays the open panel out
 * beside the island, `undock()` is told when it closes and `onClose()` hands
 * the focus back.
 */
export function startHall(host, village, { dock, undock, onClose }) {
  const page = host.ownerDocument;
  const palette = village.engine.palette;
  addChatLook(page, palette);
  if (!page.getElementById(HALL_LOOK_ID)) {
    const look = page.createElement("style");
    look.id = HALL_LOOK_ID;
    look.textContent = hallLookOf(palette);
    page.head.append(look);
  }
  const iconButton = (glyph, name, tip = name) => {
    const button = page.createElement("button");
    button.type = "button";
    button.className = "agent-hub-chat-icon";
    button.setAttribute("aria-label", name);
    button.title = tip;
    button.append(glyphOf(page, glyphPixelsOf(glyph)));
    return button;
  };
  const quickButton = (glyph, words) => {
    const button = page.createElement("button");
    button.type = "button";
    button.append(glyphOf(page, glyphPixelsOf(glyph)), words);
    return button;
  };

  const box = page.createElement("section");
  box.className = "agent-hub-chat agent-hub-hall";
  box.hidden = true;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "The community hall");
  const header = page.createElement("header");
  const title = page.createElement("h2");
  title.textContent = "The hall";
  const closeButton = iconButton("close", "Close the hall", "Close (Esc)");
  header.append(title, closeButton);
  const topic = page.createElement("p");
  topic.className = "agent-hub-hall-topic";
  const log = page.createElement("ol");
  log.setAttribute("role", "log");
  log.setAttribute("aria-live", "polite");
  log.setAttribute("aria-label", "The hall's conversation");
  const said = page.createElement("p");
  said.className = "agent-hub-chat-said";
  said.setAttribute("role", "status");
  const keepButton = quickButton("allow", "Keep this");
  const ideaButton = quickButton("step", "That's a project");
  const newButton = quickButton("next", "New topic");
  const fullViewButton = quickButton("terminal", "Open full view");
  const quickRow = page.createElement("div");
  quickRow.className = "agent-hub-chat-quick";
  const keeping = page.createElement("div");
  keeping.append(keepButton, ideaButton);
  const moving = page.createElement("div");
  moving.append(newButton, fullViewButton);
  quickRow.append(keeping, moving);
  const form = page.createElement("form");
  // A textarea, never a password input: macOS Secure Event Input would mute every key sound while it has focus.
  const field = page.createElement("textarea");
  field.rows = 2;
  field.autocomplete = "off";
  field.placeholder = "Say something to the crew";
  field.setAttribute("aria-label", "Message to the hall");
  const send = iconButton("send", "Send", "Send (Enter)");
  send.type = "submit";
  const stopButton = iconButton("stop", "Stop the reply", "Stop");
  stopButton.classList.add("agent-hub-chat-stop");
  stopButton.hidden = true;
  form.append(field, send, stopButton);
  box.append(header, topic, log, said, quickRow, form);
  host.append(box);

  let isOpen = false;
  let door = null;
  let now = null;
  let running = false;
  let asking = null;
  let shownTurns = "";
  // A box opened again starts its own round of asking; answers to an older round are dropped.
  let round = 0;
  const colourOf = (agent) => agentColourOf(agent, village.plaza.plazaLayout.cottages, palette);

  function run(what, word) {
    if (!door?.hallCommand) return Promise.resolve({ sent: false, reason: HALL_NO_COMMAND_WORDS });
    return door.run(hallCommandFor(door.hallCommand, what, word)).then(answerFrom, () => null);
  }

  function setRunning(isRunning) {
    running = isRunning;
    send.setAttribute("aria-disabled", String(isRunning));
    stopButton.hidden = !isRunning;
    said.dataset.busy = isRunning ? "yes" : "no";
    box.dataset.running = isRunning ? "yes" : "no";
  }

  function showTurns(turns, roster) {
    const written = JSON.stringify([turns, roster]);
    if (written === shownTurns) return;
    shownTurns = written;
    const looks = turnLooksOf(turns, false);
    log.replaceChildren(
      ...turns.map((turn, at) => {
        const shown = hallTurnShownOf(turn, roster);
        const item = page.createElement("li");
        item.dataset.who = shown.who;
        item.dataset.age = looks[at].age;
        item.style.setProperty("--agent-colour", shown.agent === null ? palette[OWNER_COLOUR] : colourOf(shown.agent));
        const who = page.createElement("b");
        const role = page.createElement("span");
        role.textContent = shown.role === "" ? "" : ` · ${shown.role}`;
        who.append(shown.name, role);
        item.append(who, ...(shown.who === "you" ? [page.createTextNode(shown.text)] : replyNodesOf(page, shown.text)));
        return item;
      }),
    );
  }

  function show(answer) {
    if (answer === null || !Array.isArray(answer.turns)) {
      said.textContent = answer?.reason ?? HALL_CANT_REACH_WORDS;
      setRunning(false);
      return;
    }
    now = answer;
    box.dataset.loaded = "yes";
    const stick = sticksToNewest({ firstShow: shownTurns === "", gapBeforePx: log.scrollHeight - log.scrollTop - log.clientHeight, pinAppeared: false });
    topic.textContent = answer.topic.title;
    showTurns(answer.turns, Array.isArray(answer.roster) ? answer.roster : []);
    if (stick) log.scrollTop = log.scrollHeight;
    setRunning(answer.answering === true);
    if (running) said.textContent = "The crew is talking...";
    else if (said.dataset.note !== "yes") said.textContent = "";
  }

  /** A line that stays until the next thing the owner does, such as "Kept as a note." */
  function note(words) {
    said.textContent = words;
    said.dataset.note = "yes";
  }

  function ask(thisRound) {
    asking = null;
    run("read").then((answer) => {
      if (thisRound !== round) return;
      show(answer);
      if (running) asking = setTimeout(() => ask(thisRound), ASK_EVERY_MS);
    });
  }

  function askAgain() {
    clearTimeout(asking);
    ask(round);
  }

  function open(nextDoor) {
    if (isOpen) return;
    isOpen = true;
    door = nextDoor ?? null;
    round += 1;
    shownTurns = "";
    now = null;
    log.replaceChildren();
    topic.textContent = "";
    field.value = "";
    box.dataset.loaded = "no";
    delete said.dataset.note;
    said.textContent = "Loading...";
    box.hidden = false;
    dock(box);
    field.focus({ preventScroll: true });
    ask(round);
  }

  /** Hides the box and stops asking; a reply still coming keeps going in the hub, and shows on the next open. */
  function close({ giveFocusBack = true } = {}) {
    if (!isOpen) return;
    isOpen = false;
    clearTimeout(asking);
    asking = null;
    round += 1;
    setRunning(false);
    box.hidden = true;
    undock();
    if (giveFocusBack) onClose();
  }

  /** One button's call: what it says comes back as the note under the talk. */
  function act(what, word, wordsOf) {
    if (!isOpen) return;
    const thisRound = round;
    delete said.dataset.note;
    run(what, word).then((outcome) => {
      if (thisRound !== round) return;
      note(outcome === null ? HALL_CANT_REACH_WORDS : wordsOf(outcome));
      if (outcome?.switched === true) {
        shownTurns = "";
        show(outcome.now);
        note("A fresh topic. Say what's on your mind.");
      }
    });
  }

  function sendFromField() {
    const message = field.value.trim();
    if (message === "" || running || !isOpen) return;
    const thisRound = round;
    delete said.dataset.note;
    setRunning(true);
    said.textContent = "Sending...";
    run("send", message).then((outcome) => {
      if (thisRound !== round) return;
      if (outcome?.sent !== true) {
        setRunning(false);
        note(outcome?.reason ?? HALL_CANT_REACH_WORDS);
        return;
      }
      field.value = "";
      said.textContent = "The crew is talking...";
      askAgain();
    });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    sendFromField();
  });
  field.addEventListener("keydown", (event) => {
    // isComposing: Enter that picks a word in an input method isn't a send.
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    sendFromField();
  });
  stopButton.addEventListener("click", () => {
    if (!running) return;
    run("stop").then(askAgain);
  });
  keepButton.addEventListener("click", () => act("keep", undefined, (outcome) => (outcome.kept ? "Kept as a note." : outcome.reason)));
  ideaButton.addEventListener("click", () => {
    if (now === null) return;
    const idea = ideaTextOf(now);
    act("idea", idea, (outcome) => (outcome.added ? `On the ideas list: ${idea}` : outcome.reason));
  });
  newButton.addEventListener("click", () => act("new", undefined, (outcome) => outcome.reason));
  fullViewButton.addEventListener("click", () => act("full-view", undefined, (outcome) => (outcome.sent ? "Opened in Terminal." : outcome.reason)));
  closeButton.addEventListener("click", () => close());

  function closeOnEscape(event) {
    if (event.key !== "Escape" || !isOpen) return;
    // Heard before the close look's own Esc, so Esc shuts the hall first.
    event.stopImmediatePropagation();
    close();
  }
  page.addEventListener("keydown", closeOnEscape, true);

  return {
    open,
    close,
    get isOpen() {
      return isOpen;
    },
    stop() {
      close({ giveFocusBack: false });
      page.removeEventListener("keydown", closeOnEscape, true);
      box.remove();
    },
  };
}
