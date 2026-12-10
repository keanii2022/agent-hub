import { palette, type ColourName } from "../engine";
import type { StampRole } from "./asks";

// The dialog's look, kept apart from the React dialog so the widget's plain
// JavaScript dialog wears exactly the same one.

export const STAMP_LOOK: Record<StampRole | "plain", { face: ColourName; edge: ColourName }> = {
  go: { face: "leaf", edge: "moss" },
  edit: { face: "sunset", edge: "clay" },
  no: { face: "ember", edge: "bark" },
  plain: { face: "stone", edge: "slate" },
};

/** Sits in the page once, with the dialog: the village's own look for it, in its palette. */
export const askCss = `
.ask-asker:focus-visible { outline: 3px solid ${palette.lamp}; outline-offset: 2px; }
.ask-dim { position: absolute; inset: 0; background: ${palette.ink}a6; pointer-events: auto; }
.ask-off-screen { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ask-pixel-text { display: inline-block; vertical-align: middle; }
.ask-plain-type { font-weight: 700; letter-spacing: 0.04em; }
.ask-box {
  position: absolute; left: 3%; right: 3%; bottom: 3%;
  display: flex; gap: 18px; align-items: stretch;
  padding: 16px 18px; pointer-events: auto;
  background: ${palette.night}; color: ${palette.cream};
  border: 4px solid ${palette.wood}; box-shadow: inset 0 0 0 3px ${palette.sand}, inset 0 0 0 6px ${palette.bark}, 0 6px 0 ${palette.ink};
  font-family: "Trebuchet MS", "Segoe UI", system-ui, sans-serif;
}
.ask-box[hidden] { display: none; }
.ask-portrait { position: relative; flex-shrink: 0; align-self: flex-start; padding: 6px; background: ${palette.dusk}; border: 3px solid ${palette.sand}; box-shadow: 0 0 0 3px ${palette.bark}; }
.ask-portrait-icon { position: absolute; right: -14px; bottom: -12px; }
.ask-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.ask-heading { display: flex; align-items: center; gap: 10px; margin: 0; }
.ask-close { margin-left: auto; padding: 4px 6px; border: 2px solid ${palette.stone}; background: transparent; cursor: pointer; }
.ask-preview {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  margin: 0; padding: 2px 0; border: none; background: transparent; text-align: left; cursor: pointer;
  color: ${palette.cream}; font: inherit; font-size: 24px; line-height: 1.3; font-weight: 600;
}
.ask-preview:hover { color: ${palette.peach}; }
.ask-said { margin: 0; font-size: 24px; line-height: 1.3; font-weight: 600; color: ${palette.peach}; }
.ask-said-trouble { color: ${palette.rose}; }
.ask-stamps { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 16px; margin-top: auto; }
.ask-stamp {
  padding: 12px 20px; border: 3px solid ${palette.ink}; border-radius: 2px; cursor: pointer;
  color: ${palette.cream}; font: inherit; font-size: 22px; transform: rotate(-1deg);
}
.ask-stamp:nth-child(2n) { transform: rotate(1deg); }
.ask-stamp:active { transform: translateY(3px); box-shadow: none !important; }
.ask-stamp[aria-disabled="true"] { opacity: 0.55; cursor: default; }
.ask-box :focus-visible, .ask-letter :focus-visible { outline: 3px solid ${palette.lamp}; outline-offset: 3px; }
.ask-no-door { margin: 0 0 0 auto; color: ${palette.mist}; font-size: 18px; }
.ask-note { display: flex; flex-direction: column; gap: 6px; }
.ask-note label { font-size: 16px; color: ${palette.sand}; }
.ask-note textarea {
  font: inherit; font-size: 18px; padding: 8px; resize: vertical;
  background: ${palette.cream}; color: ${palette.ink}; border: 3px solid ${palette.wood};
}
.ask-note-problem { margin: 0; color: ${palette.rose}; font-size: 16px; }
.ask-letter {
  position: absolute; top: 4%; bottom: 4%; right: 4%; width: min(52%, 460px);
  display: flex; flex-direction: column; gap: 12px; padding: 22px 24px 20px;
  pointer-events: auto; color: ${palette.ink};
  background: ${palette.cream}; border: 4px solid ${palette.sand}; box-shadow: inset 0 0 0 3px ${palette.peach}, 0 0 0 3px ${palette.wood}, 0 8px 0 ${palette.ink};
  font-family: "Trebuchet MS", "Segoe UI", system-ui, sans-serif;
  transform-origin: top; animation: ask-unroll 320ms steps(6, end);
}
.ask-letter .ask-stamps { justify-content: space-between; }
.ask-letter .ask-note label { color: ${palette.wood}; }
.ask-letter-rule { border: none; border-top: 3px solid ${palette.sand}; margin: 0; }
.ask-letter-facts { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; align-items: center; margin: 0; font-size: 20px; }
.ask-letter-facts dd { margin: 0; }
.ask-letter-text { flex: 1; min-height: 0; overflow-y: auto; margin: 0; font-size: 20px; line-height: 1.45; white-space: pre-wrap; }
@keyframes ask-unroll { from { transform: scaleY(0.08); } to { transform: scaleY(1); } }
@media (prefers-reduced-motion: reduce) { .ask-letter { animation: none; } }
`;

/** What Tab moves between inside an open dialog. */
export const ASK_FOCUSABLE = "button, textarea, [href], [tabindex]:not([tabindex='-1'])";
