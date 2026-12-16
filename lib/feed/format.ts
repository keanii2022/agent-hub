export const FEED_STATUSES = [
  "working",
  "needs_human",
  "result_ready",
  "done",
  "blocked",
  "failed",
] as const;

export type FeedStatus = (typeof FEED_STATUSES)[number];

export const WAITING_STATUS = "needs_human";
/** On the hub's "-answered" line: the owner's note sent the ask back for rework, so the same ask printed again is a fresh one. */
export const SENT_BACK_FOR_REWORK = "sent_back_for_rework";

export const FINISH_STATUSES = [
  "done",
  "blocked",
  "failed",
] as const satisfies readonly FeedStatus[];

export const FEED_FIELDS = [
  "project",
  "agent",
  "request",
  "step",
  "what",
  "status",
  "when",
  "id",
  "refers_to",
  "choices",
  "urgent",
  "details",
  "demo",
] as const;

export type FeedField = (typeof FEED_FIELDS)[number];

export const ALWAYS_NEEDED_FEED_FIELDS = [
  "project",
  "agent",
  "request",
  "step",
  "what",
  "status",
  "when",
  "id",
  "demo",
] as const satisfies readonly FeedField[];

export const SYSTEM_AGENT = "system";

/** The step of an agent's line saying it has left its house: until it comes back, it isn't home. */
export const LEAVE_STEP = "leave";

/** A moment written the way a feed line's `when` is: UTC, whole seconds without the zero fraction. */
export function feedTimeOf(moment: Date): string {
  return moment.toISOString().replace(/\.000Z$/, "Z");
}

export type FeedChoice = {
  id: string;
  label: string;
};

export const CHOICE_FIELDS = ["id", "label"] as const satisfies readonly (keyof FeedChoice)[];

export const APPROVE_CHOICE_ID = "approve";
export const REJECT_CHOICE_ID = "reject";

/** Where a line's details name the choices that need the owner's note, besides a reject (step 38). */
export const NOTES_NEEDED_FOR = "notesNeededFor";

/** A reject always needs the owner's note (H7), and so does any choice the line's details name in `notesNeededFor`. */
export function choiceNeedsNote(line: Pick<FeedLine, "details">, choiceId: string): boolean {
  if (choiceId === REJECT_CHOICE_ID) return true;
  const { details } = line;
  if (typeof details !== "object" || details === null || Array.isArray(details)) return false;
  const named = details[NOTES_NEEDED_FOR];
  return Array.isArray(named) && named.includes(choiceId);
}

export const STAGE_1_CHOICES: readonly FeedChoice[] = [
  { id: APPROVE_CHOICE_ID, label: "Approve" },
  { id: REJECT_CHOICE_ID, label: "Reject" },
];

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

type FeedLineCommon = {
  project: string;
  agent: string;
  request: string;
  step: string;
  what: string;
  when: string;
  id: string;
  refers_to?: string;
  urgent?: boolean;
  details?: JsonValue;
  demo: boolean;
};

export type WaitingFeedLine = FeedLineCommon & {
  status: typeof WAITING_STATUS;
  choices: FeedChoice[];
};

export type PlainFeedLine = FeedLineCommon & {
  status: Exclude<FeedStatus, typeof WAITING_STATUS>;
  choices?: never;
};

export type FeedLine = WaitingFeedLine | PlainFeedLine;
