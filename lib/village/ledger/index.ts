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
};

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
/** Numbers line up on their last digit, under the end of their heading. */
const RIGHT_EDGE = LEDGER_WIDTH - NAME_X;

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function rowFrom(value: unknown): LedgerRow | null {
  if (typeof value !== "object" || value === null) return null;
  const { project, steps, commitsToday } = value as Record<string, unknown>;
  if (typeof project !== "string" || project.trim() === "") return null;
  const { done, total } = (steps ?? {}) as Record<string, unknown>;
  const readSteps = isCount(done) && isCount(total) && total > 0 && done <= total ? { done, total } : null;
  return { project, steps: readSteps, commitsToday: isCount(commitsToday) ? commitsToday : null };
}

/** The ledger rows in a refresh's answer; none when it carries no ledger or isn't the village's answer. */
export function ledgerRowsFrom(news: unknown): LedgerRow[] {
  const ledger = typeof news === "object" && news !== null ? (news as { ledger?: unknown }).ledger : undefined;
  if (!Array.isArray(ledger)) return [];
  return ledger.flatMap((value) => rowFrom(value) ?? []);
}

export function ledgerHeight(rows: readonly LedgerRow[]): number {
  return TOP + ROW_STEP + HEADER_GAP + rows.length * ROW_STEP + BOTTOM;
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
  if (row.steps === null) {
    drawText(surface, "no plan", BAR_X, top, "stone");
  } else {
    const { done, total } = row.steps;
    drawBar(surface, done, total, top + 2);
    drawText(surface, `${done}/${total}`, COUNT_X, top, done === total ? "lamp" : "cream");
  }
  if (row.commitsToday !== null) {
    drawRightAligned(surface, String(row.commitsToday), top, row.commitsToday > 0 ? "lamp" : "stone");
  }
}

/** Paints the whole ledger onto a surface `LEDGER_WIDTH` wide and `ledgerHeight(rows)` tall. */
export function drawLedger(surface: Surface, rows: readonly LedgerRow[]): void {
  fillRect(surface, 0, 0, surface.width, surface.height, "ink");
  fillRect(surface, 1, 1, surface.width - 2, surface.height - 2, "night");
  drawText(surface, "project", NAME_X, TOP, "sand");
  drawText(surface, "steps", BAR_X, TOP, "sand");
  drawRightAligned(surface, "commits today", TOP, "sand");
  const firstRow = TOP + ROW_STEP + HEADER_GAP;
  fillRect(surface, NAME_X, firstRow - 3, surface.width - 2 * NAME_X, 1, "slate");
  // Every other row a shade lighter, so a long ledger is easy to follow across.
  rows.forEach((row, index) => drawRow(surface, row, firstRow + index * ROW_STEP, index % 2 === 1));
}

/** The ledger as a fresh surface, ready to show. */
export function ledgerSurface(rows: readonly LedgerRow[]): Surface {
  const surface = createSurface(LEDGER_WIDTH, ledgerHeight(rows));
  drawLedger(surface, rows);
  return surface;
}

/** The ledger in words, for a screen reader. */
export function describeLedger(rows: readonly LedgerRow[]): string {
  if (rows.length === 0) return "Ledger. Nothing on it yet.";
  const lines = rows.map(({ project, steps, commitsToday }) => {
    const plan = steps === null ? "no plan" : `${steps.done} of ${steps.total} steps`;
    const commits = commitsToday === null ? "" : `, ${commitsToday} ${commitsToday === 1 ? "commit" : "commits"} today`;
    return `${project}: ${plan}${commits}`;
  });
  return `Ledger. ${lines.join(". ")}.`;
}
