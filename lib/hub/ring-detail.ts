/** One ring project up close on the 3D home (step 155): what's happening, who's on it, what needs Keani, and the money crew's earnings. */

export const CREW_SHOWN_AT_MOST = 4;
export const NEEDS_SHOWN_AT_MOST = 5;
export const HAPPENING_LETTERS_AT_MOST = 120;

type Agent = { agent: string; display: string };

export type RingDetailInput = {
  project: string;
  house: { answering: Agent | null; lastAgent: Agent | null; doing?: string | null } | null;
  lastCrewWords: { agent: string; text: string } | null;
  lastDone: { number: string; name: string } | null;
  asks: readonly { lineId: string; from: string; title: string | null; preview: string }[];
  approvals: readonly { id: string; plain: string }[];
  money: { lanes: readonly { sales: number | null; profit: number | null; next: { who: string } | null }[]; moves: readonly { who: string; moved: string }[] } | null;
};

export type RingNeed = { kind: "ask" | "permission"; words: string; from: string | null; open: string };

export type RingDetail = {
  project: string;
  happening: string | null;
  crew: { agent: string; now: boolean }[];
  needs: RingNeed[];
  earnings: { sales: number; profit: number | null } | null;
};

/** Where each kind of need is answered today: a yes/no in the house's own chat, an ask in the old hub's caller line. */
export const ASKS_OPEN_AT = "/phone/versions/home/index.html";
export const permissionOpensAt = (project: string) => `/phone/index.html#${encodeURIComponent(project)}`;

const SPOKEN_NAMES: Record<string, string> = { c: "carmina", "big bro": "big-bro", bigbro: "big-bro" };

/** The crew file name for whatever the hub calls them, matching the phone's people.js. */
export function agentIdOf(name: string): string {
  const said = name.trim().toLowerCase();
  return SPOKEN_NAMES[said] ?? said.replace(/\s+/g, "-");
}

const capitalized = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** The first plain line of crew words: no markdown marks, cut to fit the panel. */
export function firstLineOf(text: string, most: number = HAPPENING_LETTERS_AT_MOST): string {
  const line = text
    .split("\n")
    .map((each) => each.replace(/[`*_#>]+/g, "").replace(/^\s*[-•]\s*/, "").trim())
    .find((each) => each !== "") ?? "";
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

function happeningOf(input: RingDetailInput): string | null {
  const { house, lastCrewWords, lastDone, money } = input;
  if (house?.doing) return `${capitalized(house.doing)}.`;
  if (house?.answering) return `${house.answering.display} is on it now.`;
  const move = money?.moves[0];
  if (move !== undefined) return firstLineOf(`${capitalized(move.who)}: ${move.moved}`);
  if (lastCrewWords !== null) {
    const said = firstLineOf(lastCrewWords.text);
    if (said !== "") return said;
  }
  if (lastDone !== null) return firstLineOf(`Finished step ${lastDone.number}: ${lastDone.name}.`);
  return null;
}

function crewOf(input: RingDetailInput): { agent: string; now: boolean }[] {
  const named = [
    ...(input.house?.answering ? [{ name: input.house.answering.agent, now: true }] : []),
    ...(input.house?.lastAgent ? [{ name: input.house.lastAgent.agent, now: false }] : []),
    ...input.asks.map((ask) => ({ name: ask.from, now: false })),
    ...(input.money?.moves ?? []).map((move) => ({ name: move.who, now: false })),
    ...(input.money?.lanes ?? []).flatMap((lane) => (lane.next === null ? [] : [{ name: lane.next.who, now: false }])),
  ];
  const crew: { agent: string; now: boolean }[] = [];
  for (const { name, now } of named) {
    const agent = agentIdOf(name);
    if (agent === "" || agent === "keani" || crew.some((each) => each.agent === agent)) continue;
    crew.push({ agent, now });
  }
  return crew.slice(0, CREW_SHOWN_AT_MOST);
}

function earningsOf(money: RingDetailInput["money"]): RingDetail["earnings"] {
  if (money === null) return null;
  const counted = money.lanes.filter((lane) => lane.sales !== null);
  const profits = money.lanes.filter((lane) => lane.profit !== null);
  const cents = (dollars: number) => Math.round(dollars * 100) / 100;
  return {
    sales: cents(counted.reduce((sum, lane) => sum + (lane.sales ?? 0), 0)),
    profit: profits.length === 0 ? null : cents(profits.reduce((sum, lane) => sum + (lane.profit ?? 0), 0)),
  };
}

export function ringDetailOf(input: RingDetailInput): RingDetail {
  const needs: RingNeed[] = [
    ...input.approvals.map((approval) => ({ kind: "permission" as const, words: approval.plain, from: input.house?.answering ? agentIdOf(input.house.answering.agent) : null, open: permissionOpensAt(input.project) })),
    ...input.asks.map((ask) => ({ kind: "ask" as const, words: firstLineOf(ask.title ?? ask.preview), from: agentIdOf(ask.from), open: ASKS_OPEN_AT })),
  ];
  return { project: input.project, happening: happeningOf(input), crew: crewOf(input), needs: needs.slice(0, NEEDS_SHOWN_AT_MOST), earnings: earningsOf(input.money) };
}
