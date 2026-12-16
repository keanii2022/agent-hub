// Who's talking stands on the faint floor above the chat: one clay bust for
// the last one who spoke (or the one you're IMing), or the crew who are
// around, smaller, side by side when the room is quiet. The same element
// lives across redraws so a bust only changes when the speaker does.

import { make } from "./api.js";
import { standeeOf } from "./people.js";

const AROUND_SHOWN = 4;

export function speakerStageOf() {
  const stage = make("div", "speaker");
  stage.setAttribute("aria-hidden", "true");
  const floor = make("span", "speaker-floor");
  const cast = make("div", "speaker-cast");
  stage.append(floor, cast);
  let showing = "";

  /** `who` speaks alone; with nobody speaking, `around` stand together. */
  function show(who, around = []) {
    const people = who ? [who] : around.slice(0, AROUND_SHOWN);
    const key = people.join(",");
    if (key === showing) return;
    showing = key;
    stage.dataset.mode = who ? "one" : people.length > 0 ? "around" : "empty";
    stage.dataset.speaker = who ?? "";
    cast.replaceChildren(
      ...people.map((agent) => {
        const bust = standeeOf(agent);
        bust.classList.add("speaker-bust");
        bust.dataset.agent = agent;
        return bust;
      }),
    );
    // Restart the step-in so a new speaker walks into the light.
    stage.classList.remove("arrive");
    void stage.offsetWidth;
    stage.classList.add("arrive");
  }
  return { element: stage, show };
}
