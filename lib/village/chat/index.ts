import { stepsDoneWords, type HouseWhiteboard, type PlanStep, type StepName } from "../clipboard";
import type { VillageNews } from "../state/house-status";

// Talking to a house's Claude (step 50). The chat itself runs from the widget
// (widget/chat.js and scripts/hub/house-chat.ts); this is what both hubs say
// about it, and the plan at the top of the chat box. The web hub can't start
// processes, so clicking a house there shows the plan card only.

/** The name of the agent who works in a house while its chat is answering. */
export const CHAT_AGENT = "Claude";

export const CHAT_LIVES_IN_WIDGET_WORDS = "Chat lives in the widget.";

export function talkToHouseWords(project: string): string {
  return `Talk to ${project}'s Claude`;
}

export function planCardButtonWords(project: string): string {
  return `${project}'s plan`;
}

/** A project's plan as the chat box's header shows it; null when the hub can't read one. */
export type ChatPlan = { done: number; total: number; current: StepName | null; next: StepName[] } | null;

const NEXT_AT_MOST = 3;

export function chatPlanOf(steps: readonly PlanStep[]): ChatPlan {
  if (steps.length === 0) return null;
  const current = steps.find((step) => step.state === "current") ?? null;
  const next = steps
    .filter((step) => step.state === "not yet")
    .slice(0, NEXT_AT_MOST)
    .map(({ number, name }) => ({ number, name }));
  return {
    done: steps.filter((step) => step.state === "done").length,
    total: steps.length,
    current: current && { number: current.number, name: current.name },
    next,
  };
}

function stepWords(step: StepName): string {
  return `${step.number}. ${step.name}`;
}

/** The chat box's header lines: steps done, the current step, the next three. */
export function planHeaderLines(plan: ChatPlan): string[] {
  if (plan === null) return ["No plan the hub can read."];
  const lines = [stepsDoneWords(plan.done, plan.total)];
  if (plan.done === plan.total) return [...lines, "Every step is done."];
  lines.push(plan.current === null ? "Now: no step marked current" : `Now: ${stepWords(plan.current)}`);
  if (plan.next.length > 0) lines.push(`Next: ${plan.next.map(stepWords).join(" / ")}`);
  return lines;
}

/** The web hub's plan card for one house, from the whiteboards the village news carries. */
export function planCardLines(project: string, whiteboards: readonly HouseWhiteboard[] | undefined): string[] {
  const lines = whiteboards?.find((board) => board.project === project)?.lines;
  if (lines === undefined || lines === null) return ["No plan the hub can read."];
  if (lines.length === 0) return ["Every step is done."];
  return lines.map((line) => `${line.isCurrent ? "Now" : "Next"}: ${stepWords(line)}`);
}

/**
 * The news with the house's Claude at work while its chat answers, so the house
 * lights a window as any working agent does. A dark house stays dark: the hub
 * can't read its news, and a chat doesn't change that.
 */
export function newsWithChatWorking(news: VillageNews, project: string): VillageNews {
  if (typeof news === "string") return news;
  return {
    ...news,
    projects: news.projects.map((state) => {
      if (state.project !== project || state.isDark || state.agents.some((agent) => agent.name === CHAT_AGENT)) return state;
      const chatting = {
        name: CHAT_AGENT,
        isWorking: true,
        homeSince: news.asOf,
        latest: {
          project,
          agent: CHAT_AGENT,
          request: "chat",
          step: "chat",
          what: "Answering the owner",
          when: news.asOf,
          id: `chat-${project}`,
          status: "working" as const,
          demo: false,
        },
      };
      return { ...state, agents: [...state.agents, chatting], workingCount: state.workingCount + 1 };
    }),
  };
}
