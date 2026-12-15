import type { HouseLooks, LookedHouseEntry } from "../../../config/houses";

// The street the owner picked, turned into the house list the village is
// built from: each project on the next lot, in the order picked, so moving a
// house out closes the gap. The first lot left over stays for sale, and that
// is where the widget's "+" stands. A house built as a heart skips the line:
// it always stands alone on its own lot in the middle, and the money crew
// lives next door to it. Nothing here reads or writes a file.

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

/** With a heart, the upper street is re-cut into five even lots around it, so the row never overlaps. */
export const HEART_ROW_LOTS = ["far left by the heart", "left of the heart", HEART_LOT, "right of the heart", "far right by the heart"] as const;
/** The two lots either side of the heart: open grass, until the money crew or a full street needs them. */
const NEXT_TO_THE_HEART: readonly string[] = ["left of the heart", "right of the heart"];
const LOTS_BESIDE_A_HEART: readonly string[] = ["far left by the heart", "far right by the heart", "left of the lower street", "right of the lower street"];

/** Projects that live next door to the heart (Keani 2026-12-14: the money crew, the hall and the approval desk sit together). */
export const BESIDE_THE_HEART: readonly string[] = ["money-crew"];


function heartOf(projects: readonly string[], looks: Readonly<Record<string, HouseLooks>>): string | undefined {
  return projects.find((project) => looks[project]?.build === HEART_BUILD);
}

/** How many houses `street` can hold: the heart brings its own lot, and a full street fills the grass beside it rather than leaving a house off. */
export function streetHoldsFor(street: readonly (string | StreetHouse)[], looks: Readonly<Record<string, HouseLooks>>): number {
  const projects = street.map((picked) => (typeof picked === "string" ? picked : picked.project));
  return heartOf(projects, looks) === undefined ? STREET_HOLDS : STREET_HOLDS + 1;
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
  // Beside a heart, the money crew moves in next door first; other houses fill the street, then the grass by the heart.
  const besideFree: string[] = heart === undefined ? [] : [...NEXT_TO_THE_HEART];
  const lots: string[] = heart === undefined ? [...STREET_LOTS] : [...LOTS_BESIDE_A_HEART];
  const besideFor = new Map<string, string>();
  if (heart !== undefined) {
    for (const { project } of picked) {
      if (BESIDE_THE_HEART.includes(project) && besideFree.length > 0) besideFor.set(project, besideFree.shift()!);
    }
  }
  const takeLot = (): string | undefined => lots.shift() ?? besideFree.shift();
  const onLots: LookedHouseEntry[] = [];
  for (const { project, folder } of picked) {
    const lot = project === heart ? HEART_LOT : (besideFor.get(project) ?? takeLot());
    if (lot === undefined) continue;
    const own = looks[project] ?? plain;
    const folders = [...(folder === undefined ? [] : [folder]), ...(own.folders ?? []).filter((listed) => listed !== folder)];
    onLots.push({ ...own, project, lot, ...(folders.length > 0 && { folders }) });
  }
  const emptyLot = takeLot();
  return emptyLot === undefined ? onLots : [...onLots, { forSale: true, lot: emptyLot }];
}
