// Mirrors one crew member's library page to their read-only page under
// "Crew Training" in the owner's personal Notion. The Mac library is the real
// copy; Notion is rewritten whole each time and never read back. Page ids live
// in data/crew-notion.json (gitignored), so nothing about the owner's Notion
// lands in the public repo.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { libraryOf } from "../../lib/crew/library";

const NOTION_UPDATE_TOOL = "mcp__claude_ai_Notion__notion-update-page";
const ENTRIES_SHOWN_AT_MOST = 15;
const MIRROR_TIMEOUT_MS = 3 * 60 * 1000;
const MIRROR_BUDGET_USD = "0.30";
// A plain copy job: the small model keeps each mirror to cents.
const MIRROR_MODEL = "haiku";

export function mirrorPageOf(hubDataFolder: string, member: string): string | null {
  const file = join(hubDataFolder, "crew-notion.json");
  if (!existsSync(file)) return null;
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as { pages?: Record<string, string> }).pages?.[member] ?? null;
  } catch {
    return null;
  }
}

/** The page as the owner reads it: newest entries first, then everything they made. Empty says so. */
export function mirrorMarkdownOf(schoolFolder: string, member: string): string {
  const shelf = libraryOf(schoolFolder).find((each) => each.agent === member);
  const entries = [...(shelf?.entries ?? [])].reverse().slice(0, ENTRIES_SHOWN_AT_MOST);
  const made = (shelf?.files ?? []).filter((file) => file.kind === "creation").sort((a, b) => b.changedMs - a.changedMs);
  if (entries.length === 0 && made.length === 0) return "Nothing learned yet.";
  return [
    "_Mirror of the Mac library (agent-hub, data/crew-school). Rewritten after each study session; edits here are lost._",
    ...entries.map((entry) => `## ${entry.date}\n\n${entry.text.trim()}`),
    made.length === 0 ? "## Made\n\nNothing made yet." : `## Made\n\n${made.map((file) => `- \`${file.path}\``).join("\n")}`,
  ].join("\n\n");
}

export function mirrorArgsOf(pageId: string, markdown: string): string[] {
  const prompt = [
    `Replace the entire content of the Notion page ${pageId} with exactly the Markdown between the lines below, using ${NOTION_UPDATE_TOOL} (replace_content). Keep the title. Do nothing else, then reply DONE.`,
    "-----",
    markdown,
    "-----",
  ].join("\n");
  return ["-p", prompt, "--model", MIRROR_MODEL, "--allowedTools", NOTION_UPDATE_TOOL, "--max-turns", "4", "--max-budget-usd", MIRROR_BUDGET_USD, "--output-format", "json"];
}

/** Best effort: a failed mirror never fails the school run; the Mac copy is already saved. */
export function mirrorToNotion(hubDataFolder: string, schoolFolder: string, member: string, cwd: string): string {
  const pageId = mirrorPageOf(hubDataFolder, member);
  if (pageId === null) return "no Notion page set";
  const ran = spawnSync("claude", mirrorArgsOf(pageId, mirrorMarkdownOf(schoolFolder, member)), { cwd, encoding: "utf8", timeout: MIRROR_TIMEOUT_MS });
  return ran.status === 0 && /DONE/.test(ran.stdout ?? "") ? "Notion updated" : `Notion not updated (${ran.error?.message ?? `exit ${ran.status}`})`;
}
