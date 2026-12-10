import type { SeenResult } from "../store/desk-record";
import { waitingCountOf, type ProjectState, type VillageState } from "../village/state/village-state";

// "Seen" is the owner's own mark on a ready result, kept on the hub's record.
// It is not a decision: nothing is sent to any project.

/**
 * The village with the results the owner has seen taken off: they leave the
 * desk and the stack. What the village works out from the feed is untouched;
 * the owner's marks are laid over it, and the count of what is waiting follows.
 */
export function withoutSeenResults(
  village: VillageState,
  seen: readonly Pick<SeenResult, "project" | "resultLineId">[],
): VillageState {
  if (seen.length === 0) return village;
  const isSeen = (project: string, lineId: string) =>
    seen.some((mark) => mark.project === project && mark.resultLineId === lineId);

  const withoutTheSeen = (project: ProjectState): ProjectState => {
    const ready = project.ready.filter((item) => !isSeen(item.line.project, item.line.id));
    return ready.length === project.ready.length ? project : { ...project, ready };
  };
  const projects = village.projects.map(withoutTheSeen);
  const withoutHouse = village.withoutHouse?.map(withoutTheSeen);
  return {
    ...village,
    projects,
    ...(withoutHouse ? { withoutHouse } : {}),
    waitingCount: waitingCountOf(projects, withoutHouse),
  };
}
