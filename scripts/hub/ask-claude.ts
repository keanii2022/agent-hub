import { spawnSync } from "node:child_process";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { noteLoginOf } from "./claude-login";
import { rememberWindowUse } from "./window-budget";

const TIMEOUT_MS = 3 * 60 * 1000;

/** The line of a stream-json run that holds its answer: the same `{ is_error, result }` a `--output-format json` run prints. */
export function resultLineOf(stream: string): string | null {
  const lines = stream.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!lines[index].includes('"result"')) continue;
    try {
      if ((JSON.parse(lines[index]) as { type?: unknown }).type === "result") return lines[index];
    } catch {
      // A line cut off mid-write; an earlier one may still hold the answer.
    }
  }
  return null;
}

/** What Claude said, or null when the run failed or its answer can't be read. */
export function answerOf(resultLine: string | null): string | null {
  if (resultLine === null) return null;
  try {
    const envelope = JSON.parse(resultLine) as { is_error?: unknown; result?: unknown };
    return envelope.is_error === true || typeof envelope.result !== "string" ? null : envelope.result;
  } catch {
    return null;
  }
}

/** Without `--strict-mcp-config` every connected app's tools ride along, about 390,000 tokens a run; `--tools ""` only drops the built-in ones. */
export function askArgsOf(model: string): string[] {
  return ["-p", "--model", model, "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config", "--no-session-persistence"];
}

/**
 * One small Claude run on Keani's plan: no tools and no saved session, it only reads the words it's given.
 * Streamed because only a stream reports how much of the usage window is gone, which is kept for the crew clock.
 */
export function askClaude(prompt: string, model: string, chatsFolder: string): string | null {
  const run = spawnSync("claude", askArgsOf(model), { input: prompt, encoding: "utf8", timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  if (typeof run.stdout === "string") rememberWindowUse(chatsFolder, run.stdout);
  const resultLine = resultLineOf(run.stdout ?? "");
  noteLoginOf(hubDataFolderOf(chatsFolder), resultLine);
  return run.status === 0 ? resultLine : null;
}
