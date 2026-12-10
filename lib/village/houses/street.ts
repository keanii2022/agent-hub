import type { HouseLooks, LookedHouseEntry } from "../../../config/houses";

// The street the owner picked, turned into the house list the village is
// built from: each project on the next lot, in the order picked, so moving a
// house out closes the gap. The first lot left over stays for sale, and that
// is where the widget's "+" stands. Nothing here reads or writes a file.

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
  const onLots = street.slice(0, STREET_HOLDS).map((picked, index): LookedHouseEntry => {
    const { project, folder } = typeof picked === "string" ? { project: picked, folder: undefined } : picked;
    const own = looks[project] ?? plain;
    const folders = [...(folder === undefined ? [] : [folder]), ...(own.folders ?? []).filter((listed) => listed !== folder)];
    return { ...own, project, lot: STREET_LOTS[index], ...(folders.length > 0 && { folders }) };
  });
  const emptyLot = STREET_LOTS[onLots.length];
  return emptyLot === undefined ? onLots : [...onLots, { forSale: true, lot: emptyLot }];
}
