import type { PlacedHouse } from "../houses/place";
import type { HouseStatus, StatusOf } from "../houses/state";
import type { ProjectState, VillageState } from "./village-state";

// From what the village believes to what each house shows. A house shows one
// window per agent at home: bright while that agent works, soft while it is in
// but between jobs. An agent who has walked out to the desk has turned its
// lamp off: its window is dark until it is back. A house has only so many
// windows, so the count on the wall stops there; the state itself always has
// the true number.

/** The words hung on a house the hub has heard nothing from. */
export const NO_NEWS_NOTE = "no news";

/**
 * What the page knows about the village: its state, or "loading" before the
 * hub's first answer, or "unreachable" when the hub gave none.
 */
export type VillageNews = VillageState | "loading" | "unreachable";

function dark(note: string | null): HouseStatus {
  return { litWindows: 0, softWindows: 0, isDark: true, note };
}

/** The names of a project's agents who are out of its house right now. */
export type AwayAgentsOf = (project: string) => readonly string[];

/** True when a question waits on the owner in `project`'s house, or its chat waits on an approval. */
export function needsYouIn(news: VillageState, project: string): boolean {
  const state = news.projects.find((candidate) => candidate.project === project);
  return (state !== undefined && state.waiting.length > 0) || (news.approvalsWaiting ?? []).includes(project);
}

/** How far the project's plan is, from its whiteboard; undefined when the hub reads no plans. */
export function planOf(news: VillageState, project: string): HouseStatus["plan"] {
  if (news.whiteboards === undefined) return undefined;
  const lines = news.whiteboards.find((board) => board.project === project)?.lines ?? null;
  if (lines === null) return "none";
  return lines.length === 0 ? "done" : "under way";
}

/** What the news says about the house's plan and the owner, on top of its lights. */
function marksOf(news: VillageState, project: string, picked: string | null): Partial<HouseStatus> {
  const plan = planOf(news, project);
  return {
    ...(plan !== undefined && { plan }),
    ...(needsYouIn(news, project) && { needsYou: true }),
    ...(picked === project && { isPicked: true }),
  };
}

/**
 * What one house shows. `awayAgents` names the agents who live there but are
 * out walking right now: they light no window. `picked` is the project the
 * owner has open, if any.
 */
export function houseStatusFrom(
  house: PlacedHouse,
  news: VillageNews,
  awayAgents: readonly string[] = [],
  picked: string | null = null,
): HouseStatus {
  if (house.isForSale || house.project === null) return dark(null);
  // Nothing is known yet, so nothing is claimed: no light, and no note either.
  if (news === "loading") return dark(null);
  if (news === "unreachable") return dark(NO_NEWS_NOTE);

  const marks = marksOf(news, house.project, picked);
  const project = news.projects.find((state) => state.project === house.project) ?? null;
  if (project === null || project.isDark) return { ...dark(NO_NEWS_NOTE), ...marks };
  const away = project.agents.filter((agent) => awayAgents.includes(agent.name));
  const workingAway = away.filter((agent) => agent.isWorking).length;
  const litWindows = project.workingCount - workingAway;
  return {
    litWindows,
    softWindows: project.agents.length - away.length - litWindows,
    isDark: false,
    note: null,
    ...(away.length > 0 && { agentsAway: away.length }),
    ...(workingAway > 0 && { workingAway }),
    ...marks,
  };
}

/**
 * What every house shows. `awayAgentsOf` says who is out of each house; left
 * out, everyone at home is in. `picked` is the project the owner has open.
 */
export function statusOfVillage(news: VillageNews, awayAgentsOf: AwayAgentsOf = () => [], picked: string | null = null): StatusOf {
  return (house) => houseStatusFrom(house, news, house.project === null ? [] : awayAgentsOf(house.project), picked);
}

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function describeProject(project: ProjectState): string {
  if (project.isDark) return `${project.project}: ${NO_NEWS_NOTE}.`;
  const parts =
    project.agents.length === 0
      ? ["nobody home"]
      : [counted(project.agents.length, "agent home", "agents home"), `${project.workingCount} working`];
  if (project.waiting.length > 0) {
    parts.push(`${project.waiting.length} waiting for your answer`);
  }
  return `${project.project}: ${parts.join(", ")}.`;
}

/** What the houses are showing, in plain sentences, for whoever cannot see the picture. Empty before the first news. */
export function describeVillageNews(news: VillageNews): string {
  if (news === "loading") return "";
  if (news === "unreachable") return "There is no news from any house.";
  return news.projects.map(describeProject).join(" ");
}
