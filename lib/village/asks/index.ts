// Safe for the browser and the widget: pure reading, drawing and the dialog's
// look. The React dialog (`AskDialog.tsx`) and the hook that answers
// (`useAskDesk.ts`) are for the web plaza; the widget builds its own (widget/ask.js).
export { ASK_KIND_DETAIL, ASK_TYPES, houseAgentOf, askTypeOf, asksFrom, stampRoleOf, stampsFor, type Ask, type AskType, type Stamp, type StampRole } from "./asks";
export {
  ASKERS_PER_HOUSE,
  WALK_UP_MS,
  WALK_UP_PIXELS,
  askerDrawables,
  askerIsUrgent,
  askerReach,
  askersInVillage,
  askersOf,
  portraitOf,
  walkedUpTo,
  type Asker,
} from "./askers";
export { askTypeIcons, urgentMark } from "./sprites";
export { ASK_FOCUSABLE, STAMP_LOOK, askCss } from "./look";
export { NOTE_NEEDED, answerIsOnRecord, askerButtonWords, noDoorWordsFor, redraftWords, wordsAfterAnswer, type AfterAnswer, type SentBackWords } from "./words";
