// The phone's whiteboard (step 117): each crew member's own goals, newest
// lesson and how often their learning got used on real work this week.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { libraryOf } from "../../lib/crew/library";

const GOAL_KINDS = ["learning", "money", "for Keani", "my own growth"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
export type Goal = { goal: string; kind: GoalKind; steps: number; done: number; updated: string };
export type WhiteboardMember = { agent: string; goals: Goal[]; newestLesson: string | null; usedThisWeek: number };

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function goalOf(item: unknown): Goal | null {
  if (typeof item !== "object" || item === null) return null;
  const { goal, kind, steps, done, updated } = item as Record<string, unknown>;
  if (typeof goal !== "string" || goal.trim() === "") return null;
  if (!GOAL_KINDS.includes(kind as GoalKind)) return null;
  if (typeof steps !== "number" || typeof done !== "number" || !Number.isFinite(steps) || !Number.isFinite(done)) return null;
  if (typeof updated !== "string") return null;
  return { goal, kind: kind as GoalKind, steps, done, updated };
}

function goalsIn(file: string): Goal[] {
  if (!existsSync(file)) return [];
  try {
    const list: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(list)) return [];
    return list.map(goalOf).filter((goal): goal is Goal => goal !== null);
  } catch {
    return [];
  }
}

function usedSince(file: string, sinceMs: number, nowMs: number): number {
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8").split("\n").filter((line) => {
    try {
      const at = Date.parse((JSON.parse(line) as { at?: unknown }).at as string);
      return at >= sinceMs && at <= nowMs;
    } catch {
      return false;
    }
  }).length;
}

function topicOf(text: string): string | null {
  const line = text.split("\n").map((piece) => piece.replace(/^#+/, "").trim()).find((piece) => piece !== "");
  return line ?? null;
}

export function whiteboardOf(schoolFolder: string, nowMs: number = Date.now()): { crew: WhiteboardMember[] } {
  return {
    crew: libraryOf(schoolFolder).map(({ agent, entries }) => {
      const folder = join(schoolFolder, agent);
      // learned-older.md is read first, so on a date tie the later entry is the newer one.
      const newest = entries.reduce<(typeof entries)[number] | null>((best, entry) => (best === null || entry.date >= best.date ? entry : best), null);
      return {
        agent,
        goals: goalsIn(join(folder, "goals.json")),
        newestLesson: newest === null ? null : topicOf(newest.text),
        usedThisWeek: usedSince(join(folder, "used.jsonl"), nowMs - WEEK_MS, nowMs),
      };
    }),
  };
}
