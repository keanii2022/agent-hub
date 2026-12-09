import { houses, mainStreet } from "../../../config/houses";

// A place's own inside, as its look sheet in config/houses.ts gives it. The
// stations, cards and who is working stay the same everywhere; a look only
// changes the room round them. A house without a look keeps the plain room:
// the same corner, in its build's colours, with a window, a corkboard and beds.

/**
 * The room's mood: its colours and its light.
 *   blue daylight  pale blue plaster, a tiled floor, a lamp on and daylight in
 *   moonlit night  dark blue walls, a carpet, moonlight falling through the blinds
 *   warm sun       pink wallpaper, wooden boards, the sun pouring in
 *   mailroom       peach plaster over wooden panels, worn boards, a warm lamp
 */
export type VibeName = "blue daylight" | "moonlit night" | "warm sun" | "mailroom";

/**
 * What stands along the back wall's right end.
 *   beds     a bed of its own for a lone agent, bunk beds when shared
 *   nothing  the wall is left to the props (the crew sleep in their cottages)
 */
export type FurnitureName = "beds" | "nothing";

/** Everything a look can put in the room. Each has its own spot on a wall or the floor. */
export type LookPropName =
  | "window"
  | "corkboard"
  | "ceiling lamp"
  | "pipes"
  | "bookshelf"
  | "coat rack"
  | "rug"
  | "duffel bag"
  | "clothes on the floor"
  | "bottles"
  | "band posters"
  | "movie poster"
  | "skateboard"
  | "old tv"
  | "pizza box"
  | "cans"
  | "boom box"
  | "pink posters"
  | "empty bunk bed"
  | "radiator"
  | "round rug"
  | "plush toys"
  | "books"
  | "pigeonholes"
  | "sorting shelves"
  | "wall clock"
  | "counter"
  | "mail sacks"
  | "parcels"
  | "letters";

export type HouseLook = {
  readonly vibe: VibeName;
  readonly furniture: FurnitureName;
  /** Drawn in this order, so a later one may stand in front of an earlier one. */
  readonly props: readonly LookPropName[];
};

const lookPropWords: Record<LookPropName, string> = {
  window: "a window",
  corkboard: "a corkboard with notes pinned up",
  "ceiling lamp": "a lamp hanging from the ceiling",
  pipes: "pipes along the wall",
  bookshelf: "a crammed bookshelf",
  "coat rack": "coats on a rack",
  rug: "a rug",
  "duffel bag": "a duffel bag",
  "clothes on the floor": "clothes on the floor",
  bottles: "empty bottles",
  "band posters": "band posters",
  "movie poster": "a film poster",
  skateboard: "a skateboard",
  "old tv": "an old TV with a games console",
  "pizza box": "an open pizza box",
  cans: "empty cans",
  "boom box": "a boom box",
  "pink posters": "posters",
  "empty bunk bed": "an empty bunk bed",
  radiator: "a radiator",
  "round rug": "a round rug",
  "plush toys": "plush toys",
  books: "a pile of books",
  pigeonholes: "pigeonholes full of letters",
  "sorting shelves": "sorting shelves",
  "wall clock": "a clock",
  counter: "a counter with a pager on it",
  "mail sacks": "mail sacks",
  parcels: "parcels",
  letters: "letters on the floor",
};

/** The look sheet of a house, found by its project, or by its lot for a house nobody lives in yet; null without one. */
export function lookOf(house: { readonly project: string | null; readonly lot?: { readonly name: string } }): HouseLook | null {
  for (const entry of houses) {
    const isThisHouse =
      "forSale" in entry ? house.project === null && entry.lot === house.lot?.name : entry.project === house.project;
    if (isThisHouse) return entry.look ?? null;
  }
  return null;
}

/** The look sheet of a place on Main Street; null for a place without an inside. */
export function lookOfPlace(place: string): HouseLook | null {
  return mainStreet.find((entry) => entry.place === place)?.look ?? null;
}

function listedInWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** What a look puts in the room, as one plain sentence. */
export function lookInWords(look: HouseLook): string {
  const items = look.props.map((prop) => lookPropWords[prop]);
  return items.length === 0 ? "" : `In the room: ${listedInWords(items)}.`;
}
