import type { VillageState, WaitingItem } from "../village/state/village-state";

// What lies on the owner's desk in the village, worked out from the village's
// state and nothing else: the paperwork, the askers and the widget read the
// same answer, so they can never disagree about what is waiting.

export type DeskItem = WaitingItem & {
  /** The project and the line's id: the same name the plaza keeps this paperwork under. */
  key: string;
  project: string;
  /** The id of the waiting line itself: what the owner's answer will point at. */
  lineId: string;
};

function deskItemOf(item: WaitingItem): DeskItem {
  return {
    ...item,
    key: `${item.line.project}/${item.line.id}`,
    project: item.line.project,
    lineId: item.line.id,
  };
}

function firstOf(first: boolean, second: boolean): number {
  return Number(second) - Number(first);
}

/**
 * Urgent first. Then what needs an answer before what is only there to read,
 * because an agent stands still until it is answered. Inside each of those,
 * the longest wait on top.
 */
function inDeskOrder(first: DeskItem, second: DeskItem): number {
  return (
    firstOf(first.isUrgent, second.isUrgent) ||
    firstOf(first.kind === "decision", second.kind === "decision") ||
    second.waitedMs - first.waitedMs ||
    (first.key < second.key ? -1 : first.key > second.key ? 1 : 0)
  );
}

/** Everything waiting for the owner from every project, in the order the asks are brought in. */
export function deskItemsFrom(village: VillageState): DeskItem[] {
  return [...village.projects, ...(village.withoutHouse ?? [])]
    .flatMap((project) => [...project.waiting, ...project.ready].map(deskItemOf))
    .sort(inDeskOrder);
}
