// Levels from proven uses only, counted on the hub (/api/classroom): a lesson
// that changed a real job, backed by that job's run. Lessons, things made and
// rules still show as bars, but they don't move the level. Nothing is rolled
// or padded: no proven uses is level 0. Growth since the last visit is kept on
// this phone, and each level-up is revealed once.

/** The API returns a member's 5 newest notes, so the notes bar tops out there. */
const NOTES_SHOWN = 5;
const SEEN_KEY = "home-seen-uses";
const REVEALED_KEY = "home-revealed-uses";

const countMade = (member) => [...(member?.files ?? []), ...(member?.entries ?? []).flatMap((entry) => entry.files ?? [])].filter((file) => file.kind === "creation").length;
const countRules = (member) => (member?.proof?.notes ?? []).filter((note) => note.rule?.earned === true).length;

/** One member's level and the real counts behind it. `learning` is their /api/learning entry, `room` their /api/classroom one; either may be missing. */
export function levelOf(agent, learning, room) {
  const points = room?.provenUses ?? 0;
  const level = room?.level ?? 0;
  const startsAt = room?.levelStartsAt ?? 0;
  const nextAt = room?.nextLevelAt ?? 1;
  const latest = learning?.proof?.latest ?? null;
  return {
    agent,
    lessons: learning?.lessons ?? 0,
    made: countMade(learning),
    rules: countRules(learning),
    notes: (learning?.proof?.notes ?? []).length,
    points,
    level,
    toNext: nextAt - points,
    fill: nextAt > startsAt ? (points - startsAt) / (nextAt - startsAt) : 0,
    check: latest === null ? null : { passed: latest.passed, total: latest.total, without: latest.without },
  };
}

export function levelsOf(learning, classroom, crew) {
  const byAgent = new Map((learning?.crew ?? []).map((member) => [member.agent, member]));
  const rooms = new Map((classroom?.crew ?? []).map((member) => [member.name, member]));
  return new Map(crew.map((agent) => [agent, levelOf(agent, byAgent.get(agent), rooms.get(agent))]));
}

/** The bars worth showing: only stats above zero, Lessons and Check first. Bars scale against the crew's best. */
export function statsOf(member, all) {
  const most = (key, floor) => Math.max(floor, ...all.map((each) => each[key]));
  const stats = [
    { label: "Lessons", value: member.lessons, max: most("lessons", 5), words: String(member.lessons) },
    member.check === null ? null : { label: "Check", value: member.check.passed, max: member.check.total, words: `${member.check.passed}/${member.check.total}` },
    { label: "Made", value: member.made, max: most("made", 3), words: String(member.made) },
    { label: "Rules", value: member.rules, max: most("rules", 3), words: String(member.rules) },
    { label: "Notes", value: member.notes, max: NOTES_SHOWN, words: String(member.notes) },
  ];
  return stats.filter((stat) => stat !== null && stat.value > 0);
}

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A private tab can't keep it; the next visit just shows no level-ups.
  }
}

/**
 * Who grew since this phone last looked, as [{ member, before }]. A first
 * visit only takes note: there's no "before" to compare yet.
 */
export function growthOf(levels) {
  const seen = read(SEEN_KEY, null);
  if (seen === null || typeof seen !== "object") {
    write(SEEN_KEY, Object.fromEntries([...levels.values()].map((member) => [member.agent, { points: member.points, level: member.level }])));
    return [];
  }
  return [...levels.values()].filter((member) => seen[member.agent] !== undefined && member.points > seen[member.agent].points).map((member) => ({ member, before: seen[member.agent] }));
}

/** Their growth has been looked at: it stops counting as new. */
export function markSeen(member) {
  const seen = read(SEEN_KEY, {});
  seen[member.agent] = { points: member.points, level: member.level };
  write(SEEN_KEY, seen);
}

/** The next level-up not yet revealed, marked revealed as it's handed out. */
export function nextReveal(growth) {
  const revealed = read(REVEALED_KEY, {});
  const growing = growth.find((each) => revealed[each.member.agent] !== each.member.points);
  if (growing === undefined) return null;
  revealed[growing.member.agent] = growing.member.points;
  write(REVEALED_KEY, revealed);
  return growing;
}
