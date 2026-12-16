// Talks to the same hub the main phone page does, on the same origin, with
// the same paired cookie. Everything the station shows is read here; nothing
// is made up when a read fails, the last good read stays and the top line
// says the hub is out of reach.

export class NotPaired extends Error {}
export class Locked extends Error {}

const REACH_WAIT_MS = 15_000;

async function reach(path, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REACH_WAIT_MS);
  try {
    const response = await fetch(`/api/${path}`, { ...init, signal: controller.signal, credentials: "same-origin", headers: { ...(init.headers ?? {}), ...(document.hidden ? { "x-hub-hidden": "yes" } : {}) } });
    if (response.status === 401) {
      const refusal = await response.json().catch(() => null);
      throw refusal?.locked === true ? new Locked() : new NotPaired();
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

/** GET with no body, POST with one. Answers the parsed reply, or { reason } when the hub said no. */
export async function api(path, body) {
  const response = await reach(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (data === null) return { reason: "The hub answered with nothing." };
  return data;
}

export const houseApi = (project, what = "") => `houses/${encodeURIComponent(project)}${what === "" ? "" : `/${what}`}`;

/** The six-digit code from `hub:phone -- pair`, the same trade the main page makes. */
export async function pairWithCode(code) {
  const answer = await api("pair", { code: code.replace(/\D/g, "") }).catch(() => null);
  return answer?.paired === true ? { paired: true } : { paired: false, reason: answer?.reason ?? "Can't reach the hub." };
}

const EVERY_MS = { houses: 5000, asks: 6000, hall: 9000, whiteboard: 60_000, learning: 90_000, money: 60_000, workshop: 45_000 };

/**
 * Keeps one live picture of the hub and calls `changed(picture)` after every
 * read. Reads pause while the page is hidden. `problem(kind)` hears about
 * "unpaired", "locked" or "offline".
 */
export function startHub({ changed, problem }) {
  const picture = {
    houses: null,
    crewOut: null,
    asks: [],
    approvals: new Map(),
    hall: null,
    whiteboard: null,
    learning: null,
    money: null,
    workshop: null,
    reachedAt: null,
    offline: false,
  };
  const timers = new Map();
  let stopped = false;

  async function read(kind) {
    try {
      if (kind === "houses") {
        const answer = await api("houses");
        if (Array.isArray(answer.houses)) {
          picture.houses = answer.houses;
          picture.crewOut = answer.crewOut ?? null;
          await readApprovals();
        }
      } else if (kind === "asks") {
        const answer = await api("asks");
        if (Array.isArray(answer.asks)) picture.asks = answer.asks;
      } else {
        const answer = await api(kind);
        if (answer.reason === undefined) picture[kind] = answer;
      }
      picture.reachedAt = Date.now();
      picture.offline = false;
    } catch (failure) {
      if (failure instanceof NotPaired) return problem("unpaired");
      if (failure instanceof Locked) return problem("locked");
      picture.offline = true;
      problem("offline");
    }
    changed(picture);
  }

  /** A house that waits on Keani has its own allow/deny asks inside its chat read. */
  async function readApprovals() {
    const waiting = (picture.houses ?? []).filter((house) => house.light === "needs-you").map((house) => house.project);
    for (const project of [...picture.approvals.keys()]) if (!waiting.includes(project)) picture.approvals.delete(project);
    await Promise.all(
      waiting.map(async (project) => {
        const answer = await api(houseApi(project)).catch(() => null);
        if (Array.isArray(answer?.approvals)) picture.approvals.set(project, answer.approvals);
      }),
    );
  }

  function loop(kind) {
    clearTimeout(timers.get(kind));
    if (stopped) return;
    timers.set(
      kind,
      setTimeout(async () => {
        if (!document.hidden) await read(kind);
        loop(kind);
      }, EVERY_MS[kind]),
    );
  }

  async function begin() {
    stopped = false;
    await Promise.all(Object.keys(EVERY_MS).map((kind) => read(kind)));
    for (const kind of Object.keys(EVERY_MS)) loop(kind);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) for (const kind of Object.keys(EVERY_MS)) read(kind);
  });

  return {
    picture,
    begin,
    /** Read one part again now, after Keani acted on it. */
    refresh: (kind) => read(kind),
    stop() {
      stopped = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
