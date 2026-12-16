// The party's character sheets: every number here is counted from the crew's
// real school folder (/api/learning) and whiteboard (/api/whiteboard). Nothing
// is rolled, guessed or padded; a member with no records is a level 1 with
// empty bars, and the sheet says so.

/** Every this many points is one level. Points are lessons logged + things made + rules earned from Keani's notes. */
export const POINTS_PER_LEVEL = 3;

/** The gear a member wears, earned by level, so training shows on the sprite itself. */
export const GEAR = [
  { level: 2, name: "belt" },
  { level: 3, name: "cape" },
  { level: 4, name: "badge" },
  { level: 6, name: "crown" },
];

const countCreations = (member) =>
  [...(member?.files ?? []), ...(member?.entries ?? []).flatMap((entry) => entry.files ?? [])].filter((file) => file.kind === "creation").length;

/** Rules the member wrote from Keani's notes that passed their check (earned), out of the notes the hub shows. */
const countRules = (member) => (member?.proof?.notes ?? []).filter((note) => note.rule?.earned === true).length;

/**
 * One crew member as a character: who they are, their points and level, and
 * the real records behind each stat. `learning` is their /api/learning entry,
 * `board` their /api/whiteboard entry; either may be missing.
 */
export function characterOf({ agent, name, role }, learning, board) {
  const lessons = learning?.lessons ?? 0;
  const made = countCreations(learning);
  const rules = countRules(learning);
  const points = lessons + made + rules;
  const level = 1 + Math.floor(points / POINTS_PER_LEVEL);
  const latest = learning?.proof?.latest ?? null;
  return {
    agent,
    name,
    role,
    lessons,
    made,
    rules,
    points,
    level,
    toNext: POINTS_PER_LEVEL - (points % POINTS_PER_LEVEL),
    gear: GEAR.filter((piece) => level >= piece.level).map((piece) => piece.name),
    check: latest === null ? null : { passed: latest.passed, total: latest.total, without: latest.without, date: latest.date },
    edge: latest === null || latest.without === null ? null : latest.passed - latest.without,
    change: learning?.proof?.change ?? null,
    runs: learning?.proof?.runs ?? [],
    flips: learning?.proof?.flips ?? [],
    notes: learning?.proof?.notes ?? [],
    tasks: latest?.tasks ?? [],
    entries: learning?.entries ?? [],
    files: learning?.files ?? [],
    goals: board?.goals ?? [],
    payoffs: board?.payoffs ?? [],
    usedThisWeek: board?.usedThisWeek ?? 0,
    learnedToday: board?.learnedToday ?? null,
    newRule: board?.newRule ?? null,
  };
}

/** The whole party: the hall's roster first (the crew Keani knows), then anyone the school knows who isn't on it. */
export function partyOf(roster, learning, board) {
  const byAgent = new Map((learning?.crew ?? []).map((member) => [member.agent, member]));
  const boardBy = new Map((board?.crew ?? []).map((member) => [member.agent, member]));
  const known = new Set(roster.map((member) => member.agent));
  const extras = [...byAgent.keys(), ...boardBy.keys()]
    .filter((agent, at, all) => !known.has(agent) && all.indexOf(agent) === at)
    .map((agent) => ({ agent, name: boardBy.get(agent)?.name ?? agent, role: "" }));
  return [...roster, ...extras].map((member) => characterOf(member, byAgent.get(member.agent), boardBy.get(member.agent)));
}

/** "What it's on" for one member, from the houses right now: the quest they're answering on, else null. */
export function questOf(agent, houses) {
  const house = houses.find((each) => each.answering?.agent === agent);
  return house === undefined ? null : { project: house.project, working: house.working ?? null, doing: house.doing ?? null };
}

/** Finds the member an ask's `from` names: their agent id or their shown name, any case. */
export function memberNamed(from, party) {
  const said = String(from ?? "").trim().toLowerCase();
  return party.find((member) => member.agent === said || member.name.toLowerCase() === said || member.agent.replace(/-/g, " ") === said) ?? null;
}

/** How bright the fire burns for a week's lessons: embers at none, full blaze at six or more. */
export function heatOf(lessons) {
  if (!lessons) return 0;
  return lessons >= 6 ? 3 : lessons >= 3 ? 2 : 1;
}

/** What a member could say right now, from their real records only; null when there's nothing true to say. */
export function chatterOf(member, houses) {
  const quest = questOf(member.agent, houses);
  if (quest?.working) return `${quest.working.toLowerCase()} on ${quest.project}`;
  if (quest !== null) return `on ${quest.project}`;
  if (member.learnedToday) return `learned: ${member.learnedToday}`;
  const newest = member.entries[0];
  if (newest) return `studying ${newest.topic.toLowerCase()}`;
  if (member.goals[0]) return `goal: ${member.goals[0].goal.toLowerCase()}`;
  return null;
}

/** "3m", "2h", "4d": how long ago, or how long something has waited. */
export function agoWords(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
