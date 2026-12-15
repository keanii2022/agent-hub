import { randomUUID } from "node:crypto";
import { APPROVAL_CHECK_EVERY_MS, APPROVAL_TIMEOUT_MS, askOwner, askWordsOf, type AskingClock, type ChatApprovalsPlace } from "../scripts/hub/chat-approvals";
import { isInsideFolders, realOf } from "../scripts/hub/folder-gate.mjs";
import { logHubEvent } from "../scripts/hub/hub-events";
import { isSafeCommand } from "./safe-commands";
import type { ToolAnswer, WaitingTool } from "./tools";

// The permission prompt tool a house chat's claude runs with (step 55):
// `--permission-prompt-tool mcp__agent-hub-chat__permission_prompt`. Claude Code
// calls it, not the agent, whenever something would need a yes. It never says
// yes on its own judgment: it puts the request in front of the owner and passes
// on their click, or a no when they don't answer in time. The one exception is a
// file tool inside the session's own folders, which the folder gate already
// allows: Claude Code still asks for any write under a folder whose name ends in
// a dot (this Mac's home folder does), overriding the gate's hook answer. The
// other is a plainly safe shell command inside those folders (safe-commands.ts).
//
// The contract (Claude Code checks it): the input is { tool_name, input,
// tool_use_id }, and the answer is one text block holding JSON, either
// { behavior: "allow", updatedInput } or { behavior: "deny", message }.

export const PERMISSION_TOOL_NAME = "permission_prompt";

export const OWNER_SAID_NO_WORDS = "The owner said no to this from the chat panel.";
export const NO_ANSWER_WORDS = "The owner didn't answer in time, so this wasn't allowed.";
export const UNATTENDED_WORDS =
  "Nobody is watching this run, so asks aren't waited on. Skip this, note in one line what you needed and why, and move on to the next thing you can do without it.";
export const NOT_UNDERSTOOD_WORDS = "The hub couldn't read this request, so it wasn't allowed.";

export type PermissionToolHub = { chatApprovals?: () => (AskingClock & { place: ChatApprovalsPlace }) | null };

/** The real clock: an hour for the owner (often on the phone), checked four times a second. */
export function realAskingClock(): AskingClock {
  return { timeoutMs: APPROVAL_TIMEOUT_MS, checkEveryMs: APPROVAL_CHECK_EVERY_MS, makeId: randomUUID, now: () => new Date() };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decision(body: { behavior: "allow"; updatedInput: Record<string, unknown> } | { behavior: "deny"; message: string }): ToolAnswer {
  return { text: JSON.stringify(body), refused: false };
}

/** The folder gate's own check (folder-gate.mjs), run here too. The MCP server starts in the house's folder, so relative paths land there. */
export function isInsideOwnFolders(place: ChatApprovalsPlace, tool: string, toolInput: Record<string, unknown>): boolean {
  if (place.folders === undefined) return false;
  const folders = { write: place.folders.write.map(realOf), read: place.folders.read.map(realOf) };
  return isInsideFolders({ tool_name: tool, tool_input: toolInput, cwd: process.cwd() }, folders);
}

export const permissionTool: WaitingTool = {
  name: PERMISSION_TOOL_NAME,
  description: "Asks the owner, in the hub's chat panel, whether a house chat may use a tool. Only the owner's own click allows anything.",
  inputSchema: {
    type: "object",
    properties: {
      tool_name: { type: "string" },
      input: { type: "object" },
      tool_use_id: { type: "string" },
    },
    required: ["tool_name", "input"],
  },
  async call(hub, input) {
    const desk = hub.chatApprovals?.() ?? null;
    if (desk === null) return { text: "This tool only works for a house chat the hub started.", refused: true };
    const tool = input.tool_name;
    const toolInput = input.input;
    if (typeof tool !== "string" || tool === "" || !isRecord(toolInput)) return decision({ behavior: "deny", message: NOT_UNDERSTOOD_WORDS });
    if (isInsideOwnFolders(desk.place, tool, toolInput)) return decision({ behavior: "allow", updatedInput: toolInput });
    if (tool === "Bash" && desk.place.folders !== undefined && typeof toolInput.command === "string" && isSafeCommand(toolInput.command, desk.place.folders)) {
      return decision({ behavior: "allow", updatedInput: toolInput });
    }
    if (desk.place.unattended === true) {
      logHubEvent(desk.place.chatsFolder, { kind: "skipped", project: desk.place.project, words: `Skipped while you were away: ${askWordsOf(tool, toolInput)}` });
      return decision({ behavior: "deny", message: UNATTENDED_WORDS });
    }
    const answer = await askOwner(desk.place, tool, toolInput, desk);
    if (answer === "allow") return decision({ behavior: "allow", updatedInput: toolInput });
    return decision({ behavior: "deny", message: answer === "deny" ? OWNER_SAID_NO_WORDS : NO_ANSWER_WORDS });
  },
};
