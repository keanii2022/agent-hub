import { randomUUID } from "node:crypto";
import { houses } from "../config/houses";
import { feedTimeOf } from "../lib/demo/script";
import type { RealFeed } from "../lib/demo/real-feeds";
import { houseOfFolder } from "../lib/feed/translators/house-folders";
import { FINISH_STATUSES, openRequestsFrom, type FeedLine, type FeedStatus } from "../lib/feed";
import { lookAtRealFeeds, villageNow } from "../lib/hub";
import type { HubStore } from "../lib/store/hub-store";
import { boardTool, stepsTool, tickTool, type PlanToolHub } from "./plan-tools";
import { projectsOf, type ProjectState, type VillageState } from "../lib/village/state/village-state";

// H1: these tools only read the village and add plain feed lines. The store
// they get can't record a decision, and no report can carry a choice or point
// at a waiting line, so nothing here can approve, reject or decide. The plan
// tools (plan-tools.ts) read plans; `tick` is the owner's own tick from chat
// and flips one step's box and status in a PLAN.md, nothing else.
export type ToolStore = Pick<HubStore, "readLines" | "readSeenResults" | "addLines" | "close">;

export type HubTools = PlanToolHub & {
  openStore: () => ToolStore;
  now: () => Date;
  realFeeds: () => readonly RealFeed[];
};

export type ToolAnswer = { text: string; refused: boolean };

export type Tool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  call: (hub: HubTools, input: Record<string, unknown>) => ToolAnswer;
};

export const REPORT_STATUSES = [
  "working",
  "result_ready",
  "done",
  "blocked",
  "failed",
] as const satisfies readonly FeedStatus[];

const REPORT_INPUTS = ["project", "folder", "agent", "what", "status", "request", "step"];
const DEFAULT_AGENT = "claude";
const DEFAULT_REQUEST = "session";
const DEFAULT_STEP = "report";

function answer(text: string): ToolAnswer {
  return { text, refused: false };
}

function refusal(text: string): ToolAnswer {
  return { text, refused: true };
}

function withStore<T>(hub: HubTools, use: (store: ToolStore) => T): T {
  const store = hub.openStore();
  try {
    return use(store);
  } finally {
    store.close();
  }
}

function readVillage(hub: HubTools): VillageState {
  return withStore(hub, (store) =>
    villageNow({ store, now: hub.now(), realFeeds: lookAtRealFeeds(hub.realFeeds()) }),
  );
}

function minutesSince(waitedMs: number): string {
  const minutes = Math.floor(waitedMs / 60_000);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function describeHouse(house: ProjectState): string {
  const name = house.isDemo ? `${house.project} (demo)` : house.project;
  if (house.isDark) {
    return house.whyDark === "feed_failed"
      ? `${name}: dark, its news couldn't be read.`
      : `${name}: dark, no news.`;
  }
  const lines = [`${name}: ${house.agents.length} at home, ${house.workingCount} working.`];
  for (const agent of house.agents) {
    const doing = agent.isWorking ? "working on" : "last did";
    lines.push(`- ${agent.name} ${doing} ${agent.latest.step}: ${agent.latest.what}`);
  }
  return lines.join("\n");
}

function describeWaiting(house: ProjectState): string[] {
  const asks = house.waiting.map((item) => {
    const choices = item.line.choices?.map((choice) => choice.label).join(", ") ?? "";
    const urgent = item.isUrgent ? " Urgent." : "";
    return `- ${house.project}, ${item.line.agent} asks: ${item.line.what} (choices: ${choices}). Waiting ${minutesSince(item.waitedMs)}.${urgent}`;
  });
  const results = house.ready.map(
    (item) => `- ${house.project}, ${item.line.agent} has a result ready: ${item.line.what}`,
  );
  return [...asks, ...results];
}

const houseStatus: Tool = {
  name: "village_houses",
  description: "What each house in the agent village is doing right now: who is home and what they are working on. Only reads.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  call(hub) {
    return answer(readVillage(hub).projects.map(describeHouse).join("\n\n"));
  },
};

const waitingForOwner: Tool = {
  name: "waiting_for_owner",
  description: "Everything in the agent village waiting for the owner: requests to decide and results to look at. Only reads; only the owner decides, at the desk.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  call(hub) {
    const waiting = readVillage(hub).projects.flatMap(describeWaiting);
    if (waiting.length === 0) return answer("Nothing is waiting for the owner.");
    return answer(`${waiting.join("\n")}\n\nOnly the owner decides these, at the hub's desk.`);
  },
};

function isRealProject(hub: HubTools, project: string): boolean {
  return hub.realFeeds().some((feed) => feed.project === project);
}

function isStillWaiting(store: ToolStore, project: string, request: string): boolean {
  const lines: FeedLine[] = store.readLines({ project }).map((stored) => stored.line);
  return openRequestsFrom(lines).some((waiting) => waiting.request === request);
}

const report: Tool = {
  name: "report",
  description:
    "Adds one line to the village for the project this session works in, like any other feed line. It can't ask, approve, reject or decide anything.",
  inputSchema: {
    type: "object",
    properties: {
      project: { type: "string", description: "The project's name, as its house in the village spells it." },
      folder: {
        type: "string",
        description: "The folder this session works in. A house that lists it among its folders gets the report, whatever the project's name.",
      },
      what: { type: "string", description: "One sentence saying what happened." },
      agent: { type: "string", description: `Who is reporting. Defaults to "${DEFAULT_AGENT}".` },
      status: {
        type: "string",
        enum: REPORT_STATUSES,
        description: 'Defaults to "working".',
      },
      request: { type: "string", description: `The piece of work this belongs to. Defaults to "${DEFAULT_REQUEST}".` },
      step: { type: "string", description: `One word for the step it is on. Defaults to "${DEFAULT_STEP}".` },
    },
    required: ["project", "what"],
    additionalProperties: false,
  },
  call(hub, input) {
    const extra = Object.keys(input).find((key) => !REPORT_INPUTS.includes(key));
    if (extra !== undefined) {
      return refusal(
        `A report can only say project, folder, what, agent, status, request and step, not "${extra}". Reports can't approve, reject or decide anything.`,
      );
    }

    const { agent = DEFAULT_AGENT, what, status = "working", request = DEFAULT_REQUEST, step = DEFAULT_STEP } = input;
    const project = (typeof input.folder === "string" ? houseOfFolder(input.folder, houses) : null) ?? input.project;
    const house = projectsOf(houses).find((known) => known.project === project);
    if (house === undefined) {
      const names = projectsOf(houses).map((known) => known.project).join(", ");
      return refusal(`There is no house for ${JSON.stringify(project)} in the village, so nothing was added. Houses: ${names}.`);
    }
    if (!(REPORT_STATUSES as readonly unknown[]).includes(status)) {
      return refusal(
        `A report's status is one of ${REPORT_STATUSES.join(", ")}. Asking the owner to decide only comes from a project's own feed.`,
      );
    }

    const isDemo = house.data === "demo" && !isRealProject(hub, house.project);
    const line = {
      project: house.project,
      agent,
      request,
      step,
      what,
      status,
      when: feedTimeOf(hub.now()),
      id: `report-${randomUUID()}`,
      // A demo house shows scripted lines only (H10), so a report there wears
      // the demo mark too; that way it can never make a demo house look real.
      demo: isDemo,
    };

    try {
      return withStore(hub, (store) => {
        if ((FINISH_STATUSES as readonly unknown[]).includes(status) && isStillWaiting(store, house.project, String(request))) {
          return refusal(`That request is waiting for the owner, and only the owner can close it, at the desk. Nothing was added.`);
        }
        const [added] = store.addLines([line]);
        if (!added.ok) {
          return refusal(`The report wasn't added: ${added.problems.map((problem) => problem.reason).join(" ")}`);
        }
        return answer(`Added to ${house.project}: ${line.what} It shows in the village on the next refresh.`);
      });
    } catch {
      return refusal("The hub's record couldn't be written, so the report wasn't added.");
    }
  },
};

export const HUB_TOOLS: readonly Tool[] = [houseStatus, waitingForOwner, report, boardTool, stepsTool, tickTool];
