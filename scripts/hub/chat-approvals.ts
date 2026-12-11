import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { postNotice, remindersDueAt } from "./notices";
import { houseNotePath } from "./house-notes";

// Approvals in the chat panel (step 55). When a reply needs something its
// house's rule doesn't already allow, or one of Claude Code's own safety checks
// asks, claude calls the hub's permission tool (mcp/permission-tool.ts). The
// tool writes the request here, in the hub's chat notes, and waits; the owner
// answers it by hand in the panel (`hub:chat answer`), or nobody does and it is
// denied after a while. Nothing here ever answers by itself.

/** How long a request waits for the owner before it is denied. */
export const APPROVAL_TIMEOUT_MS = 15 * 60 * 1000;
export const APPROVAL_CHECK_EVERY_MS = 250;

/** The setting the chat hands its MCP server: which house, reply and agent a request belongs to, and where the notes are. */
export const CHAT_APPROVALS_VARIABLE = "HUB_CHAT_APPROVALS";

export type ApprovalChoice = "allow" | "deny";

/** Where one reply's requests go, and the notice posted when one starts waiting (step 60), if any. */
export type ChatApprovalsPlace = { chatsFolder: string; project: string; runId: string; agent: string; notice?: string[] };

/** One request as the hub keeps it. `answer` is the owner's click, and only that. */
export type ApprovalRequest = {
  id: string;
  runId: string;
  agent: string;
  tool: string;
  input: Record<string, unknown>;
  askedAt: string;
  answer?: ApprovalChoice;
};

export type AnswerOutcome = { answered: true } | { answered: false; reason: string };

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function approvalsFolderOf(chatsFolder: string, project: string): string {
  return houseNotePath(chatsFolder, project, ".approvals");
}

function requestFileOf(chatsFolder: string, project: string, id: string): string {
  return join(approvalsFolderOf(chatsFolder, project), `${id}.json`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The place in the setting, or null when it isn't a whole, plain one. */
export function chatApprovalsPlaceFrom(setting: string | undefined): ChatApprovalsPlace | null {
  if (setting === undefined || setting.trim() === "") return null;
  try {
    const place: unknown = JSON.parse(setting);
    if (!isRecord(place)) return null;
    const { chatsFolder, project, runId, agent, notice } = place;
    if (typeof chatsFolder !== "string" || typeof project !== "string" || typeof runId !== "string" || typeof agent !== "string") return null;
    const isCommand = Array.isArray(notice) && notice.length > 0 && notice.every((word) => typeof word === "string");
    return { chatsFolder, project, runId, agent, ...(isCommand && { notice: notice as string[] }) };
  } catch {
    return null;
  }
}

function writeWhole(path: string, body: unknown): void {
  const draft = `${path}.${process.pid}.draft`;
  writeFileSync(draft, JSON.stringify(body));
  renameSync(draft, path);
}

function readRequest(path: string): ApprovalRequest | null {
  try {
    const request: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(request) || typeof request.id !== "string" || typeof request.runId !== "string" || typeof request.tool !== "string") return null;
    if (typeof request.askedAt !== "string" || !isRecord(request.input)) return null;
    return request as ApprovalRequest;
  } catch {
    return null;
  }
}

/** Every request the house has, oldest first. */
export function approvalsOf(chatsFolder: string, project: string): ApprovalRequest[] {
  let files: string[];
  try {
    files = readdirSync(approvalsFolderOf(chatsFolder, project)).filter((file) => file.endsWith(".json"));
  } catch {
    return [];
  }
  return files
    .map((file) => readRequest(join(approvalsFolderOf(chatsFolder, project), file)))
    .filter((request): request is ApprovalRequest => request !== null)
    .sort((a, b) => a.askedAt.localeCompare(b.askedAt));
}

/** Requests left by replies that have ended (stopped, say) are dropped when a new one starts. */
export function clearApprovals(chatsFolder: string, project: string): void {
  rmSync(approvalsFolderOf(chatsFolder, project), { recursive: true, force: true });
}

/** Records the owner's click on a request still waiting in the reply that is running now. */
export function answerApproval(chatsFolder: string, project: string, id: string, choice: string, runningRunId: string | null): AnswerOutcome {
  if (!ID.test(id)) return { answered: false, reason: "That isn't a request the hub knows." };
  if (choice !== "allow" && choice !== "deny") return { answered: false, reason: "A request is answered allow or deny." };
  const file = requestFileOf(chatsFolder, project, id);
  const request = readRequest(file);
  if (request === null || request.runId !== runningRunId) return { answered: false, reason: "That request isn't waiting any more." };
  if (request.answer !== undefined) return { answered: false, reason: "That request has its answer already." };
  writeWhole(file, { ...request, answer: choice } satisfies ApprovalRequest);
  return { answered: true };
}

/** `remindAfterMs` overrides when an unanswered request knocks again (the tests use milliseconds). */
export type AskingClock = { timeoutMs: number; checkEveryMs: number; makeId: () => string; now: () => Date; remindAfterMs?: readonly number[] };

/**
 * Writes one request and waits for the owner's click; "timeout" when none came
 * in time. The request is removed either way, so it never shows twice.
 */
export async function askOwner(place: ChatApprovalsPlace, tool: string, input: Record<string, unknown>, clock: AskingClock): Promise<ApprovalChoice | "timeout"> {
  const id = clock.makeId();
  const file = requestFileOf(place.chatsFolder, place.project, id);
  mkdirSync(approvalsFolderOf(place.chatsFolder, place.project), { recursive: true });
  writeWhole(file, { id, runId: place.runId, agent: place.agent, tool, input, askedAt: clock.now().toISOString() } satisfies ApprovalRequest);
  if (place.notice) postNotice(place.notice);
  const askedAt = Date.now();
  const giveUpAt = askedAt + clock.timeoutMs;
  let reminded = 0;
  try {
    while (Date.now() < giveUpAt) {
      const answer = readRequest(file)?.answer;
      if (answer === "allow" || answer === "deny") return answer;
      // One knock per check at most, so a laptop waking late doesn't post a pile of them.
      const due = remindersDueAt(Date.now() - askedAt, clock.remindAfterMs);
      if (due > reminded) {
        reminded = due;
        if (place.notice) postNotice(place.notice);
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(clock.checkEveryMs, Math.max(0, giveUpAt - Date.now()))));
    }
    return readRequest(file)?.answer ?? "timeout";
  } finally {
    rmSync(file, { force: true });
  }
}
