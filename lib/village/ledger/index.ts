import { drawSmallText, smallTextWidth } from "../crew/cottage";
import { createSurface, drawText, fillRect, measureText, SCREEN_WIDTH, type ColourName, type Surface } from "../engine";

// The ledger docked under the village: one row per project with its step bar
// and today's commits, in the village's own font and colours. The hub reads
// the rows (app/api/clipboard/ledger-on-disk.ts); this only draws them.

export type LedgerRow = {
  project: string;
  /** Null when the project has no plan with steps the hub can read. */
  steps: { done: number; total: number } | null;
  /** Null when the folder isn't a repo or git couldn't say: the row then shows no count. */
  commitsToday: number | null;
  /** A question or a chat approval in this project waits on the owner. Left out when nothing does. */
  waitsOnYou?: boolean;
};

/** The crew's use of the 5-hour window against its share (step 68), both 0 to 1. */
export type CrewWindowRow = { used: number; share: number; paused: boolean };

export const LEDGER_WIDTH = SCREEN_WIDTH;

const ROW_STEP = 11;
const TOP = 5;
const HEADER_GAP = 3;
const BOTTOM = 3;
const NAME_X = 8;
const NAME_LETTERS = 15;
const BAR_X = 104;
const BAR_WIDTH = 136;
const BAR_HEIGHT = 5;
const COUNT_X = 246;
/** Counts line up on their last dot or digit, under the end of their heading. */
const RIGHT_EDGE = LEDGER_WIDTH - NAME_X;
/** Past this many commits the row shows this many dots and the rest as "+N". */
export const COMMIT_DOTS_AT_MOST = 10;
const DOT_SIZE = 2;
const DOT_PITCH = 3;
const MARK_X = 3;

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function rowFrom(value: unknown, waiting: ReadonlySet<string>): LedgerRow | null {
  if (typeof value !== "object" || value === null) return null;
  const { project, steps, commitsToday } = value as Record<string, unknown>;
  if (typeof project !== "string" || project.trim() === "") return null;
  const { done, total } = (steps ?? {}) as Record<string, unknown>;
  const readSteps = isCount(done) && isCount(total) && total > 0 && done <= total ? { done, total } : null;
  return {
    project,
    steps: readSteps,
    commitsToday: isCount(commitsToday) ? commitsToday : null,
    ...(waiting.has(project) && { waitsOnYou: true }),
  };
}

/** The projects the answer says wait on the owner: a question in their house, or an approval in their chat. */
function waitingProjectsIn(news: object): Set<string> {
  const { projects, approvalsWaiting } = news as { projects?: unknown; approvalsWaiting?: unknown };
  const waiting = new Set<string>();
  if (Array.isArray(projects)) {
    for (const state of projects as { project?: unknown; waiting?: unknown }[]) {
      if (typeof state?.project === "string" && Array.isArray(state.waiting) && state.waiting.length > 0) waiting.add(state.project);
    }
  }
  if (Array.isArray(approvalsWaiting)) {
    for (const project of approvalsWaiting) if (typeof project === "string") waiting.add(project);
  }
  return waiting;
}

/** The ledger rows in a refresh's answer; none when it carries no ledger or isn't the village's answer. */
export function ledgerRowsFrom(news: unknown): LedgerRow[] {
  if (typeof news !== "object" || news === null) return [];
  const { ledger } = news as { ledger?: unknown };
  if (!Array.isArray(ledger)) return [];
  const waiting = waitingProjectsIn(news);
  return ledger.flatMap((value) => rowFrom(value, waiting) ?? []);
}

/** What a commit count shows: one dot per commit up to the cap, and how many more there are. */
export function commitDotsOf(commitsToday: number): { dots: number; more: number } {
  const dots = Math.min(commitsToday, COMMIT_DOTS_AT_MOST);
  return { dots, more: commitsToday - dots };
}

/** The crew's window row in a refresh's answer; null when it carries none. */
export function crewWindowFrom(news: unknown): CrewWindowRow | null {
  if (typeof news !== "object" || news === null) return null;
  const { crewWindow } = news as { crewWindow?: Record<string, unknown> };
  if (typeof crewWindow !== "object" || crewWindow === null) return null;
  const { used, share, paused } = crewWindow;
  const isShare = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;
  return isShare(used) && isShare(share) ? { used, share, paused: paused === true } : null;
}

export function ledgerHeight(rows: readonly LedgerRow[], crewWindow: CrewWindowRow | null = null): number {
  return TOP + ROW_STEP + HEADER_GAP + rows.length * ROW_STEP + (crewWindow === null ? 0 : ROW_STEP + HEADER_GAP) + BOTTOM;
}

function shortName(project: string): string {
  return project.length > NAME_LETTERS ? `${project.slice(0, NAME_LETTERS - 1)}.` : project;
}

function drawRightAligned(surface: Surface, text: string, top: number, colour: ColourName): void {
  drawText(surface, text, RIGHT_EDGE - measureText(text).width, top, colour);
}

function drawBar(surface: Surface, done: number, total: number, top: number): void {
  const isDone = done === total;
  const filled = Math.round((done / total) * BAR_WIDTH);
  fillRect(surface, BAR_X, top, BAR_WIDTH, BAR_HEIGHT, "slate");
  fillRect(surface, BAR_X, top + BAR_HEIGHT - 1, BAR_WIDTH, 1, "dusk");
  fillRect(surface, BAR_X, top, filled, BAR_HEIGHT, isDone ? "lamp" : "grass");
  // A lighter top edge makes the bar read as a filled tube rather than a flat stripe.
  fillRect(surface, BAR_X, top, filled, 1, isDone ? "cream" : "lime");
  fillRect(surface, BAR_X, top + BAR_HEIGHT - 1, filled, 1, isDone ? "sunset" : "leaf");
}

function drawRow(surface: Surface, row: LedgerRow, top: number, isShaded: boolean): void {
  if (isShaded) fillRect(surface, 1, top - 2, surface.width - 2, ROW_STEP, "dusk");
  drawText(surface, shortName(row.project), NAME_X, top, "cream");
  if (row.waitsOnYou === true) drawWaitsOnYou(surface, top);
  if (row.steps === null) {
    drawText(surface, "no plan", BAR_X, top, "mist");
  } else {
    const { done, total } = row.steps;
    drawBar(surface, done, total, top + 2);
    drawText(surface, `${done}/${total}`, COUNT_X, top, done === total ? "lamp" : "cream");
  }
  if (row.commitsToday !== null) drawCommitDots(surface, row.commitsToday, top);
}

/** A small amber "!" left of the name: a yes is wanted, nothing is broken. */
function drawWaitsOnYou(surface: Surface, top: number): void {
  fillRect(surface, MARK_X, top, 2, 5, "lamp");
  fillRect(surface, MARK_X, top + 6, 2, 1, "lamp");
}

/** A dot per commit, right-aligned, then "+N" for any past the cap; one dim dot for none. */
function drawCommitDots(surface: Surface, commitsToday: number, top: number): void {
  if (commitsToday === 0) {
    fillRect(surface, RIGHT_EDGE - DOT_SIZE, top + 2, DOT_SIZE, DOT_SIZE, "stone");
    return;
  }
  const { dots, more } = commitDotsOf(commitsToday);
  let right = RIGHT_EDGE;
  if (more > 0) {
    const words = `+${more}`;
    right -= smallTextWidth(words);
    drawSmallText(surface, words, right, top + 1, "sand");
    right -= DOT_SIZE;
  }
  for (let dot = 0; dot < dots; dot += 1) {
    fillRect(surface, right - DOT_SIZE - dot * DOT_PITCH, top + 2, DOT_SIZE, DOT_SIZE, "lamp");
  }
}

/** The crew's share of the window: the bar fills with its use, a light tick marks the share, amber once it's resting. */
function drawCrewWindow(surface: Surface, { used, share, paused }: CrewWindowRow, top: number): void {
  drawText(surface, "crew share", NAME_X, top, "sand");
  const barTop = top + 2;
  fillRect(surface, BAR_X, barTop, BAR_WIDTH, BAR_HEIGHT, "slate");
  fillRect(surface, BAR_X, barTop, Math.round(used * BAR_WIDTH), BAR_HEIGHT, paused ? "lamp" : "grass");
  fillRect(surface, BAR_X + Math.min(Math.round(share * BAR_WIDTH), BAR_WIDTH - 1), barTop - 1, 1, BAR_HEIGHT + 2, "cream");
  drawRightAligned(surface, paused ? "resting" : `${Math.round(used * 100)}%`, top, paused ? "lamp" : "cream");
}

/** Paints the whole ledger onto a surface `LEDGER_WIDTH` wide and `ledgerHeight(rows, crewWindow)` tall. */
export function drawLedger(surface: Surface, rows: readonly LedgerRow[], crewWindow: CrewWindowRow | null = null): void {
  fillRect(surface, 0, 0, surface.width, surface.height, "ink");
  fillRect(surface, 1, 1, surface.width - 2, surface.height - 2, "night");
  drawText(surface, "project", NAME_X, TOP, "sand");
  drawText(surface, "steps", BAR_X, TOP, "sand");
  drawRightAligned(surface, "commits today", TOP, "sand");
  const firstRow = TOP + ROW_STEP + HEADER_GAP;
  fillRect(surface, NAME_X, firstRow - 3, surface.width - 2 * NAME_X, 1, "slate");
  // Every other row a shade lighter, so a long ledger is easy to follow across.
  rows.forEach((row, index) => drawRow(surface, row, firstRow + index * ROW_STEP, index % 2 === 1));
  if (crewWindow === null) return;
  const windowRow = firstRow + rows.length * ROW_STEP + HEADER_GAP;
  fillRect(surface, NAME_X, windowRow - 3, surface.width - 2 * NAME_X, 1, "slate");
  drawCrewWindow(surface, crewWindow, windowRow);
}

/** The ledger as a fresh surface, ready to show. */
export function ledgerSurface(rows: readonly LedgerRow[], crewWindow: CrewWindowRow | null = null): Surface {
  const surface = createSurface(LEDGER_WIDTH, ledgerHeight(rows, crewWindow));
  drawLedger(surface, rows, crewWindow);
  return surface;
}

/** The ledger in words, for a screen reader. */
export function describeLedger(rows: readonly LedgerRow[], crewWindow: CrewWindowRow | null = null): string {
  if (rows.length === 0) return "Ledger. Nothing on it yet.";
  const window = crewWindow === null ? "" : crewWindow.paused ? " The crew has used its share of this 5-hour window and is resting." : ` The crew has used ${Math.round(crewWindow.used * 100)}% of this 5-hour window, out of a ${Math.round(crewWindow.share * 100)}% share.`;
  const lines = rows.map(({ project, steps, commitsToday, waitsOnYou }) => {
    const plan = steps === null ? "no plan" : `${steps.done} of ${steps.total} steps`;
    const commits = commitsToday === null ? "" : `, ${commitsToday} ${commitsToday === 1 ? "commit" : "commits"} today`;
    return `${project}: ${plan}${commits}${waitsOnYou === true ? ", waiting on you" : ""}`;
  });
  return `Ledger. ${lines.join(". ")}.${window}`;
}
