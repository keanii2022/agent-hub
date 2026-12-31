// The + beside every crew chat's reply box (step 193): pick a video or a picture, see it land, and it
// goes with the next message. What was picked is kept per room, so a poll's redraw never drops it.
import { button, make } from "../home/api.js";

const BYTES_AT_MOST = 200 * 1024 * 1024;
const TOO_BIG = "That's too big: 200 MB at most. Try a shorter one.";
const UNREACHABLE = "Couldn't reach the hub.";

/** What each room is holding: `sending` with how much went over, `ready` with what the hub made of it, or `failed` with why. */
const held = new Map();
/** Redraws the reply box a room is showing now. */
const painters = new Map();

const clockWordsOf = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** The small picture in a chat line or above the reply box, with its length when it's a video. */
export function attachedPictureOf(attached) {
  const holder = make("span", "attached");
  const picture = make("img", "attached-picture");
  picture.src = `/api/chat-media/${encodeURIComponent(attached.id)}.jpg`;
  picture.alt = attached.kind === "video" ? "The video you added" : "The picture you added";
  holder.append(picture);
  if (attached.kind === "video" && Number.isFinite(attached.seconds)) holder.append(make("span", "attached-length", `▶ ${clockWordsOf(attached.seconds)}`));
  return holder;
}

function paint(room) {
  painters.get(room)?.();
}

function hold(room, now) {
  if (now === null) held.delete(room);
  else held.set(room, now);
  paint(room);
}

/** The file as it is; fetch can't say how much has gone over, and a video takes a while. */
function sendOver(room, file) {
  const request = new XMLHttpRequest();
  const mine = { state: "sending", percent: 0, request };
  hold(room, mine);
  const still = () => held.get(room) === mine;
  request.upload.addEventListener("progress", (event) => {
    if (!still() || !event.lengthComputable) return;
    mine.percent = Math.floor((event.loaded / event.total) * 100);
    paint(room);
  });
  request.upload.addEventListener("load", () => {
    if (!still()) return;
    mine.percent = 100;
    paint(room);
  });
  request.addEventListener("load", () => {
    if (!still()) return;
    const { attached, reason } = request.response ?? {};
    hold(room, attached === undefined ? { state: "failed", reason: reason ?? "That didn't go through. Try it again." } : { state: "ready", attached });
  });
  request.addEventListener("error", () => still() && hold(room, { state: "failed", reason: UNREACHABLE }));
  request.open("POST", "/api/chat-media/add");
  request.responseType = "json";
  request.setRequestHeader("content-type", "application/octet-stream");
  request.send(file);
}

function wordsOf(now) {
  if (now.state === "failed") return now.reason;
  if (now.state === "sending") return now.percent < 100 ? `Sending it over… ${now.percent}%` : "Getting it ready…";
  return now.attached.kind === "video" ? "They'll see it, but can't hear it." : "They'll see this one.";
}

function chipOf(room) {
  const now = held.get(room);
  if (now === undefined) return [];
  const off = button("attach-off", "✕", () => {
    now.request?.abort();
    hold(room, null);
  }, "Take it off");
  return [...(now.state === "ready" ? [attachedPictureOf(now.attached)] : []), make("span", "attach-words", wordsOf(now)), off];
}

/** The + and what it's holding, for one room's reply box. `onSettled` runs once a send is over, so a "still sending" line goes away. */
export function attachFor(room, onSettled) {
  const chip = make("div", "attach-chip");
  chip.setAttribute("role", "status");
  const draw = () => {
    chip.replaceChildren(...chipOf(room));
    chip.hidden = !held.has(room);
    chip.dataset.state = held.get(room)?.state ?? "";
  };
  painters.set(room, () => {
    draw();
    if (held.get(room)?.state !== "sending") onSettled();
  });
  draw();
  const add = button("say-add", "+", () => {
    const file = make("input");
    file.type = "file";
    // No HEIC here: an iPhone then hands over a JPEG by itself.
    file.accept = "video/*,image/jpeg,image/png";
    file.addEventListener("change", () => {
      const chosen = file.files[0];
      if (chosen === undefined) return;
      held.get(room)?.request?.abort();
      if (chosen.size > BYTES_AT_MOST) hold(room, { state: "failed", reason: TOO_BIG });
      else sendOver(room, chosen);
    });
    file.click();
  }, "Add a video or picture");
  return {
    add,
    chip,
    /** What goes with the next message, or why it can't go yet. */
    ready() {
      const now = held.get(room);
      if (now === undefined || now.state === "failed") return {};
      return now.state === "sending" ? { wait: "Still sending it over. One moment." } : { attached: now.attached };
    },
    clear: () => hold(room, null),
  };
}
