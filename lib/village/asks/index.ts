// Safe for the browser and the widget: pure reading and drawing. The dialog
// itself (`AskDialog.tsx`) and the hook that answers (`useAskDesk.ts`) are for the web plaza.
export { ASK_KIND_DETAIL, ASK_TYPES, askTypeOf, asksFrom, stampsFor, type Ask, type AskType, type Stamp, type StampRole } from "./asks";
export {
  ASKERS_PER_HOUSE,
  WALK_UP_MS,
  WALK_UP_PIXELS,
  askerDrawables,
  askerReach,
  askersInVillage,
  askersOf,
  portraitOf,
  walkedUpTo,
  type Asker,
} from "./askers";
export { askTypeIcons } from "./sprites";
export { NOTE_NEEDED, askerButtonWords, noDoorWordsFor, wordsAfterAnswer, type AfterAnswer } from "./words";
