// The crew ring's plain logic, kept free of the page so it can be tested on its own:
// who stands on the ring, which sprite frame shows, the one-line school summary,
// recent jobs, and where everyone stands when the hall gathers.

const TREND = {
  better: "getting better ↑",
  same: "holding steady",
  worse: "slipped ↓",
};

/**
 * Who stands on the crew ring. `answer` is GET /api/crew-bodies (a list, or { crew: list }),
 * or null when the hub doesn't have that route yet; then everyone stands as their sprite.
 */
export function crewListOf(answer, crew) {
  const listed = Array.isArray(answer) ? answer : Array.isArray(answer?.crew) ? answer.crew : [];
  const bodies = new Map(listed.filter((entry) => typeof entry?.agent === "string").map((entry) => [entry.agent, typeof entry.body === "string" && entry.body !== "" ? entry.body : null]));
  return crew.map((agent) => ({ agent, body: bodies.get(agent) ?? null }));
}

/** The sheet frame to show `seconds` in, looping; `phase` keeps the crew from moving in step. */
export function frameAt(seconds, fps, frames, phase = 0) {
  return Math.floor(Math.max(0, seconds) * fps + phase) % frames;
}

/** A play-once sheet: its frame, then held on the last one. */
export function onceFrameAt(seconds, fps, frames) {
  return Math.min(frames - 1, Math.floor(Math.max(0, seconds) * fps));
}

/** "Sora · level 2 · getting better ↑" from their /api/classroom record; a fresh member is "new". */
export function schoolLineOf(name, member) {
  if (member === undefined || member === null) return `${name} · not at school yet`;
  const level = Number.isFinite(member.level) && member.level > 0 ? `level ${member.level}` : "new";
  const trend = TREND[member.exams?.verdict];
  return [name, level, trend].filter(Boolean).join(" · ");
}

/** The school calendar for one member: their checkpoint, open now or next. */
export function checkpointWordsOf(checkpoint, dayOf) {
  if (!checkpoint?.start) return null;
  return checkpoint.open ? `Checkpoint open till ${dayOf(checkpoint.end)}` : `Next checkpoint ${dayOf(checkpoint.start)}`;
}

/**
 * What they did lately, newest first: lessons that paid off on real work (with a time),
 * then the projects they were last on (no time on record), never the same project twice.
 */
export function recentJobsOf(payoffs, lastProjects, nowProjects, most = 5) {
  const seen = new Set(nowProjects);
  const dated = [...(payoffs ?? [])]
    .filter((payoff) => Number.isFinite(Date.parse(payoff.at)))
    .sort((one, other) => Date.parse(other.at) - Date.parse(one.at))
    .map((payoff) => {
      if (payoff.project) seen.add(payoff.project);
      return { words: payoff.project ? `Used ${payoff.title || payoff.lesson} on ${payoff.project}` : `Used ${payoff.title || payoff.lesson}`, at: payoff.at };
    });
  const undated = [];
  for (const project of lastProjects) {
    if (seen.has(project)) continue;
    seen.add(project);
    undated.push({ words: `Last on ${project}`, at: null });
  }
  return [...dated, ...undated].slice(0, most);
}

/**
 * Where each of `count` members stands when the hall gathers: screen spots from -1 to 1
 * across (x) and rows from the front (row 0). Narrow screens use two rows, the back one offset.
 */
export function hallRowsOf(count, perRow) {
  const rows = Math.max(1, Math.ceil(count / perRow));
  const spots = [];
  for (let index = 0; index < count; index += 1) {
    const row = rows - 1 - Math.floor(index / perRow);
    const inRow = Math.min(perRow, count - Math.floor(index / perRow) * perRow);
    const seat = index % perRow;
    const x = inRow === 1 ? 0 : -1 + (2 * seat) / (inRow - 1);
    spots.push({ x, row });
  }
  return { spots, rows };
}

const MOVE_STATUS_WORDS = { waiting: "Waiting its turn", ran: "Done", "turned down": "Turned down", "carried on": "Carried on" };

/** A picked move's state in plain words (step 170). */
/** The Study now button's label and the line under it: taps left, or why it can't go yet. */
export function studyNowWordsOf(name, view, onJob) {
  const label = `Send ${name} to class`;
  if (view === null || view === undefined) return { label, enabled: false, line: "Can't reach the clock right now." };
  if (onJob !== null) return { label, enabled: false, line: `${name} is on ${onJob} right now.` };
  if (view.busy) return { label, enabled: false, line: view.busy };
  if (view.left <= 0) return { label, enabled: false, line: "That's all for today. More tomorrow." };
  return { label, enabled: true, line: `${view.left} left today · uses your Claude plan` };
}

/** The question a tapped move puts in their chat box, ready to send or change. */
export function askWhyOf(words) {
  return `why'd you pick "${words}"?`;
}

/** What Keani said to this member in the hall: the "@Name " that sent it there is left off, or null when it was meant for someone else. */
export function saidToMemberOf(text, name) {
  const mention = new RegExp(`^@${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[,:]?\\s*`, "i");
  return mention.test(text.trim()) ? text.trim().replace(mention, "") : null;
}

export function moveStatusWordsOf(status) {
  return MOVE_STATUS_WORDS[status] ?? "";
}

/** How many ticks today cost nothing because nothing changed, and how often Claude was asked to choose. */
export function quietWordsOf(quiet, asked) {
  const ticks = `${quiet} quiet tick${quiet === 1 ? "" : "s"}, no Claude used`;
  if (!(asked > 0)) return ticks;
  return `${ticks} · picked with Claude ${asked === 1 ? "once" : `${asked} times`}`;
}
