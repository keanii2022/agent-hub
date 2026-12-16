// The crew list, the way a buddy list feels: who's on right now and what
// they're on, who's away and what they last learned. Tap anyone to talk.

import { make, makeSheet } from "./glass.js";
import { avatar } from "./people.js";

/** Who's on: the crew member working each busy project, with that project. */
export function onlineOf(places) {
  const on = new Map();
  for (const place of places) if (place.worker !== null && !on.has(place.worker)) on.set(place.worker, place);
  return on;
}

export function startBuddies(root, { talk, closed }) {
  const sheet = makeSheet(root, { id: "crew", title: "Crew", closed });
  const rows = new Map();
  const onHeading = make("h3", "places-heading", "On now");
  const awayHeading = make("h3", "places-heading", "Away");

  function row(agent) {
    let found = rows.get(agent);
    if (found === undefined) {
      const element = make("button", "buddy");
      element.type = "button";
      element.addEventListener("click", () => talk(found.where));
      const face = make("span", "buddy-face");
      const name = make("span", "buddy-name");
      const words = make("span", "buddy-words");
      const score = make("span", "buddy-score");
      element.append(face, name, words, score);
      found = { element, face, name, words, score, where: { crew: true }, drawn: "" };
      rows.set(agent, found);
    }
    return found;
  }

  function show(picture, places) {
    if (!sheet.isOpen()) return;
    const roster = picture.hall?.roster ?? [];
    const online = onlineOf(places);
    const learning = new Map((picture.learning?.crew ?? []).map((member) => [member.agent, member]));
    const on = [];
    const away = [];
    for (const member of roster) {
      const found = row(member.agent);
      const place = online.get(member.agent);
      const isOn = place !== undefined;
      const learned = learning.get(member.agent);
      const lesson = learned?.entries?.[0];
      const latest = learned?.proof?.latest;
      const face = `${member.name}|${isOn}`;
      if (found.drawn !== face) {
        found.drawn = face;
        found.face.replaceChildren(avatar(member.agent, member.name, { size: 44, online: isOn }));
      }
      found.name.textContent = member.name;
      // The place's line often starts with their own name ("Hexx is on it"); say it from the list's side instead.
      const doing = isOn && place.line.startsWith(`${member.name} is `) ? place.line.slice(member.name.length + 4) : place?.line;
      found.words.textContent = isOn ? `On ${place.project} · ${doing}` : lesson ? `${member.role} · learned ${lesson.topic}` : `${member.role} · away`;
      found.score.textContent = latest ? `${latest.passed}/${latest.total}` : "";
      found.score.hidden = !latest;
      if (latest) found.score.setAttribute("aria-label", `role check ${latest.passed} of ${latest.total}`);
      found.element.dataset.online = isOn ? "yes" : "no";
      found.where = isOn ? { project: place.project } : { crew: true };
      (isOn ? on : away).push(found.element);
    }
    sheet.setTitle("Crew", roster.length === 0 ? "The crew list hasn't come in yet." : `${on.length} on now · ${away.length} away`);
    const parts = [];
    if (on.length > 0) parts.push(onHeading, ...on);
    if (away.length > 0) parts.push(awayHeading, ...away);
    if (parts.some((part, index) => sheet.body.children[index] !== part) || sheet.body.children.length !== parts.length) sheet.body.replaceChildren(...parts);
  }

  return {
    open(picture, places) {
      sheet.open();
      show(picture, places);
    },
    show,
    hide: sheet.hide,
    isOpen: sheet.isOpen,
  };
}
