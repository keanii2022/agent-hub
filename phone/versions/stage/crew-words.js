// The crew ring's plain logic, kept free of the page so it can be tested on its own:
// who stands on the ring, which sprite frame shows, the short words for
// someone's progress, recent jobs, and where everyone stands when the hall gathers.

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

/** "Level 2 · getting better ↑" from their /api/classroom record; someone still at level 0 is "New". */
export function levelWordsOf(record) {
  if (record === undefined || record === null) return "Not in class yet";
  const level = Number.isFinite(record.level) && record.level > 0 ? `Level ${record.level}` : "New";
  return [level, TREND[record.exams?.verdict]].filter(Boolean).join(" · ");
}

/** The goal to show beside their name: the unfinished one that's furthest along, or null with no goals left. */
export function currentGoalOf(record) {
  const share = (goal) => goal.done / Math.max(1, goal.steps);
  const open = (record?.goals ?? []).filter((goal) => goal.done < goal.steps);
  return open.reduce((best, goal) => (best === null || share(goal) > share(best) ? goal : best), null);
}

/** How the tests Keani judged came out. "Plain" is the same Claude without the training. */
export function testScoreWordsOf(score) {
  if (score === undefined || score.trained + score.blank + score.bothBad === 0) return "None judged yet";
  return `Training won ${score.trained} · Plain won ${score.blank} · Both bad ${score.bothBad}`;
}

/** The school calendar for one member: their checkpoint, open now or next. */
export function checkpointWordsOf(checkpoint, dayOf) {
  if (!checkpoint?.start) return null;
  return checkpoint.open ? `Checkpoint open till ${dayOf(checkpoint.end)}` : `Next checkpoint ${dayOf(checkpoint.start)}`;
}

/** A report card's window closes on its report day, so an end still ahead is the next one. */
export function reportCardWordsOf(end, now, dayOf) {
  if (!end) return null;
  return `${new Date(end) > now ? "Next" : "Last"} report card ${dayOf(end)}`;
}

/**
 * What they did lately, newest first: real work where a lesson paid off (one line per project, with
 * the lessons they used), then the projects they were last on (no time on record).
 */
export function recentJobsOf(payoffs, lastProjects, nowProjects, most = 5) {
  const newestFirst = [...(payoffs ?? [])]
    .filter((payoff) => Number.isFinite(Date.parse(payoff.at)))
    .sort((one, other) => Date.parse(other.at) - Date.parse(one.at));
  const byProject = new Map();
  for (const payoff of newestFirst) {
    const project = payoff.project || null;
    if (!byProject.has(project)) byProject.set(project, { words: project ? `Worked on ${project}` : "Worked on a job", at: payoff.at, lessons: [] });
    const { lessons } = byProject.get(project);
    const lesson = payoff.title || payoff.lesson;
    if (!lessons.includes(lesson)) lessons.push(lesson);
  }
  const seen = new Set([...nowProjects, ...byProject.keys()]);
  const undated = [];
  for (const project of lastProjects) {
    if (seen.has(project)) continue;
    seen.add(project);
    undated.push({ words: `Last on ${project}`, at: null, lessons: [] });
  }
  return [...byProject.values(), ...undated].slice(0, most);
}

/** The small print under a recent job: which school lessons they used on it. */
export function lessonsUsedWordsOf(lessons) {
  if (lessons.length === 0) return null;
  return `Used from school: ${lessons.join(" · ")}`;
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

const MOVE_STATUS_WORDS = { waiting: "Waiting its turn", ran: "Started", "turned down": "Turned down", "carried on": "Carried on" };

/** How a started job ended (step 189). */
const JOB_END_WORDS = {
  finished: "Finished",
  nothing: "Nothing to do",
  failed: "Didn't finish",
  "out of time": "Ran out of time",
  stopped: "You stopped it",
  going: "The clock moved on",
  unseen: "Over, no word on how",
};
const BAD_ENDS = ["failed", "out of time"];

/** The Study now button's label and the line under it: taps left, or why it can't go yet. */
export function studyNowWordsOf(name, view, onJob) {
  const label = `Send ${name} to class`;
  if (view === null || view === undefined) return { label, enabled: false, line: "Can't reach the clock right now." };
  if (onJob !== null) return { label, enabled: false, line: `${name} is on ${onJob} right now.` };
  if (view.busy) return { label, enabled: false, line: view.busy };
  if (view.left <= 0) return { label, enabled: false, line: "That's all for today. More tomorrow." };
  return { label, enabled: true, line: `${view.left} left today · uses your Claude plan` };
}

/** A member's last class in plain words (step 189): the lesson, what they made, or that nothing was saved. */
export function lastClassWordsOf(last) {
  if (!last.saved) return { title: "Nothing saved", lines: [last.why ?? "The class ended without a lesson or anything made."], bad: true };
  const lines = [last.learned, last.made.length > 0 ? `Made: ${last.made.join(", ")}` : null].filter(Boolean);
  return { title: last.title ?? "Made something, no lesson written", lines, bad: false };
}

/** The question a tapped move puts in their chat box, ready to send or change. */
export function askWhyOf(words) {
  return `why'd you pick "${words}"?`;
}

/** A picked move's state in plain words (step 170), down to how it ended. */
export function moveStatusWordsOf(row) {
  if (row.running) return "Working now";
  return JOB_END_WORDS[row.end?.how] ?? MOVE_STATUS_WORDS[row.status] ?? "";
}

/** The state a move's dot shows: "bad" for a job that didn't make it. */
export function moveLookOf(row) {
  if (row.running) return "running";
  return BAD_ENDS.includes(row.end?.how) ? "bad" : row.status;
}

/** How many ticks today cost nothing because nothing changed, and how often Claude was asked to choose. */
export function quietWordsOf(quiet, asked) {
  const ticks = `${quiet} quiet tick${quiet === 1 ? "" : "s"}, no Claude used`;
  if (!(asked > 0)) return ticks;
  return `${ticks} · picked with Claude ${asked === 1 ? "once" : `${asked} times`}`;
}

// ---- Debriefs, in Jobs.

const NO_DEBRIEF_WORDS = "No debrief yet. They get one near the end of a 5-hour Claude window, if they did something in it.";

export function noDebriefWordsOf(debriefs) {
  if (typeof debriefs?.on !== "boolean") return "Couldn't read the debriefs just now.";
  return debriefs.on ? NO_DEBRIEF_WORDS : "Debriefs are off.";
}

function ruleLabelOf(change) {
  if (change.now === null) return "Dropped a rule";
  return change.was.length > 1 ? `Merged ${change.was.length} rules into one` : "Reworded a rule";
}

/** Every change a debrief made, each with its words before and after. */
export function debriefChangesOf(debrief) {
  if (debrief.outcome !== "changed") return [];
  const better = debrief.better === null ? [] : [{ label: "Getting better at", was: [debrief.better.was], now: debrief.better.now }];
  return [...better, ...debrief.rules.map((change) => ({ label: ruleLabelOf(change), ...change }))];
}

/** The line under what they said: what became of their sheet, and when. */
export function debriefMetaOf(debrief, ago) {
  if (debrief.outcome === "thrown-out") return `Not used, their sheet stayed the same. ${debrief.reason ?? ""} · ${ago}`.replace("  ", " ");
  if (debrief.outcome === "kept") return `Changed nothing on their sheet · ${ago}`;
  const count = debriefChangesOf(debrief).length;
  return `${count} ${count === 1 ? "change" : "changes"} to their sheet${debrief.putBackAt === null ? "" : ", put back"} · ${ago}`;
}

// ---- Today, at the top of Jobs: one recap line, then who did what and when.

/** A picked move only says it was started, never how it went. */
const STARTED_WORDS = { build: "building", round: "reviewing", study: "studying", money: "running the money crew", email: "going through email", outreach: "running outreach" };
const LEADS_RUN_GAP_MS = 20 * 60 * 1000;

/** "once", "twice", or null when the count should show as a number. */
export function timesWordOf(count) {
  return count === 1 ? "once" : count === 2 ? "twice" : null;
}

/**
 * The recap: what was started today, in the order it first ran, plus leads found. Each bit is
 * `{ words, count, unit }`, so the page can show the count as a number that ticks up.
 */
export function dayRecapOf(rows, leads = []) {
  const tally = new Map();
  for (const row of [...rows].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (row.status !== "ran") continue;
    const [kind, ...rest] = String(row.move ?? "").split(":");
    const doing = STARTED_WORDS[kind];
    if (doing === undefined) continue;
    const project = rest.join(":");
    const key = project === "" ? kind : `${kind}:${project}`;
    const entry = tally.get(key) ?? { words: project === "" ? doing : `${doing} ${project}`, count: 0, unit: "times" };
    entry.count += 1;
    tally.set(key, entry);
  }
  const bits = [...tally.values()];
  if (bits.length > 0) bits[0].words = `started ${bits[0].words}`;
  if (leads.length > 0) bits.push({ words: "found", count: leads.length, unit: leads.length === 1 ? "lead" : "leads" });
  const count = (status) => rows.filter((row) => row.status === status).length;
  return { bits, ran: count("ran"), waiting: count("waiting"), turnedDown: count("turned down"), leads: leads.length };
}

/** The recap as one plain sentence, for screen readers and tests. */
export function recapSentenceOf(recap) {
  if (recap.bits.length === 0) return recap.waiting > 0 ? `Nothing started yet today. ${recap.waiting} ${recap.waiting === 1 ? "pick" : "picks"} waiting.` : "Quiet so far today.";
  const parts = recap.bits.map((bit) => (bit.unit === "times" ? `${bit.words} ${timesWordOf(bit.count) ?? `${bit.count} times`}` : `${bit.words} ${bit.count} ${bit.unit}`));
  const joined = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
}

/**
 * Today's feed, newest first: each pick as its own item, and leads bunched by board when they
 * landed within a few minutes of each other (one outreach run), with every name inside.
 */
export function dayFeedOf(rows, leads = [], gapMs = LEADS_RUN_GAP_MS) {
  const items = rows.map((row) => ({ kind: "move", at: row.at, row, key: `move:${row.move}:${row.at}` }));
  const runs = [];
  for (const lead of [...leads].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const run = runs.find((each) => each.board === lead.board && Date.parse(lead.at) - Date.parse(each.at) <= gapMs);
    if (run === undefined) runs.push({ kind: "leads", board: lead.board, firstAt: lead.at, at: lead.at, leads: [lead] });
    else {
      run.leads.push(lead);
      run.at = lead.at;
    }
  }
  for (const run of runs) items.push({ ...run, key: `leads:${run.board}:${run.firstAt}` });
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** A clock time for the feed's left column, like "3:42 PM". */
export function clockOf(when, locale = undefined) {
  const at = Date.parse(when);
  return Number.isFinite(at) ? new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }) : "";
}
