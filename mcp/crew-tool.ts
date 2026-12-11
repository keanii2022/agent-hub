import { loadCrew, rosterOf } from "../scripts/hub/crew-hook.mjs";
import type { Tool } from "./tools";

// build-board's `crew`, with the same answer. The crew hook keeps the file;
// reading it sweeps it first, as build-board did, so an agent that was stopped
// (which sends no SubagentStop) shows as failed rather than still working.

export type CrewToolHub = {
  /** The crew file, or null when the crew list is turned off. */
  crewFile?: () => string | null;
};

type Run = { who: string; status: string; project: string; task?: string; started: number; ended?: number; reason?: string | null };
type Member = { status: string; runs: Run[]; last?: Run | null };

function ago(seconds: number, now: number): string {
  const quiet = Math.max(0, Math.floor(now - seconds));
  if (quiet < 3600) return `${Math.floor(quiet / 60)}m ago`;
  if (quiet < 86400) return `${Math.floor(quiet / 3600)}h ago`;
  return `${Math.floor(quiet / 86400)}d ago`;
}

const isBusy = (member: Member) => member.status === "working" || member.status === "stuck";

export const crewTool: Tool = {
  name: "crew",
  description:
    "Who's working: each crew agent running right now (project, task, working or stuck) and how the others' last job went (done, failed, stopped). Call this for 'who's working?' / 'what's Hexx doing?'.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  call(hub) {
    const file = hub.crewFile?.() ?? null;
    if (file === null) return { text: "The crew list is turned off (HUB_CREW_FILE is set empty).", refused: true };
    let roster: Record<string, Member>;
    try {
      roster = rosterOf(loadCrew(file)) as Record<string, Member>;
    } catch {
      return { text: "The crew file couldn't be read.", refused: true };
    }
    const now = Date.now() / 1000;
    const members = Object.entries(roster).sort(
      ([firstName, first], [secondName, second]) =>
        Number(isBusy(second)) - Number(isBusy(first)) || firstName.localeCompare(secondName),
    );
    if (members.length === 0) return { text: "Nobody's run yet. The crew shows up here once an agent starts.", refused: false };

    const lines: string[] = [];
    for (const [who, member] of members) {
      for (const run of member.runs) {
        const task = run.task ? ` (${run.task})` : "";
        lines.push(`${who}: ${run.status} on ${run.project}${task} · started ${ago(run.started, now)}`);
      }
      const last = member.last;
      if (member.runs.length === 0 && last) {
        const why = last.reason ? ` (${last.reason})` : "";
        lines.push(`${who}: ${last.status}${why} w/ ${last.task || "a job"} on ${last.project} · ${ago(last.ended ?? now, now)}`);
      }
    }
    return { text: lines.join("\n"), refused: false };
  },
};
