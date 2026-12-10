// The front door of the widget package: everything a desktop widget needs to
// draw the village, straight from the source the web page uses. Grouped by part
// because some names repeat between parts (each character has its own KEY_PRESS_MS).

export * as engine from "../../lib/village/engine";
export * as plaza from "../../lib/village/plaza";
export * as houses from "../../lib/village/houses";
// Step 50: what a house's chat box says, and the house's Claude at work while it answers.
export * as chat from "../../lib/village/chat";
export * as agent from "../../lib/village/characters/agent";
export * as human from "../../lib/village/characters/human";
export * as manager from "../../lib/village/characters/manager";
export * as delivery from "../../lib/village/delivery";
// Step 46: the agents with an ask, each with a "!" over its head; step 51: their dialog's look.
export * as asks from "../../lib/village/asks";
export * as ledger from "../../lib/village/ledger";
export * as villageState from "../../lib/village/state/house-status";
export { askForVillageState, watchVillageState } from "../../lib/village/state/watch";
export { clipboardBounds, clipboardOnTheDesk, drawClipboard } from "../../lib/village/clipboard";
// What lies on the owner's desk, in the order the asks are brought in.
export * as desk from "../../lib/desk/waiting";
export * as decisions from "../../lib/decisions/words";
export { choiceNeedsNote } from "../../lib/feed/format";
