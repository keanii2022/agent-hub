import type { ColourName } from "../lib/village/engine/palette";
import type { HouseEntry } from "../lib/village/houses/list";
import { streetOf } from "../lib/village/houses/street";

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
  /** The project's social posts, checked and answered from the hub (step 186). */
  readonly posts?: HousePosts;
};

export type HousePosts = {
  /** Where the pictures and clips are, inside the project's folder. The hub opens nothing outside it. */
  readonly media: string;
  /** Prints every post worth showing, one JSON line each (see lib/feed/posts.ts). */
  readonly list: readonly string[];
  /** Reads {id, version, choice, note} as one JSON line on its standard input and prints {accepted, reason}. */
  readonly answer: readonly string[];
  /** Who reworks a post the owner sent back, and how. Without it, sending one back starts nobody. */
  readonly change?: HousePostChange;
};

export type HousePostChange = {
  /** The crew member's agent file name. */
  readonly agent: string;
  /** How posts work in this project, inside the project's folder. */
  readonly guide: string;
  /** The one file in the post's own folder that holds its words. */
  readonly file: string;
  /** Puts the reworked post back in front of the owner; the post's id goes at the end. */
  readonly ready: readonly string[];
  /** Who makes a new picture, clip or sound when the note asks for one, and what they may look at besides the post. Without it, that's the owner's to sort out. */
  readonly picture?: { readonly agent: string; readonly reads: readonly string[] };
};

export type WakeableHouseEntry = HouseEntry & {
  readonly wake?: HouseWake;
  readonly folders?: readonly string[];
  readonly commands?: HouseCommands;
};

/**
 * What a house's Claude may do when the owner talks to it from the widget.
 * Anything allowed here runs; anything refused here never does; anything else
 * (a plain git push, say) is asked of the owner as Allow / Deny in the panel.
 * Words as the claude CLI's --allowedTools and --disallowedTools take them; a
 * refusal beats an allowance.
 */
export type HouseChatRule = {
  readonly allowedTools: readonly string[];
  readonly disallowedTools: readonly string[];
};

// "./**" is the project's folder (where the chat runs) and everything under it.
// Each Can item Keani can switch off in Settings (step 160), as the tools it covers.
export const CREW_CAN_SWITCHES = {
  read: ["Read(./**)", "Grep", "Glob"],
  change: ["Edit(./**)", "Write(./**)"],
  git: ["Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)"],
  tests: ["Bash(npm test:*)", "Bash(npm run test:*)"],
} as const satisfies Record<string, readonly string[]>;

export type CrewCanSwitch = keyof typeof CREW_CAN_SWITCHES;

const CREW_SWITCH_NAMES = Object.keys(CREW_CAN_SWITCHES) as CrewCanSwitch[];

const CREW_NEVER_TOOLS: readonly string[] = [
  // A push asks the owner (step 60); one that rewrites the remote's history never runs.
  "Bash(git push --force:*)",
  "Bash(git push -f:*)",
  "Bash(git push --force-with-lease:*)",
  "Bash(rm:*)",
  "Bash(curl:*)",
  "Bash(wget:*)",
  "WebFetch",
  "WebSearch",
];

/** Keani's Can switches, kept in the hub's data folder as {"off": [switch names]}. */
export const CREW_RULES_FILE = "crew-rules.json";

export function isCrewCanSwitch(name: unknown): name is CrewCanSwitch {
  return typeof name === "string" && (CREW_SWITCH_NAMES as string[]).includes(name);
}

/** The switches a crew-rules file turns off. Anything else in it, however it's written, counts for nothing. */
export function switchesOffOf(file: unknown): CrewCanSwitch[] {
  const off = typeof file === "object" && file !== null ? (file as { off?: unknown }).off : undefined;
  return Array.isArray(off) ? CREW_SWITCH_NAMES.filter((name) => off.includes(name)) : [];
}

/**
 * The crew's rule with some Can items off. It's built only from the lists
 * above, so a switch can take an allowance away (it then waits for Allow or
 * Deny) but never add one, and the Never list can't change.
 */
export function crewRuleWithout(off: readonly CrewCanSwitch[]): HouseChatRule {
  const dropped = new Set<string>(off.flatMap((name) => CREW_CAN_SWITCHES[name]));
  return {
    allowedTools: CREW_SWITCH_NAMES.flatMap((name) => CREW_CAN_SWITCHES[name]).filter((tool) => !dropped.has(tool)),
    disallowedTools: CREW_NEVER_TOOLS,
  };
}

// Everything on. The widget bundles this file and can't read the switches, so
// a chat run asks lib/hub/settings.ts's crewChatRuleIn for the live rule.
export const defaultChatRule: HouseChatRule = crewRuleWithout([]);

export type LookedHouseEntry = WakeableHouseEntry & { readonly chat?: HouseChatRule };

// How each project's house looks. Which projects have a house is not set
// here: the owner picks them in the widget (the "+" on the empty lot, and
// "move out" on a house's right-click), and the hub keeps that pick in its own
// state file (lib/hub/street-file.ts). The houses stand on the lots
// in the order picked, with no gaps. A project without an entry here gets the
// plain look below.
//
//   build    "brick office", "timber workshop", "plaster cottage" or "heart"
//   sign     "green tick marquee", "blue arrow" or "pink star"
//            (the sign spells the project's folder name; 13 letters fit on a
//            line, a longer name needs a hyphen or a space)
//   props    up to four things left outside: "rubber stamp", "stamped papers",
//            "cardboard box", "box cutter". A new kind of prop needs a picture
//            first, in lib/village/houses/props.ts.
//   folders  optional: more folders on this computer that count as the house,
//            and everything under them ("~" is the home folder). The folder
//            it was picked from always counts. A crew run or a session report
//            from one of them lights this house. The hub only compares the
//            names; it never opens or writes them.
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
//            A command that fails, times out or prints junk darkens only its
//            own house.
//   chat     optional: what the house's Claude may do when the owner talks to
//            it from the widget (clicking the house). Without it, the house
//            gets defaultChatRule above: read and edit inside its own folder,
//            read-only git, the project's tests (each can be switched off in
//            Settings); a push asks the owner, a
//            force push, deleting and the web never run.
//
// A crew agent working in a project shows as a resident at work in that
// project's house, read (never written) from the crew hook's file. Where
// that file is: CREW_FILE_VARIABLE, at the bottom. Each crew member lives in
// a cottage of their own and walks to the house to work: see `crew` below.
export type HouseLooks = Omit<Extract<LookedHouseEntry, { project: string }>, "project" | "lot">;

export const houseLooks: Readonly<Record<string, HouseLooks>> = {
  // The heart of the hub, so its house is one.
  "approval-desk": {
    build: "heart",
    sign: "green tick marquee",
    props: ["rubber stamp", "stamped papers"],
  },
  boxcutter: {
    build: "timber workshop",
    sign: "blue arrow",
    props: ["cardboard box", "box cutter"],
    folders: ["~/Projects/boxcutter", "~/Ventures/boxcutter-business"],
    // Step 40: outreach drafts at "email drafted" in Notion. A yes never sends anything.
    // Step 186: Mars's posts. A yes schedules one in Buffer, on BoxCutter's three pages only.
    commands: {
      folder: "~/Projects/boxcutter",
      asks: ["node", "hub/desk.mjs", "asks"],
      decide: ["node", "hub/desk.mjs", "decide"],
      posts: {
        media: "posts",
        list: ["node", "hub/posts.mjs", "list"],
        answer: ["node", "hub/posts.mjs", "answer"],
        change: {
          agent: "mars",
          guide: "posts/README.md",
          file: "post.json",
          ready: ["node", "hub/posts.mjs", "ready"],
          picture: { agent: "sora", reads: ["~/Projects/boxcutter/assets-raw", "~/.claude/skills/night-print/tools"] },
        },
      },
    },
  },
  // The money crew (step 79): its folder is private and lives outside this
  // repo. Its desk brings the crew's asks (accounts, money, publishing,
  // posting, messages) to the owner; a yes only puts the job on the owner's
  // own to-do. Talking to the house may look things up on the web, never run
  // anything.
  "money-crew": {
    build: "plaster cottage",
    sign: "pink star",
    props: ["cardboard box", "stamped papers"],
    commands: { folder: "~/Projects/money-crew", asks: ["node", "hub/desk.mjs", "asks"], decide: ["node", "hub/desk.mjs", "decide"] },
    chat: {
      allowedTools: ["Read(./**)", "Grep", "Glob", "Edit(./**)", "Write(./**)", "WebSearch", "WebFetch"],
      disallowedTools: ["Bash", "NotebookEdit"],
    },
  },
};

export const plainHouseLooks: HouseLooks = { build: "brick office", sign: "green tick marquee", props: [] };

/** The street until the owner first moves a house in or out. The hub itself never gets a house: it is the village. */
export const startingStreet: readonly string[] = ["boxcutter", "big-bro-pager", "demo-day", "year-2029"];

/** The starting street on its lots: what the hub goes by wherever it has no state file to read. */
export const houses: readonly LookedHouseEntry[] = streetOf(startingStreet, houseLooks, plainHouseLooks);

export type CrewEntry = {
  /** The name the crew file uses, which is also the resident's name in the house. */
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
    // Step 39: job drafts at "Draft ready" in Notion.
    commands: { folder: "~/Projects/big-bro-pager", asks: ["node", "hub/desk.mjs", "asks"], decide: ["node", "hub/desk.mjs", "decide"] },
  },
  { place: "notice board", sign: "Notices", crew: ["mars"] },
  { place: "library", sign: "Library", crew: ["maya"] },
  { place: "bank", sign: "Bank", crew: ["benjamin"] },
];

// The live crew file, kept by the hub's own crew hook (scripts/hub/crew-hook.mjs).
// Without the setting it is data/crew.json in the hub's folder; a clone without
// the hook installed simply finds no file and shows no crew. Set it to an empty
// value to turn it off.
export const CREW_FILE_VARIABLE = "HUB_CREW_FILE";
export const CREW_FILE_DEFAULT = "data/crew.json";
