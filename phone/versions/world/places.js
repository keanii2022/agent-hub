// Places: every project as a room with its light on or off, the money crew's
// lanes, and how the hub itself is doing. Tap a room to talk to its crew.

import { make, makeSheet } from "./glass.js";

const STATE_WORDS = { working: "Working", "needs-you": "Needs you", idle: "Resting", dark: "No signal" };

function money(amount) {
  if (amount === null || amount === undefined) return "";
  return `${amount < 0 ? "-" : ""}$${Math.abs(amount).toLocaleString()}`;
}

export function startPlaces(root, { talk, closed }) {
  const sheet = makeSheet(root, { id: "places", title: "Places", closed });
  const rows = new Map();

  function section(key, words) {
    let found = rows.get(`section:${key}`);
    if (found === undefined) {
      found = make("section", "places-section");
      found.append(make("h3", "places-heading", words), make("div", "places-rows"));
      rows.set(`section:${key}`, found);
    }
    return found;
  }

  function row(key, onTap) {
    let found = rows.get(key);
    if (found === undefined) {
      const element = make(onTap === null ? "div" : "button", "place");
      if (onTap !== null) {
        element.type = "button";
        element.addEventListener("click", onTap);
      }
      const name = make("span", "place-name");
      const words = make("span", "place-words");
      const state = make("span", "place-state");
      element.append(name, words, state);
      found = { element, name, words, state };
      rows.set(key, found);
    }
    return found;
  }

  function show(picture, places) {
    if (!sheet.isOpen()) return;
    const waiting = places.filter((place) => place.light === "needs-you").length;
    const working = places.filter((place) => place.light === "working").length;
    sheet.setTitle("Places", [`${places.length} ${places.length === 1 ? "project" : "projects"}`, working > 0 ? `${working} working` : "", waiting > 0 ? `${waiting} need you` : ""].filter(Boolean).join(" · "));
    const parts = [];

    const projects = section("projects", "Projects");
    const projectRows = places.map((place) => {
      const found = row(`place:${place.project}`, () => talk({ project: place.project }));
      found.element.dataset.light = place.light;
      found.name.textContent = place.project;
      found.words.textContent = place.line;
      found.state.textContent = STATE_WORDS[place.light] ?? "";
      found.element.setAttribute("aria-label", `${place.project}: ${place.line}. Talk to its crew`);
      return found.element;
    });
    const everyone = row("place:everyone", () => talk({ crew: true }));
    everyone.element.dataset.light = picture.hall?.answering ? "working" : "idle";
    everyone.name.textContent = "Everyone";
    everyone.words.textContent = picture.hall?.answering ? "The crew is talking" : "The whole crew, one talk";
    everyone.state.textContent = picture.hall?.answering ? "Talking" : "";
    everyone.element.setAttribute("aria-label", "Everyone: talk to the whole crew at once");
    projects.lastChild.replaceChildren(...projectRows, everyone.element);
    parts.push(projects);

    const lanes = picture.money?.lanes ?? [];
    if (lanes.length > 0 || picture.money === null) {
      const moneySection = section("money", "Money");
      const laneRows = lanes.map((lane) => {
        const found = row(`lane:${lane.name}`, null);
        found.element.dataset.light = lane.yours > 0 ? "needs-you" : "idle";
        found.name.textContent = lane.name;
        const next = lane.next === null ? "" : `next: ${lane.next.who} ${lane.next.what}`;
        const yours = lane.yours > 0 ? `${lane.yours} for you` : "";
        found.words.textContent = [next, yours].filter(Boolean).join(" · ") || "Nothing moving yet";
        found.state.textContent = lane.profit === null ? String(lane.status ?? "") : `${money(lane.profit)}`;
        return found.element;
      });
      if (laneRows.length === 0) laneRows.push(make("p", "places-empty", "Can't read the money crew yet."));
      moneySection.lastChild.replaceChildren(...laneRows);
      parts.push(moneySection);
    }

    const hubSection = section("hub", "The hub");
    const faults = picture.workshop?.items ?? [];
    const hub = row("hub", null);
    hub.element.dataset.light = faults.length === 0 ? "working" : "needs-you";
    hub.name.textContent = faults.length === 0 ? "Running smooth" : `${faults.length} ${faults.length === 1 ? "hiccup" : "hiccups"}`;
    hub.words.textContent = picture.workshop === null ? "Can't read it yet." : faults.length === 0 ? "Nothing failing right now." : faults.map((fault) => fault.title).slice(0, 3).join(" · ");
    hub.state.textContent = "";
    hubSection.lastChild.replaceChildren(hub.element);
    parts.push(hubSection);

    if (parts.some((part, index) => sheet.body.children[index] !== part)) sheet.body.replaceChildren(...parts);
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
