import { houses } from "../../../config/houses";
import { projectsOf, villageStateAt, type ProjectState, type VillageState } from "../../../lib/village/state";
import { feedLine, momentAt } from "../../feed/lines";

export const FROZEN_MOMENT = momentAt("08:00");

/** Invented lines: three agents in boxcutter, two working and one asking. */
export const frozenVillage: VillageState = villageStateAt({
  projects: projectsOf(houses),
  lines: [
    feedLine({ at: "01:00", project: "boxcutter", agent: "builder", step: "fix", what: "Fixed the date on the poster" }),
    feedLine({ at: "02:00", project: "boxcutter", agent: "checker", step: "ask", what: "OK to send it?", status: "needs_human" }),
    feedLine({ at: "03:00", project: "boxcutter", agent: "planner", step: "plan", what: "Writing a to-do list", request: "TASK-2" }),
  ],
  now: FROZEN_MOMENT,
});

export function withProject(project: string, change: Partial<ProjectState>): VillageState {
  return {
    ...frozenVillage,
    projects: frozenVillage.projects.map((state) => (state.project === project ? { ...state, ...change } : state)),
  };
}
