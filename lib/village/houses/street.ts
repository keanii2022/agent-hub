import type { HouseLooks, LookedHouseEntry } from "../../../config/houses";

// The street the owner picked, turned into the house list the village is
// built from: each project on the next lot, in the order picked, so moving a
// house out closes the gap. The first lot left over stays for sale, and that
// is where the widget's "+" stands. A house built as a heart skips the line:
// it always stands alone on its own lot in the middle. Nothing here reads or
// writes a file.

/** The lots in the order houses take them: the upper street left to right, then the lower street's two ends. */
export const STREET_LOTS = [
  "far left of the upper street",
  "left of the upper street",
  "right of the upper street",
  "far right of the upper street",
  "left of the lower street",
  "right of the lower street",
] as const;

export const STREET_HOLDS = STREET_LOTS.length;

/** The heart of the hub's own lot, in the middle at the head of the road. */
export const HEART_LOT = "top of the road";
export const HEART_BUILD = "heart";

// The two lots either side of the heart stay open grass, so the heart stands alone.
const LOTS_BESIDE_A_HEART: readonly LotName[] = STREET_LOTS.filter((lot) => lot !== "left of the upper street" && lot !== "right of the upper street");

type LotName = (typeof STREET_LOTS)[number];

function heartOf(projects: readonly string[], looks: Readonly<Record<string, HouseLooks>>): string | undefined {
  return projects.find((project) => looks[project]?.build === HEART_BUILD);
}

/** How many houses `street` can hold: one fewer with a heart on it, since the heart keeps its sides clear. */
export function streetHoldsFor(street: readonly (string | StreetHouse)[], looks: Readonly<Record<string, HouseLooks>>): number {
  const projects = street.map((picked) => (typeof picked === "string" ? picked : picked.project));
  return heartOf(projects, looks) === undefined ? STREET_HOLDS : LOTS_BESIDE_A_HEART.length + 1;
}

/** One house the owner moved in: the project, and the folder it was picked from when known. */
export type StreetHouse = { readonly project: string; readonly folder?: string };

/**
 * The house list for `street`: each project with its own looks (or `plain`),
 * on its lot, then the empty lot. Houses past the last lot are left off: the
 * hub never moves one in there, so only a hand-edited state file has them.
 */
export function streetOf(
  street: readonly (string | StreetHouse)[],
  looks: Readonly<Record<string, HouseLooks>>,
  plain: HouseLooks,
): LookedHouseEntry[] {
  const picked = street.map((house) => (typeof house === "string" ? { project: house, folder: undefined } : house));
  const heart = heartOf(picked.map((house) => house.project), looks);
  const lots: readonly string[] = heart === undefined ? STREET_LOTS : LOTS_BESIDE_A_HEART;
  let nextLot = 0;
  const onLots: LookedHouseEntry[] = [];
  for (const { project, folder } of picked) {
    const lot = project === heart ? HEART_LOT : lots[nextLot++];
    if (lot === undefined) continue;
    const own = looks[project] ?? plain;
    const folders = [...(folder === undefined ? [] : [folder]), ...(own.folders ?? []).filter((listed) => listed !== folder)];
    onLots.push({ ...own, project, lot, ...(folders.length > 0 && { folders }) });
  }
  const emptyLot = lots[nextLot];
  return emptyLot === undefined ? onLots : [...onLots, { forSale: true, lot: emptyLot }];
}
