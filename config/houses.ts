import { TEAM_HOUSE_PROJECT } from "../lib/demo/scripts/team-house";
import type { ColourName } from "../lib/village/engine/palette";
import type { HouseEntry } from "../lib/village/houses/list";
import type { HouseLook } from "../lib/village/interiors/looks";

export type HouseWake =
  | { readonly kind: "project command"; readonly folder: string; readonly command: readonly string[] }
  | { readonly kind: "claude session"; readonly folder: string; readonly prompt: string };

/** A project's two one-shot commands for the desk, each its words, run in `folder` with no shell. */
export type HouseCommands = {
  readonly folder: string;
  /** Prints what is waiting on the owner, one JSON line per ask. */
  readonly asks: readonly string[];
  /** Reads the owner's pick as one JSON line on its standard input and prints {accepted, reason}. */
  readonly decide: readonly string[];
};

export type WakeableHouseEntry = HouseEntry & {
  readonly wake?: HouseWake;
  readonly folders?: readonly string[];
  readonly commands?: HouseCommands;
};

// look: optional, the house's own inside: a corner of a lived-in room. Without
// it, the room inside is the plain one, in the build's colours. With it:
//   vibe       the room's colours and light: "blue daylight", "moonlit night",
//              "warm sun" or "mailroom"
//   furniture  "beds" (one bed, or bunks when shared) or "nothing" (the crew
//              sleep in their cottages)
//   props      what is on the walls and lying around, drawn in order. Each has
//              its own spot: "window", "corkboard", "ceiling lamp", "pipes",
//              "bookshelf", "coat rack", "rug", "duffel bag", "clothes on the
//              floor", "bottles", "band posters", "movie poster", "skateboard",
//              "old tv", "pizza box", "cans", "boom box", "pink posters",
//              "empty bunk bed", "radiator", "round rug", "plush toys", "books",
//              "pigeonholes", "sorting shelves", "wall clock", "counter",
//              "mail sacks", "parcels", "letters". "sorting shelves" and
//              "empty bunk bed" stand where a whiteboard hangs, so they suit a
//              place without a plan. A new kind of prop needs a picture first,
//              in lib/village/interiors/props.ts.
// A new look is one look entry; the stations and cards stay the same in every house.
export type LookedHouseEntry = WakeableHouseEntry & { readonly look?: HouseLook };

// Every house in the village, and so every project the hub knows.
//
// To add a house, run `npm run house:add`, or add one entry to the list below. That is the whole job: it
// is placed, drawn, named and joined to the desk by a path from this entry.
//
//   project  the project's name, spelled as its neon sign should spell it
//            (13 letters fit on a line; a longer name needs a hyphen or a space)
//   lot      where it stands. Free lots: "far left of the upper street",
//            "far right of the upper street". One house per lot.
//   build    "brick office", "timber workshop" or "plaster cottage"
//   sign     "green tick marquee", "blue arrow" or "pink star"
//   props    up to four things left outside: "rubber stamp", "stamped papers",
//            "cardboard box", "box cutter". A new kind of prop needs a picture
//            first, in lib/village/houses/props.ts.
//   data     "demo" while its activity is scripted, "real" once it is the
//            project's own. A demo house always says DEMO. A real house with
//            no feed of its own is real only while crew runs or session
//            reports in its folders have come in over the last day; until
//            then it plays its scripted day, if it has one, and says DEMO.
//   folders  optional: the folders on this computer that count as the house,
//            and everything under them ("~" is the home folder). A crew run
//            or a session report from one of them lights this house. The hub
//            only compares the names; it never opens or writes them.
//   wake     optional: the one way to wake the house's agent. Its house gets a
//            run button in the widget, and only the owner's press starts a run.
//              { kind: "project command", folder: "/path/to/project", command: ["npm", "run", "agent"] }
//                runs the project's own command in its folder, with no shell.
//              { kind: "claude session", folder: "/path/to/project", prompt: "..." }
//                starts a Claude session in that folder with this prompt.
//            Without it, the house has no run button.
//   commands optional: the project's own asks at the desk, through two
//            one-shot commands the project provides, run in its folder with
//            no shell, each given 15 seconds:
//              { folder: "~/Projects/x", asks: ["npm", "run", "-s", "hub:asks"], decide: ["npm", "run", "-s", "hub:decide"] }
//            asks prints one JSON line per thing waiting on the owner:
//              {"id", "title", "what", "choices": [{"id", "label", "needsNote"?}], "link"?}
//            decide reads the owner's pick as one JSON line on its standard
//            input (never an argument, which npm would hand to a shell),
//              {"id", "choice", "note"} (note is null without one),
//            and prints {"accepted": true|false, "reason": "..."}.
//            Each command sees only PATH, HOME, USER, LANG and TMPDIR from
//            the hub's settings. An ask stays on the desk until two answers
//            in a row leave it out.
//            A house with commands is the project's own: give it data "real".
//            A command that fails, times out or prints junk darkens only its
//            own house.
//
// approval-desk is real only while the hub is started with
// APPROVAL_DESK_DATABASE naming that project's own database file. Without it,
// it plays its scripted day and says DEMO.
//
// A crew agent working in a project shows as a resident at work in that
// project's house, read (never written) from build-board's crew file. Where
// that file is: CREW_FILE_VARIABLE, at the bottom. Each crew member lives in
// a cottage of their own and walks to the house to work: see `crew` below.
//
// An empty house is { forSale: true, lot: "..." }. One kept for a project
// still to come adds comingSoon: true, and its sign says coming soon instead.
// To move a project in, replace that entry with the project's own.
//
// The order of the list is the order the houses are visited in.
export const houses: readonly LookedHouseEntry[] = [
  {
    project: "approval-desk",
    lot: "left of the upper street",
    build: "brick office",
    sign: "green tick marquee",
    props: ["rubber stamp", "stamped papers"],
    look: {
      vibe: "blue daylight",
      furniture: "beds",
      props: [
        "window",
        "pipes",
        "bookshelf",
        "corkboard",
        "coat rack",
        "ceiling lamp",
        "rug",
        "duffel bag",
        "clothes on the floor",
        "bottles",
      ],
    },
    // Set in next.config.ts. Spelled out in full so the page, which can't
    // read the server's settings, gets the same word built in.
    data: process.env.HUB_APPROVAL_DESK_DATA === "real" ? "real" : "demo",
    folders: ["~/Projects/Agents/approval-desk"],
  },
  {
    // The team house. Its name is kept in one place until the owner confirms it.
    project: TEAM_HOUSE_PROJECT,
    lot: "right of the upper street",
    build: "timber workshop",
    sign: "blue arrow",
    props: ["cardboard box", "box cutter"],
    look: {
      vibe: "moonlit night",
      furniture: "nothing",
      props: ["window", "band posters", "corkboard", "movie poster", "skateboard", "old tv", "pizza box", "cans", "boom box"],
    },
    // Real: the crew's work in these folders is its own activity. See `data` above.
    data: "real",
    folders: [`~/Projects/${TEAM_HOUSE_PROJECT}`, `~/Ventures/${TEAM_HOUSE_PROJECT}-business`],
  },
  {
    // Kept for the owner's next project: its sign says coming soon, and nobody works here yet.
    forSale: true,
    comingSoon: true,
    lot: "left of the lower street",
    look: {
      vibe: "warm sun",
      furniture: "nothing",
      props: ["window", "radiator", "pink posters", "empty bunk bed", "round rug", "plush toys", "books"],
    },
  },
  { forSale: true, lot: "right of the lower street" },
];

export type CrewEntry = {
  /** The name build-board's crew file uses, which is also the resident's name in the house. */
  readonly name: string;
  /** The name on the cottage's sign. Small capitals; 8 letters at most fit. */
  readonly sign: string;
  /** What they do, on a second line under the name. Every other board stands higher, so up to 14 letters fit. */
  readonly role: string;
  /** The cottage's door, and the stripe and bulb on its owner's head, so the crew can be told apart. */
  readonly colour: ColourName;
};

// The crew, one cottage each, in a row along the bottom of the plaza: the
// first five left of the middle path, the rest right of it. Ten fit.
export const crew: readonly CrewEntry[] = [
  { name: "hexx", sign: "Hexx", role: "Builder", colour: "sunset" },
  { name: "carmina", sign: "C", role: "Tester", colour: "pink" },
  { name: "mello", sign: "Mello", role: "Reviewer", colour: "teal" },
  { name: "jig", sign: "Jig", role: "Skeptic", colour: "lime" },
  { name: "maya", sign: "Maya", role: "Researcher", colour: "violet" },
  { name: "sora", sign: "Sora", role: "Designer", colour: "cyan" },
  { name: "mars", sign: "Mars", role: "Publicist", colour: "ember" },
  { name: "neo", sign: "Neo", role: "Sensei", colour: "grass" },
  { name: "big-bro", sign: "Big Bro", role: "Chief of Staff", colour: "peach" },
  { name: "benjamin", sign: "Benjamin", role: "Accountant", colour: "lamp" },
];

export type MainStreetEntry = MainStreetPlaceEntry &
  (
    | {
        /**
         * A project without a house whose work happens in this place's back room,
         * whoever does it. At the post office, anything it has waiting for the
         * owner lights the pager on the wall.
         */
        readonly backRoom: string;
        /** The back room project's own asks at the desk, exactly like a house's `commands` above. */
        readonly commands?: HouseCommands;
      }
    | { readonly backRoom?: undefined; readonly commands?: undefined }
  );

type MainStreetPlaceEntry = {
  /** Which place it is. Each has its own picture, so there is one of each. */
  readonly place: "post office" | "notice board" | "library" | "bank";
  /** The board over it. Small capitals; 11 letters at most fit. */
  readonly sign: string;
  /** Crew members whose work in a project without a house happens here. The door wears the first one's colour. */
  readonly crew: readonly string[];
  /**
   * Its inside, the same kind of look sheet a house has (see `look` above). A
   * place with a door and a look opens like a house: whoever of its crew is
   * at work there sits at a station inside.
   */
  readonly look?: HouseLook;
};

// Main Street, a street of its own along the bottom of the plaza, below the
// cottages: where the crew go for work that isn't coding. A crew member working in a
// project with a house still goes to that house. Working in a project without
// one, they go to the place whose back room it is, else to their own place
// below, else they stay home. Two places stand each side of the walk down to
// it, in this order from left to right.
export const mainStreet: readonly MainStreetEntry[] = [
  {
    place: "post office",
    sign: "Post office",
    crew: ["big-bro"],
    backRoom: "big-bro-pager",
    // Big Bro's mailroom. It has no plan, so no whiteboard: the sorting shelves hang there.
    look: {
      vibe: "mailroom",
      furniture: "nothing",
      props: [
        "window",
        "pigeonholes",
        "sorting shelves",
        "corkboard",
        "wall clock",
        "ceiling lamp",
        "counter",
        "mail sacks",
        "parcels",
        "letters",
      ],
    },
  },
  { place: "notice board", sign: "Notices", crew: ["mars"] },
  { place: "library", sign: "Library", crew: ["maya"] },
  { place: "bank", sign: "Bank", crew: ["benjamin"] },
];

// build-board's live crew file. Without the setting, the hub looks for it in
// its usual place under the home folder; a clone without build-board simply
// finds no file and shows no crew. Set it to an empty value to turn it off.
export const CREW_FILE_VARIABLE = "HUB_CREW_FILE";
export const CREW_FILE_IN_HOME = "Library/Application Support/Übersicht/widgets/build-board/.crew.json";
