import { houses } from "../../../config/houses";

// A house's own inside, as its look sheet in config/houses.ts gives it. The
// stations, cards and who is working stay the same in every house; a look
// only changes the room round them. A house without a look keeps the plain
// room every house had before: its build's walls, a window, a pinboard, wall
// lamps and beds.

/** The room's mood: the colours of its walls and floor, and how the wall is laid. */
export type VibeName = "village office" | "warm workshop";

/**
 * What stands along the back wall's right end.
 *   beds            a bed of its own for a lone agent, bunk beds when shared
 *   long workbench  a workplace: one long bench, no beds (the crew sleep in their cottages)
 *   nothing         the wall is left to the props
 */
export type FurnitureName = "beds" | "long workbench" | "nothing";

/** Everything a look can put in the room. Each has its own spot on the wall or the floor. */
export type LookPropName =
  | "window"
  | "wall lamps"
  | "inbox"
  | "gate"
  | "trays"
  | "scoreboard"
  | "lead cards"
  | "neon sign"
  | "kraft boxes"
  | "box cutter"
  | "tape rolls"
  | "desk phone";

export type HouseLook = {
  readonly vibe: VibeName;
  readonly furniture: FurnitureName;
  /** Drawn in this order, so a later one may stand in front of an earlier one. */
  readonly props: readonly LookPropName[];
};

const lookPropWords: Record<LookPropName, string> = {
  window: "a window",
  "wall lamps": "lamps on the wall",
  inbox: "an inbox where customer emails land",
  gate: "the gate that checks every refund",
  trays: "three trays (paid, your desk, refused)",
  scoreboard: "a small scoreboard",
  "lead cards": "a pinboard of lead cards",
  "neon sign": "a small neon sign",
  "kraft boxes": "kraft-paper boxes stacked by the wall",
  "box cutter": "a box cutter",
  "tape rolls": "tape rolls",
  "desk phone": "an old desk phone for Jack, the AI helper",
};

const furnitureWords: Record<FurnitureName, string | null> = {
  beds: null,
  "long workbench": "a long workbench",
  nothing: null,
};

/** The look sheet of a project's house; null for a house without one, or one for sale. */
export function lookOf(project: string | null): HouseLook | null {
  if (project === null) return null;
  for (const entry of houses) {
    if (!("forSale" in entry) && entry.project === project) return entry.look ?? null;
  }
  return null;
}

function listedInWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** What a look puts in the room, as one plain sentence. */
export function lookInWords(look: HouseLook): string {
  const furniture = furnitureWords[look.furniture];
  const items = [...(furniture ? [furniture] : []), ...look.props.map((prop) => lookPropWords[prop])];
  return items.length === 0 ? "" : `In the room: ${listedInWords(items)}.`;
}
