import { stepsDoneWords, type PlanStep, type StepName } from "../clipboard";
import type { VillageNews } from "../state/house-status";

// Talking to a house's crew (steps 50, 54 and 55). The chat itself runs from the widget
// (widget/chat.js and scripts/hub/house-chat.ts); this is what the widget says
// about it, and the plan at the top of the chat box.

export function talkToHouseWords(project: string): string {
  return `Talk to ${project}'s crew`;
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

/**
 * The news with the answering crew member (`agent`, by its file's name, such
 * as "hexx") at work in the house while its chat answers, so they walk over
 * and light a window as any working agent does. A dark house stays dark: the
 * hub can't read its news, and a chat doesn't change that.
 */
export function newsWithChatWorking(news: VillageNews, project: string, agent: string): VillageNews {
  if (typeof news === "string") return news;
  return {
    ...news,
    projects: news.projects.map((state) => {
      if (state.project !== project || state.isDark || state.agents.some((resident) => resident.name === agent && resident.isWorking)) return state;
      const chatting = {
        name: agent,
        isWorking: true,
        homeSince: news.asOf,
        latest: {
          project,
          agent,
          request: "chat",
          step: "chat",
          what: "Answering the owner",
          when: news.asOf,
          id: `chat-${project}`,
          status: "working" as const,
          demo: false,
        },
      };
      const others = state.agents.filter((resident) => resident.name !== agent);
      return { ...state, agents: [...others, chatting], workingCount: state.workingCount + 1 };
    }),
  };
}
