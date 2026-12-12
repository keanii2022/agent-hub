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

/** A step as the header says it: the number and name, without the "(Keani 2026-12-11)" note at the end. */
function shortStepWords(step: StepName): string {
  return `${step.number}. ${step.name.replace(/\s*\([^()]*\)\s*$/, "")}`;
}

/** The chat box's header: one plain line, the step being worked on and how far along the plan is. */
export function planHeaderLines(plan: ChatPlan): string[] {
  if (plan === null) return ["No plan the hub can read."];
  const progress = `${plan.done} of ${plan.total} done`;
  if (plan.done === plan.total) return [`Every step is done (${progress}).`];
  if (plan.current === null) return [`No step marked as being worked on · ${progress}`];
  return [`Working on step ${shortStepWords(plan.current)} · ${progress}`];
}

/**
 * The chat's one-tap buttons (step 60b). Each sends a fixed message the normal
 * way, opening with the builder's name so the routing picks him; the owner's
 * turn shows the button's words instead of the whole message.
 */
export type QuickAsk = { id: "next" | "left" | "commit" | "phone"; label: string; message: string };

export const QUICK_ASKS: readonly QuickAsk[] = [
  {
    id: "next",
    label: "Next step",
    message: "Hexx, build the current step in PLAN.md (or the next one not done). Run the tests. Don't commit. Reply in a sentence or two: what I can try now, and what's next.",
  },
  {
    id: "left",
    label: "What's left",
    message:
      "Hexx, in two or three short sentences: where the project stands against its goal, what's left, and whether anything isn't on GitHub yet. Read only: change nothing.",
  },
  {
    id: "commit",
    label: "Commit + push",
    message:
      "Hexx, commit the finished work and push it, following my commit rules in CLAUDE.md: one commit per step, a short step-named message, my usual author, never a Co-Authored-By or AI trailer. Check `git status -sb` shows nothing ahead, then reply in one line that it's on GitHub.",
  },
  {
    id: "phone",
    label: "Phone link",
    message:
      "Hexx, get me a link to try this project on my phone. Reuse a dev server and a cloudflared quick tunnel that are already running if they're alive: check before starting new ones, because restarting them too often hits Cloudflare's 429 limit. Start a new tunnel only if none is alive. Reply with the https link on its own line.",
  },
];

export function resumeMessageFor(display: string): string {
  return `${display}, pick up where you left off.`;
}

export function simplerMessageFor(display: string): string {
  return `${display}, say that again, simpler.`;
}

export function deeperMessageFor(display: string): string {
  return `${display}, go deeper on that.`;
}

const TEACH_MESSAGE = /^[^,]+, teach me: what are you doing here and why\?/;

export function teachMessageFor(display: string): string {
  return `${display}, teach me: what are you doing here and why? Get technical so I learn, explain each term once, use this project as the example, and end with one quick question to check I got it.`;
}

/**
 * The Parallel button (step 60d) sends the owner's own /parallel command to the
 * builder. `claude -p` expands a slash command in the prompt as the CLI does.
 */
export const PARALLEL_MESSAGE = "/parallel";
export const PARALLEL_LABEL = "Parallel";

export function parallelConfirmWords(project: string): string {
  return `Run parallel on ${project}? Builds every step left, pushes each wave.`;
}

/** What the owner's turn shows: a button's words for its message, else the message itself. */
export function ownerWordsOf(text: string): string {
  if (text.trim() === PARALLEL_MESSAGE) return PARALLEL_LABEL;
  if (TEACH_MESSAGE.test(text.trim())) return "Teach me";
  return QUICK_ASKS.find((ask) => ask.message === text.trim())?.label ?? text;
}

/** Hosts that give a local server a public https address for a while: cloudflared, Tailscale, ngrok and the like. */
const TUNNEL_LINK =
  /https:\/\/(?:[a-z0-9-]+\.)+(?:trycloudflare\.com|ts\.net|ngrok-free\.app|ngrok\.app|ngrok\.io|loca\.lt|lhr\.life|serveo\.net)(?::\d+)?(?:\/[^\s<>()\[\]"'`]*)?/gi;

/** The last tunnel link in a reply, without trailing punctuation; null when there is none. */
export function tunnelLinkOf(text: string): string | null {
  const found = text.match(TUNNEL_LINK);
  return found === null ? null : found[found.length - 1].replace(/[.,;:!?*_]+$/, "");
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
