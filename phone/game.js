// Step 76c: the chat's look and feel. A status strip from the house's stats, a flash on a
// save and a "PUSHED!" moment on a push, the whole-chat pulse while the crew works, the
// code rain in an empty chat and the street's ticker. The pure parts are exported for the
// tests; startGame() wires them to the page and never changes what a control does.

/** Round 1 kept badges here; cleared on load so nothing lingers. */
const OLD_BADGES_KEY = "hub-badges";

const countIn = (words, pattern) => {
  const found = pattern.exec(words);
  return found === null ? null : Number(found[1].replaceAll(",", ""));
};

/**
 * The numbers from chat-look's statusLineOf line. A number the house doesn't report is null.
 * @returns {{ total: number | null, today: number | null, streak: number | null, unpushed: boolean, gitWords: string }}
 */
export function statsOf(line) {
  const fun = line.funWords ?? "";
  return {
    total: countIn(fun, /([\d,]+) saves? total/),
    today: countIn(fun, /(\d+) saves? today/),
    streak: countIn(fun, /(\d+)-day streak/),
    unpushed: /not pushed yet|\d+ to push/.test(line.gitWords ?? ""),
    gitWords: line.gitWords ?? "",
  };
}

/** What happened between two reads of the same house: "pushed" when the push warning clears, else "saved" when saves went up, else null. */
export function momentBetween(before, after) {
  if (before.unpushed && !after.unpushed) return "pushed";
  if (before.total !== null && after.total !== null && after.total > before.total) return "saved";
  return null;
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

/** The street's ticker line from the road's words, how many houses there are and the time. */
export function tickerOf(roadWords, houseCount, time) {
  const words = roadWords.trim() === "" ? "NO SIGNAL" : roadWords.trim().replace(/\s*→$/, "").toUpperCase();
  return [`SYS ${time}`, words, `${houseCount} NODE${houseCount === 1 ? "" : "S"} ONLINE`, "UPLINK STABLE", "GRID HOLDING"].join("  //  ");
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

/** Wires the look to the page. Returns showStats(line) for phone.js's status line; openHouseNow() names the open house. */
export function startGame({ openHouseNow, storage = localStorage }) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const chat = document.getElementById("chat");
  const log = document.getElementById("log");
  const said = document.getElementById("said");
  const status = document.getElementById("status");

  storage.removeItem(OLD_BADGES_KEY);

  // ---- the push moment, flash and shake
  const pops = element("div", "game-pops");
  pops.setAttribute("aria-live", "polite");
  const flash = element("div", "game-flash");
  flash.setAttribute("aria-hidden", "true");
  document.body.append(pops, flash);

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

  // ---- the status strip under the plan line: streak, saves today, the push warning
  const strip = element("div", "stats-strip");
  const streak = element("span", "streak");
  const streakCount = element("span", "");
  streak.append(element("i", "flame"), streakCount);
  const savesToday = element("span", "saves-today");
  const warn = element("span", "push-warn");
  strip.append(streak, savesToday, warn);
  status.append(strip);

  const lastStats = new Map();

  function showStats(line) {
    const house = openHouseNow();
    const stats = statsOf(line);
    streak.hidden = stats.streak === null;
    streakCount.textContent = String(stats.streak ?? "");
    streak.setAttribute("aria-label", `${stats.streak}-day streak`);
    savesToday.hidden = stats.today === null;
    savesToday.textContent = `${stats.today} ${stats.today === 1 ? "save" : "saves"} today`;
    warn.hidden = stats.gitWords === "";
    warn.textContent = stats.gitWords.toUpperCase();
    strip.hidden = streak.hidden && savesToday.hidden && warn.hidden;
    status.dataset.strip = strip.hidden ? "no" : "yes";

    const before = lastStats.get(house);
    lastStats.set(house, stats);
    const moment = before === undefined ? null : momentBetween(before, stats);
    if (moment === "pushed") {
      const each = element("p", "game-pop", "PUSHED!");
      pops.append(each);
      // Timed, not animationend: with reduced motion there is no animation to end.
      setTimeout(() => each.remove(), 1600);
      bigMoment("shake");
    } else if (moment === "saved") bigMoment("flash");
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
