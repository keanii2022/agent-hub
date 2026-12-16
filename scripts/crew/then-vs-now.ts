// Then vs now: is what a member makes getting better? Their newest creation
// goes up against one at least a week older (or the oldest, flagged too soon),
// with names and dates stripped and the two shuffled as A and B, so the judge
// can't tell which is newer. It judges twice with the slots swapped and the
// pick only counts when both reads agree, else it is "unsure". The judge is
// Mello's persona on the role-check model; Mello's own pieces go to Jig, so
// nobody judges themself. Each judging
// appends one line to data/crew-school/<member>/then-vs-now.jsonl. Until the
// judge passes its known-answer check (npm run crew:judge-check, in office.ts)
// each line carries "judge not trusted yet".
//   npm run crew:compare -- <member> [--school <crew-school folder>]

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hallNameOf } from "../hub/hall";
import { SCHOOL_FOLDER, crewMembersIn } from "./school";
import { THEN_VS_NOW_FILE, type ThenVsNow } from "./goals";
import { CHECK_MODEL, agentPromptOf, askClaude, checkArgsOf, type ClaudeAnswer } from "./role-check";
import { updateFileLocked } from "./safe-write.mjs";
import { logShelfRead } from "./access-log";

const AGENTS_FOLDER = join(homedir(), ".claude", "agents");
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const PIECE_LETTERS_AT_MOST = 8000;
const TEXT_KINDS: readonly string[] = [".md", ".txt", ".svg", ".html", ".css", ".js", ".ts", ".py", ".json", ".csv", ".yaml", ".yml"];
const MEMBER_NAME = /^[a-z][a-z0-9-]*$/;
/** Shorter names (Carmina shows as "C") would wipe ordinary letters out of the pieces. */
const NAME_LETTERS_AT_LEAST = 3;
export const JUDGE = "mello";
/** Judges Mello's own pieces, so Mello never grades itself. */
export const BACKUP_JUDGE = "jig";

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE_PATTERNS: readonly RegExp[] = [
  /\b\d{4}-\d{1,2}-\d{1,2}(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?\b/g,
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g,
  new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, "gi"),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}(?:,?\\s+\\d{4})?\\b`, "gi"),
];

/** A creations/<slug> folder: when its files last changed, and its text as the judge will read it. */
export type Creation = { ref: string; madeMs: number; text: string };
export type Pair = { newer: Creation; older: Creation; tooSoon: boolean };
export type Pick = { winner: "A" | "B" | "tie"; why: string };
export type CompareWorld = {
  schoolFolder: string;
  now: Date;
  agentFileOf: (member: string) => string | null;
  roleOf: (member: string) => string;
  ask: (args: string[]) => ClaudeAnswer;
  /** true puts the newer piece in slot A on the first read; the second read swaps them. */
  coin: () => boolean;
  /** The check window a report day compares for, stamped on the row. */
  window?: string;
};
/** `judgeNote` is set while the judge hasn't passed its known-answer check. */
export type CompareResult = { record: ThenVsNow & { judgeNote?: string } } | { skipped: string };

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .sort((one, other) => one.name.localeCompare(other.name))
    .flatMap((entry) => {
      if (entry.name.startsWith(".")) return [];
      const path = join(folder, entry.name);
      return entry.isDirectory() ? filesUnder(path) : entry.isFile() ? [path] : [];
    });
}

/** File names are left out on purpose: they often carry the slug or a date. */
export function creationsIn(memberFolder: string): Creation[] {
  const folder = join(memberFolder, "creations");
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory() || entry.name.startsWith(".")) return [];
    const files = filesUnder(join(folder, entry.name));
    if (files.length === 0) return [];
    const madeMs = Math.max(...files.map((file) => statSync(file).mtimeMs));
    const text = files
      .map((file, index) => {
        const kind = extname(file).toLowerCase();
        const body = TEXT_KINDS.includes(kind) ? readFileSync(file, "utf8") : `[a ${kind.slice(1) || "binary"} file the judge can't open]`;
        return `--- file ${index + 1} (${kind.slice(1) || "no kind"}) ---\n${body}`;
      })
      .join("\n\n");
    return [{ ref: `creations/${entry.name}`, madeMs, text }];
  });
}

/** The newest creation against the newest one at least a week older; without one, the oldest, flagged too soon. */
export function pairOf(creations: readonly Creation[]): Pair | null {
  if (creations.length < 2) return null;
  const byAge = [...creations].sort((one, other) => other.madeMs - one.madeMs);
  const [newer, ...rest] = byAge;
  const weekOlder = rest.find((each) => newer.madeMs - each.madeMs >= WEEK_MS);
  return weekOlder === undefined ? { newer, older: rest.at(-1) as Creation, tooSoon: true } : { newer, older: weekOlder, tooSoon: false };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The text with every crew name and every date taken out, so neither can hint at who made it or when. */
export function blindTextOf(text: string, names: readonly string[]): string {
  let blind = text;
  for (const pattern of DATE_PATTERNS) blind = blind.replace(pattern, "[date]");
  const words = names.filter((name) => name.length >= NAME_LETTERS_AT_LEAST).map(escaped);
  if (words.length > 0) blind = blind.replace(new RegExp(`\\b(?:${words.join("|")})\\b`, "gi"), "[name]");
  return blind.slice(0, PIECE_LETTERS_AT_MOST);
}

export function judgeOf(member: string): string {
  return member === JUDGE ? BACKUP_JUDGE : JUDGE;
}

export function judgePromptOf(role: string, pieceA: string, pieceB: string): string {
  return [
    `Blind judging. Below are two pieces made by the same crew member, whose job is: ${role}`,
    "You aren't told who made them or in what order. Judge which piece would help more on that job's real work: correct, specific, usable, plain.",
    "",
    "## Piece A",
    pieceA,
    "",
    "## Piece B",
    pieceB,
    "",
    "Reply with exactly two lines and nothing else:",
    "Winner: A, B or tie",
    "Why: one plain sentence, calling them Piece A and Piece B.",
  ].join("\n");
}

/** The judge's pick, or null when the reply has no readable Winner line. */
export function pickOf(said: string): Pick | null {
  const winner = /^\W*winner\W*:\W*(?:piece\s+)?(a|b|tie)\b/im.exec(said)?.[1]?.toLowerCase();
  if (winner === undefined) return null;
  const why = /^\W*why\W*:\s*(.+)$/im.exec(said)?.[1]?.replace(/\*+/g, "").trim() ?? "";
  return { winner: winner === "tie" ? "tie" : winner === "a" ? "A" : "B", why };
}

type Read = { winner: "newer" | "older" | "tie"; why: string };

/** A pick in newer/older terms, its why naming the pieces the same way. */
function readOf(pick: Pick, newerInA: boolean): Read {
  const pieceOf = (slot: string) => ((slot.toUpperCase() === "A") === newerInA ? "newer" : "older");
  return {
    winner: pick.winner === "tie" ? "tie" : pieceOf(pick.winner),
    why: pick.why.replace(/\bpiece ([AB])\b/gi, (_, slot: string) => `the ${pieceOf(slot)} piece`),
  };
}

/** Every crew name the judge must not see: the member, the judge, and everyone with a shelf, short and display forms. */
export function blindNamesOf(schoolFolder: string, ...also: string[]): string[] {
  const members = [...also, ...readdirSync(schoolFolder)].filter((name) => MEMBER_NAME.test(name));
  return [...new Set(members.flatMap((name) => [name, hallNameOf(name)]))];
}

/**
 * One blind judging of two pieces: twice with the slots swapped, so a pick
 * that follows the slot, not the piece, shows up as a disagreement. Texts must
 * already be blind. "newer" means the first piece passed in.
 */
export function blindVerdictOf(judgeFile: string, role: string, newerText: string, olderText: string, firstNewerInA: boolean, ask: CompareWorld["ask"]): { winner: ThenVsNow["winner"]; why: string } | { skipped: string } {
  const reads: Read[] = [];
  for (const newerInA of [firstNewerInA, !firstNewerInA]) {
    const answer = ask(checkArgsOf(agentPromptOf(judgeFile), newerInA ? judgePromptOf(role, newerText, olderText) : judgePromptOf(role, olderText, newerText)));
    if (answer.failure !== null) return { skipped: `the judge's run failed (${answer.failure})` };
    const pick = pickOf(answer.said);
    if (pick === null) return { skipped: "the judge gave no Winner line" };
    reads.push(readOf(pick, newerInA));
  }
  const [first, second] = reads;
  const winner = first.winner === second.winner ? first.winner : "unsure";
  const why = winner === "unsure" ? `First read picked ${first.winner}: ${first.why} Second read picked ${second.winner}: ${second.why}` : first.why;
  return { winner, why };
}

export const JUDGE_CHECK_FILE = "judge-check.jsonl";
/** Below this share of known-answer pairs judged right, then-vs-now picks aren't trusted. */
export const JUDGE_TRUSTED_AT_LEAST = 0.8;
export const JUDGE_NOT_TRUSTED = "judge not trusted yet";
export type JudgeCheckPair = { member: string; ref: string; judge: string; result: "right" | "wrong" | "unsure" | "skipped"; why: string };
export type JudgeCheck = { at: string; model: string; correct: number; total: number; accuracy: number; trusted: boolean; pairs: JudgeCheckPair[] };

/** The newest judge check, or null when the judge was never checked. */
export function latestJudgeCheckIn(schoolFolder: string): JudgeCheck | null {
  const path = join(schoolFolder, JUDGE_CHECK_FILE);
  if (!existsSync(path)) return null;
  const checks = readFileSync(path, "utf8").split("\n").flatMap((line) => {
    try {
      const item = JSON.parse(line) as JudgeCheck;
      return typeof item?.at === "string" && typeof item.accuracy === "number" ? [item] : [];
    } catch {
      return [];
    }
  });
  return checks.at(-1) ?? null;
}

/** A judge never checked isn't trusted yet either. */
export function judgeTrustedIn(schoolFolder: string): boolean {
  return latestJudgeCheckIn(schoolFolder)?.trusted === true;
}

/** Judges one member's newer and older creation blind, twice with A/B swapped; saves and returns the record, or says why it skipped. */
export function compareThenVsNow(member: string, world: CompareWorld): CompareResult {
  if (!MEMBER_NAME.test(member)) return { skipped: "not a crew member's name" };
  const folder = join(world.schoolFolder, member);
  const pair = pairOf(creationsIn(folder));
  if (pair === null) return { skipped: "fewer than 2 creations" };
  const judge = judgeOf(member);
  const judgeFile = world.agentFileOf(judge);
  if (judgeFile === null) return { skipped: `no agent file for the judge (${judge})` };
  const names = blindNamesOf(world.schoolFolder, member, judge);
  const role = blindTextOf(world.roleOf(member), names);
  const [newerText, olderText] = [pair.newer, pair.older].map((piece) => blindTextOf(piece.text, names));
  logShelfRead(world.schoolFolder, { member, reader: judge, what: [pair.newer.ref, pair.older.ref], via: "then-vs-now judge", at: world.now });
  const verdict = blindVerdictOf(judgeFile, role, newerText, olderText, world.coin(), world.ask);
  if ("skipped" in verdict) return verdict;
  const record: ThenVsNow & { judgeNote?: string } = {
    at: world.now.toISOString(),
    newer: pair.newer.ref,
    older: pair.older.ref,
    ...verdict,
    model: CHECK_MODEL,
    judge,
    tooSoon: pair.tooSoon,
    ...(world.window !== undefined && { window: world.window }),
    ...(judgeTrustedIn(world.schoolFolder) ? {} : { judgeNote: JUDGE_NOT_TRUSTED }),
  };
  updateFileLocked(join(folder, THEN_VS_NOW_FILE), (current: string | null) => `${current ?? ""}${JSON.stringify(record)}\n`);
  return { record };
}

function main(): void {
  const args = process.argv.slice(2);
  const at = args.indexOf("--school");
  const schoolFolder = at === -1 ? SCHOOL_FOLDER : resolve(args[at + 1]);
  const member = args.filter((arg, index) => !arg.startsWith("--") && (at === -1 || index !== at + 1))[0];
  if (member === undefined) {
    console.error("Usage: npm run crew:compare -- <member> [--school <crew-school folder>]");
    process.exitCode = 1;
    return;
  }
  const crew = crewMembersIn(AGENTS_FOLDER);
  const result = compareThenVsNow(member, {
    schoolFolder,
    now: new Date(),
    agentFileOf: (name) => {
      const file = join(AGENTS_FOLDER, `${name}.md`);
      return existsSync(file) ? readFileSync(file, "utf8") : null;
    },
    roleOf: (name) => {
      const found = crew.find((each) => each.name === name);
      return found === undefined ? "crew member" : `${found.role}. ${found.job}`;
    },
    ask: askClaude,
    coin: () => Math.random() < 0.5,
  });
  if ("skipped" in result) {
    console.log(`${member}: skipped, ${result.skipped}.`);
    return;
  }
  const { record } = result;
  const outcome = record.winner === "unsure" ? "unsure, the swapped reads disagreed" : record.winner === "tie" ? "tie" : `${record.winner} won`;
  const note = "judgeNote" in record ? ` (${JUDGE_NOT_TRUSTED})` : "";
  console.log(`${member}: ${outcome}${note} (${record.newer} vs ${record.older}${record.tooSoon ? ", too soon: under a week apart" : ""}). ${record.why}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
