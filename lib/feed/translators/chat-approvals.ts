import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { APPROVAL_TIMEOUT_MS } from "../../../scripts/hub/chat-approvals";
import { houseNoteName } from "../../../scripts/hub/house-notes";

// Which houses' chats have an approval waiting for the owner, read from the
// hub's chat notes ("<house>.approvals/<id>.json", scripts/hub/chat-approvals.ts)
// and never written here (H3). The village puts its loud "!" on those houses.
// houseNotePath would move an old-named note, so the name is worked out
// without it: reading must not change the folder.

type WaitingRequest = { answer?: unknown; askedAt?: unknown };

function isWaiting(path: string, now: Date): boolean {
  try {
    const request = JSON.parse(readFileSync(path, "utf8")) as WaitingRequest;
    if (request.answer !== undefined || typeof request.askedAt !== "string") return false;
    const askedAt = Date.parse(request.askedAt);
    // Past the timeout the permission tool has denied it, whatever the file still says.
    return Number.isFinite(askedAt) && now.getTime() - askedAt < APPROVAL_TIMEOUT_MS;
  } catch {
    return false;
  }
}

function hasApprovalWaiting(chatsFolder: string, project: string, now: Date): boolean {
  const folder = join(chatsFolder, `${houseNoteName(project)}.approvals`);
  let files: string[];
  try {
    files = readdirSync(folder).filter((file) => file.endsWith(".json"));
  } catch {
    return false;
  }
  return files.some((file) => isWaiting(join(folder, file), now));
}

/** The projects, of those given and in their order, with an unanswered approval asked less than the timeout ago. */
export function projectsWithApprovalWaiting(chatsFolder: string, projects: readonly string[], now: Date): string[] {
  return projects.filter((project) => hasApprovalWaiting(chatsFolder, project, now));
}
