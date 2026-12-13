// Step 76c: the chat as a game. A HUD from the house's stats, pop-ups and badges
// when they change, the whole-chat pulse while the crew works, the code rain in an
// empty chat and the street's ticker. The pure parts are exported for the tests;
// startGame() wires them to the page and never changes what a control does.

/** Badges kept in localStorage under BADGES_KEY as { id: "YYYY-MM-DD" }. */
export const BADGES_KEY = "hub-badges";
export const BADGES = [
  { id: "first-push", name: "First push", words: "First push of the day" },
  { id: "ten-saves", name: "Ten-save day", words: "10 saves in one day" },
  { id: "streak-7", name: "Week streak", words: "7-day streak" },
  { id: "streak-30", name: "Month streak", words: "30-day streak" },
  { id: "plan-half", name: "Halfway", words: "Plan 50% done" },
  { id: "plan-done", name: "Plan cleared", words: "Plan 100% done" },
];

/**
 * Level from total saves: level 1 at 0, and each level costs 5 more than the last (10, 15, 20, ...).
 * @returns {{ level: number, into: number, need: number }} into: saves past this level, need: saves this level takes
 */
export function levelOf(totalSaves) {
  let level = 1;
  let left = Math.max(0, Math.floor(totalSaves));
  let need = 10;
  while (left >= need) {
    left -= need;
    level += 1;
    need += 5;
  }
  return { level, into: left, need };
}

/** The combo multiplier for saves today: x1 under 5, x2 from 5, x3 from 10, x4 from 20. */
export function comboOf(savesToday) {
  if (savesToday >= 20) return 4;
  if (savesToday >= 10) return 3;
  if (savesToday >= 5) return 2;
  return 1;
}

const countIn = (words, pattern) => {
  const found = pattern.exec(words);
  return found === null ? null : Number(found[1].replaceAll(",", ""));
};

/**
 * The game's numbers from chat-look's statusLineOf line. A number the house doesn't report is null.
 * @returns {{ total: number | null, today: number | null, streak: number | null, day: number | null, done: number | null, steps: number | null, unpushed: boolean, gitWords: string }}
 */
export function statsOf(line) {
  const fun = line.funWords ?? "";
  return {
    total: countIn(fun, /([\d,]+) saves? total/),
    today: countIn(fun, /(\d+) saves? today/),
    streak: countIn(fun, /(\d+)-day streak/),
    day: countIn(fun, /day (\d+)/),
    done: line.progress?.done ?? null,
    steps: line.progress?.total ?? null,
    unpushed: /not pushed yet|\d+ to push/.test(line.gitWords ?? ""),
    gitWords: line.gitWords ?? "",
  };
}

/**
 * What happened between two reads of the same house, as pop-up events, in the order they show.
 * @returns {({ kind: "save", count: number } | { kind: "combo", times: number } | { kind: "level", level: number } | { kind: "pushed" } | { kind: "step" })[]}
 */
export function eventsBetween(before, after) {
  const events = [];
  if (before.total !== null && after.total !== null && after.total > before.total) {
    events.push({ kind: "save", count: after.total - before.total });
    const level = levelOf(after.total).level;
    if (level > levelOf(before.total).level) events.push({ kind: "level", level });
  }
  if (before.today !== null && after.today !== null && comboOf(after.today) > comboOf(before.today)) events.push({ kind: "combo", times: comboOf(after.today) });
  if (before.unpushed && !after.unpushed) events.push({ kind: "pushed" });
  if (before.done !== null && after.done !== null && after.done > before.done) events.push({ kind: "step" });
  return events;
}

/** Badge ids these stats and events earn that `unlocked` doesn't hold yet, in BADGES order. */
export function badgesEarned(stats, events, unlocked) {
  const earned = new Set();
  if (events.some((event) => event.kind === "pushed")) earned.add("first-push");
  if ((stats.today ?? 0) >= 10) earned.add("ten-saves");
  if ((stats.streak ?? 0) >= 7) earned.add("streak-7");
  if ((stats.streak ?? 0) >= 30) earned.add("streak-30");
  if (stats.steps && stats.done !== null && stats.done * 2 >= stats.steps) earned.add("plan-half");
  if (stats.steps && stats.done === stats.steps) earned.add("plan-done");
  return BADGES.map((badge) => badge.id).filter((id) => earned.has(id) && !(id in unlocked));
}

/** The pop-up words for one event. */
export function popWordsOf(event) {
  if (event.kind === "save") return `+${event.count} SAVE${event.count === 1 ? "" : "S"}`;
  if (event.kind === "combo") return `COMBO x${event.times}`;
  if (event.kind === "level") return `LEVEL ${event.level}`;
  if (event.kind === "pushed") return "PUSHED!";
  return "STEP CLEARED";
}

const PULSE_OF_KIND = { typing: "typing", reading: "reading", running: "running", waiting: "waiting", done: "done" };

/**
 * The chat pulse's mode. An open ask is always waiting; crew-activity's kind wins while it has one;
 * without it (no crew-activity.js), a busy chat pulses as typing.
 * @returns {"off" | "typing" | "reading" | "running" | "waiting" | "done"}
 */
export function pulseOf({ busy, asking, kind }) {
  if (asking) return "waiting";
  if (kind !== null && kind in PULSE_OF_KIND) return PULSE_OF_KIND[kind];
  return busy ? "typing" : "off";
}

/** Whether a crew-activity event reads as tests passing (it may carry any shape of event). */
export function isTestPass(event) {
  if (event === undefined || event === null) return false;
  const words = typeof event === "string" ? event : JSON.stringify(event);
  return /\btests?\b/i.test(words) && /\bpass(ed|es|ing)?\b/i.test(words) && !/\bfail/i.test(words);
}

/** The street's ticker line from the road's words, how many houses there are and the time. */
export function tickerOf(roadWords, houseCount, time) {
  const words = roadWords.trim() === "" ? "NO SIGNAL" : roadWords.trim().replace(/\s*→$/, "").toUpperCase();
  return [`SYS ${time}`, words, `${houseCount} NODE${houseCount === 1 ? "" : "S"} ONLINE`, "UPLINK STABLE", "GRID HOLDING"].join("  //  ");
}

const today = () => new Date().toISOString().slice(0, 10);

function readBadges(storage) {
  try {
    const kept = JSON.parse(storage.getItem(BADGES_KEY) ?? "{}");
    return kept !== null && typeof kept === "object" ? kept : {};
  } catch {
    return {};
  }
}

const element = (tag, className, words = "") => {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (words !== "") made.textContent = words;
  return made;
};

/**
 * The answer note in terminal pieces ("Allowed: read PLAN.md" -> verb, colon, rest), so CSS can
 * draw "> ALLOWED read PLAN.md" while the note's text stays exactly the same.
 */
export function terminalNoteNodes(note) {
  const verb = /^(Allowed|Denied): /.exec(note);
  if (verb === null) return [document.createTextNode(note)];
  const tag = element("span", "verb", verb[1]);
  tag.dataset.verb = verb[1].toLowerCase();
  return [tag, element("span", "colon", ": "), document.createTextNode(note.slice(verb[0].length))];
}

/** Wires the game to the page. Returns showStats(line) for phone.js's status line; openHouseNow() names the open house. */
export function startGame({ openHouseNow, storage = localStorage }) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const chat = document.getElementById("chat");
  const log = document.getElementById("log");
  const said = document.getElementById("said");
  const status = document.getElementById("status");

  // ---- pop-ups, flash and shake
  const pops = element("div", "game-pops");
  pops.setAttribute("aria-live", "polite");
  const flash = element("div", "game-flash");
  flash.setAttribute("aria-hidden", "true");
  document.body.append(pops, flash);

  function pop(words, tone = "save") {
    const each = element("p", "game-pop", words);
    each.dataset.tone = tone;
    pops.append(each);
    // Timed, not animationend: with reduced motion there is no animation to end.
    setTimeout(() => each.remove(), 1600);
  }

  let fxTimer = 0;
  function bigMoment(kind) {
    clearTimeout(fxTimer);
    document.body.dataset.fx = calm.matches ? "flash" : kind;
    flash.dataset.on = "no";
    void flash.offsetWidth;
    flash.dataset.on = "yes";
    fxTimer = setTimeout(() => {
      delete document.body.dataset.fx;
      flash.dataset.on = "no";
    }, 520);
  }

  // ---- the HUD and the badge shelf
  const hud = element("div", "hud");
  const levelButton = element("button", "hud-level");
  levelButton.type = "button";
  levelButton.setAttribute("aria-expanded", "false");
  levelButton.setAttribute("aria-controls", "badge-shelf");
  const levelNumber = element("span", "number");
  levelButton.append(element("b", "", "LV"), levelNumber);
  const xp = element("div", "hud-xp");
  xp.setAttribute("role", "img");
  const xpFill = element("i", "");
  const xpWords = element("span", "", "");
  xp.append(xpFill, xpWords);
  const streak = element("span", "hud-streak");
  const streakCount = element("span", "");
  streak.append(element("i", "flame"), streakCount);
  const combo = element("span", "hud-combo");
  const warn = element("span", "hud-warn");
  warn.hidden = true;
  hud.append(levelButton, xp, streak, combo, warn);
  const shelf = element("div", "badge-shelf");
  shelf.id = "badge-shelf";
  shelf.hidden = true;
  status.prepend(hud);
  status.after(shelf);

  function showShelf() {
    const unlocked = readBadges(storage);
    shelf.replaceChildren(
      element("p", "shelf-title", "BADGES"),
      ...BADGES.map((badge) => {
        const got = badge.id in unlocked;
        const each = element("p", "badge", got ? badge.name : "LOCKED");
        each.dataset.got = got ? "yes" : "no";
        each.dataset.badge = badge.id;
        each.title = badge.words;
        each.append(element("small", "", badge.words));
        return each;
      }),
    );
  }
  levelButton.addEventListener("click", () => {
    shelf.hidden = !shelf.hidden;
    levelButton.setAttribute("aria-expanded", String(!shelf.hidden));
    if (!shelf.hidden) showShelf();
  });

  const lastStats = new Map();

  function showStats(line) {
    const house = openHouseNow();
    const stats = statsOf(line);
    const hasLevel = stats.total !== null;
    levelButton.hidden = !hasLevel;
    xp.hidden = !hasLevel;
    if (hasLevel) {
      const level = levelOf(stats.total);
      levelNumber.textContent = String(level.level);
      levelButton.setAttribute("aria-label", `Level ${level.level}${stats.day === null ? "" : `, day ${stats.day}`}. Badges`);
      xpFill.style.width = `${(100 * level.into) / level.need}%`;
      xpWords.textContent = `${level.into}/${level.need} XP`;
      xp.setAttribute("aria-label", `${level.into} of ${level.need} saves to level ${level.level + 1}`);
    }
    streak.hidden = stats.streak === null;
    streakCount.textContent = String(stats.streak ?? "");
    streak.setAttribute("aria-label", `${stats.streak}-day streak`);
    streak.dataset.hot = (stats.streak ?? 0) >= 7 ? "yes" : "no";
    combo.hidden = stats.today === null;
    combo.textContent = `x${comboOf(stats.today ?? 0)}`;
    combo.append(element("small", "", `${stats.today} today`));
    combo.setAttribute("aria-label", `${stats.today} saves today`);
    warn.hidden = stats.gitWords === "";
    warn.textContent = stats.gitWords.toUpperCase();
    hud.hidden = !hasLevel && stats.streak === null && stats.today === null && stats.gitWords === "";
    status.dataset.hud = hud.hidden ? "no" : "yes";

    const before = lastStats.get(house);
    lastStats.set(house, stats);
    const events = before === undefined ? [] : eventsBetween(before, stats);
    for (const event of events) pop(popWordsOf(event), event.kind);
    if (events.some((event) => event.kind === "pushed" || event.kind === "step" || event.kind === "level")) bigMoment("shake");
    else if (events.length > 0) bigMoment("flash");
    const unlocked = readBadges(storage);
    const earned = badgesEarned(stats, events, unlocked);
    if (earned.length > 0) {
      for (const id of earned) {
        unlocked[id] = today();
        pop(`BADGE: ${BADGES.find((badge) => badge.id === id).name.toUpperCase()}`, "badge");
      }
      storage.setItem(BADGES_KEY, JSON.stringify(unlocked));
      if (!shelf.hidden) showShelf();
    }
    placeEffects();
  }

  // ---- the whole-chat pulse and the code rain, on one layer laid over the log
  const effects = element("div", "log-fx");
  effects.setAttribute("aria-hidden", "true");
  const rain = element("canvas", "");
  effects.append(rain);
  chat.append(effects);

  function placeEffects() {
    effects.style.top = `${log.offsetTop}px`;
    effects.style.left = `${log.offsetLeft}px`;
    effects.style.width = `${log.offsetWidth}px`;
    effects.style.height = `${log.offsetHeight}px`;
  }
  new ResizeObserver(placeEffects).observe(log);

  let activityKind = null;
  let activityHouse = null;
  function showPulse() {
    // Another house's chat opened: its crew's last activity isn't this one's.
    if (activityHouse !== openHouseNow()) activityKind = null;
    const mode = pulseOf({ busy: said.dataset.busy === "yes", asking: chat.dataset.asking === "yes", kind: activityKind });
    if (chat.dataset.pulse !== mode) chat.dataset.pulse = mode;
    placeEffects();
  }
  new MutationObserver(showPulse).observe(said, { attributes: true, attributeFilter: ["data-busy"] });
  new MutationObserver(showPulse).observe(chat, { attributes: true, attributeFilter: ["data-asking"] });

  let beatTimer = 0;
  addEventListener("crew-activity", (event) => {
    const detail = event.detail ?? {};
    if (detail.house !== undefined && detail.house !== openHouseNow()) return;
    activityHouse = openHouseNow();
    activityKind = detail.kind === "idle" ? null : (detail.kind ?? null);
    showPulse();
    effects.dataset.beat = "no";
    void effects.offsetWidth;
    effects.dataset.beat = "yes";
    clearTimeout(beatTimer);
    beatTimer = setTimeout(() => (effects.dataset.beat = "no"), 260);
    if (isTestPass(detail.event)) {
      pop("TESTS PASS", "step");
      bigMoment("shake");
    }
  });

  const GLYPHS = "01アイウエオカキクケコサシスセソタチツテトナニヌネノ<>/{}[]=+*#$%";
  const COLUMN = 14;
  let drops = [];
  let raining = false;
  let rainTimer = 0;
  const shouldRain = () => !calm.matches && !chat.hidden && !document.hidden && log.querySelector(".turn") === null;
  function rainFrame() {
    if (!shouldRain()) {
      raining = false;
      effects.dataset.rain = "no";
      return;
    }
    const width = log.offsetWidth;
    const height = log.offsetHeight;
    if (rain.width !== width || rain.height !== height) {
      rain.width = width;
      rain.height = height;
      drops = Array.from({ length: Math.ceil(width / COLUMN) }, () => Math.random() * -40);
    }
    const pen = rain.getContext("2d");
    pen.fillStyle = "rgba(5, 7, 10, 0.18)";
    pen.fillRect(0, 0, width, height);
    pen.font = `${COLUMN - 2}px ui-monospace, Menlo, monospace`;
    drops.forEach((row, column) => {
      const letter = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      pen.fillStyle = Math.random() < 0.06 ? "#d6ffe6" : "#39ff88";
      pen.fillText(letter, column * COLUMN, row * COLUMN);
      drops[column] = row * COLUMN > height && Math.random() > 0.96 ? 0 : row + 1;
    });
    rainTimer = setTimeout(() => requestAnimationFrame(rainFrame), 80);
  }
  function startRain() {
    if (raining || !shouldRain()) return;
    raining = true;
    effects.dataset.rain = "yes";
    placeEffects();
    clearTimeout(rainTimer);
    requestAnimationFrame(rainFrame);
  }
  new MutationObserver(startRain).observe(log, { childList: true });
  new MutationObserver(startRain).observe(chat, { attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", startRain);
  calm.addEventListener("change", startRain);
  startRain();

  // ---- juicy controls: Commit + push charges while held, Send fires a burst
  document.addEventListener("pointerdown", (event) => {
    const push = event.target.closest?.('#quick [data-ask="commit"]');
    if (push && !push.disabled) push.dataset.charging = "yes";
  });
  const stopCharging = () => {
    for (const push of document.querySelectorAll('[data-ask="commit"][data-charging]')) delete push.dataset.charging;
  };
  document.addEventListener("pointerup", stopCharging);
  document.addEventListener("pointercancel", stopCharging);
  document.getElementById("composer").addEventListener("submit", () => {
    const send = document.getElementById("send");
    if (calm.matches) return;
    for (let at = 0; at < 8; at += 1) {
      const spark = element("i", "spark");
      spark.style.setProperty("--angle", `${at * 45}deg`);
      send.append(spark);
      setTimeout(() => spark.remove(), 500);
    }
  });

  // ---- the street's ticker under the road bar
  const road = document.getElementById("road");
  const clock = () => new Date().toTimeString().slice(0, 5);
  function showTicker() {
    const ticker = tickerOf(road.textContent ?? "", document.querySelectorAll("#houses li").length, clock());
    if (road.dataset.ticker !== ticker) road.dataset.ticker = ticker;
  }
  new MutationObserver(showTicker).observe(road, { childList: true, characterData: true, subtree: true });
  setInterval(showTicker, 30_000);
  showTicker();

  return { showStats };
}
