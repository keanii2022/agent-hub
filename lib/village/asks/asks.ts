import { deskItemsFrom, type DeskItem } from "../../desk/waiting";
import { REJECT_CHOICE_ID, SYSTEM_AGENT, choiceNeedsNote, type FeedChoice, type FeedLine, type JsonValue } from "../../feed/format";
import type { VillageState } from "../state/village-state";

// What an ask looks like as a game moment in the village (step 46): which icon
// it carries, which words its stamps say, and which of its own choices each
// stamp sends. Read off the same desk items the desk shows, so the two never
// disagree about what is waiting.

export type AskType = "email" | "outreach" | "money" | "post";

/** Green go, orange edit, red no. */
export type StampRole = "go" | "edit" | "no";

export type Stamp = {
  /** The line's own choice this stamp sends. A stamp never stands for a choice the line doesn't list. */
  choice: FeedChoice;
  /** What the stamp says. */
  words: string;
  /** Its colour; null when the choice is neither a go, an edit nor a no. */
  role: StampRole | null;
  /** Pressing it opens a note box first (H7, step 39a). */
  needsNote: boolean;
};

export type Ask = DeskItem & {
  type: AskType;
  stamps: Stamp[];
  /** Who brings it: the agent, or the house's own agent for an ask the project itself prints. */
  from: string;
  /** A short title when the line has one: the letter's SUBJ. */
  title: string | null;
  /** The text the dialog shows, cut to two lines on screen. */
  preview: string;
  /** Everything the letter shows under FROM and SUBJ. */
  fullText: string;
};

export const ASK_TYPES: readonly AskType[] = ["email", "outreach", "money", "post"];

/** A house's own resident: it brings the asks its project prints itself, which no crew agent wrote. */
export function houseAgentOf(project: string): string {
  return `${project} agent`;
}

/** The detail a line may carry to say what kind of ask it is. */
export const ASK_KIND_DETAIL = "kind";

const KIND_WORDS: Readonly<Record<string, AskType>> = {
  email: "email",
  email_reply: "email",
  reply: "email",
  outreach: "outreach",
  client_outreach: "outreach",
  money: "money",
  refund: "money",
  payment: "money",
  expense: "money",
  post: "post",
  public_post: "post",
  social: "post",
};

const STAMP_WORDS: Readonly<Record<AskType, Partial<Record<StampRole, string>>>> = {
  email: { go: "SEND", edit: "EDIT", no: "HOLD" },
  outreach: { go: "SEND", edit: "EDIT", no: "SKIP" },
  money: { go: "CANCEL IT", no: "KEEP BOTH" },
  post: { go: "POST", edit: "EDIT", no: "NOT YET" },
};

const ROLE_ORDER: readonly StampRole[] = ["go", "edit", "no"];
const NO_CHOICE_IDS = new Set([REJECT_CHOICE_ID, "no", "hold", "skip", "not_yet", "later", "decline", "keep", "keep_both"]);
const EDIT_CHOICE_IDS = new Set(["edit", "change", "changes", "make_changes"]);

function detailsOf(line: Pick<FeedLine, "details">): Readonly<Record<string, JsonValue>> {
  const { details } = line;
  return typeof details === "object" && details !== null && !Array.isArray(details) ? details : {};
}

function textDetail(line: Pick<FeedLine, "details">, ...names: string[]): string | null {
  const details = detailsOf(line);
  for (const name of names) {
    const value = details[name];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

/** From the line's own `kind` detail, else a line about an amount is money, else a letter. */
export function askTypeOf(line: Pick<FeedLine, "details">): AskType {
  const kind = textDetail(line, ASK_KIND_DETAIL)?.toLowerCase().replace(/[\s-]+/g, "_");
  if (kind !== undefined && kind in KIND_WORDS) return KIND_WORDS[kind];
  return typeof detailsOf(line).amount === "number" ? "money" : "email";
}

function roleOf(line: Pick<FeedLine, "details">, choice: FeedChoice): StampRole {
  if (NO_CHOICE_IDS.has(choice.id)) return "no";
  if (EDIT_CHOICE_IDS.has(choice.id) || choiceNeedsNote(line, choice.id)) return "edit";
  return "go";
}

/** Which stamp a choice of this line is: an edit sends the draft back for a rewrite, a no sends back the owner's reason. */
export function stampRoleOf(line: Pick<FeedLine, "details" | "choices">, choiceId: string): StampRole | null {
  const choice = line.choices?.find((each) => each.id === choiceId);
  return choice === undefined ? null : roleOf(line, choice);
}

/**
 * One stamp per choice the line lists. When the choices fall one each onto
 * go, edit and no, and the type has words for them, the stamps say the type's
 * words in that order. Otherwise they say the choices' own labels. The money
 * words are about a double charge, so they are only used when the go choice is
 * a cancel.
 */
export function stampsFor(line: Pick<FeedLine, "details" | "choices">, type: AskType): Stamp[] {
  const choices = line.choices ?? [];
  const placed = choices.map((choice) => ({ choice, role: roleOf(line, choice), needsNote: choiceNeedsNote(line, choice.id) }));
  const roles = new Set(placed.map((stamp) => stamp.role));
  const words = STAMP_WORDS[type];
  const go = placed.find((stamp) => stamp.role === "go");
  const fits =
    go !== undefined &&
    roles.size === placed.length &&
    placed.every((stamp) => words[stamp.role] !== undefined) &&
    (type !== "money" || /cancel/i.test(`${go.choice.id} ${go.choice.label}`));

  if (!fits) return placed.map((stamp) => ({ ...stamp, words: stamp.choice.label.toUpperCase() }));
  return ROLE_ORDER.flatMap((role) =>
    placed.filter((stamp) => stamp.role === role).map((stamp) => ({ ...stamp, words: words[role] as string })),
  );
}

function askOf(item: DeskItem): Ask {
  const { line } = item;
  const type = askTypeOf(line);
  // A project's own printed ask carries its title and text apart; its `what` joins them.
  const ownText = textDetail(line, "draft", "body", "text", "what");
  return {
    ...item,
    type,
    stamps: stampsFor(line, type),
    from: line.agent === SYSTEM_AGENT ? houseAgentOf(line.project) : line.agent,
    title: textDetail(line, "title", "subject", "job"),
    preview: ownText ?? line.what,
    fullText: ownText ?? line.what,
  };
}

/** Every decision waiting for the owner, in the desk's order. */
export function asksFrom(village: VillageState): Ask[] {
  return deskItemsFrom(village)
    .filter((item) => item.kind === "decision")
    .map(askOf);
}
