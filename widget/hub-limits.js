// The hub's own limits, in plain JS so the hub (TypeScript) and the phone page
// (served from /widget/) read the same number.

/** The longest message the hub takes into a house's chat. */
export const HUB_MESSAGE_LETTERS_AT_MOST = 4000;
