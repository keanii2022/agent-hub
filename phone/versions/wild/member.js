// Tap anyone at the table: their own card. What they're on now, anything
// they're waiting on Keani for, what they studied and where it paid off, and
// the notes of Keani's they turned into rules.

import { button, make } from "./api.js";
import { faceOf, nameOf, ROLES } from "./faces.js";
import { checksOf, notesOf, studiedOf } from "./turns.js";

export function startMemberSheet() {
  const sheet = make("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "member-name");
  const panel = make("div", "sheet-panel");
  sheet.append(panel);
  document.body.append(sheet);
  let opener = null;

  function close() {
    sheet.hidden = true;
    opener?.focus();
  }
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) close();
  });
  document.addEventListener("keydown", (event) => {
    if (!sheet.hidden && event.key === "Escape") close();
  });

  return {
    open(agent, ctx) {
      opener = document.activeElement;
      const top = make("header", "member-top");
      const who = make("div", "who");
      const name = make("h2", "", nameOf(agent));
      name.id = "member-name";
      who.append(name, make("span", "", ROLES[agent] ?? "crew"));
      top.append(faceOf(agent, 64), who, button("quiet close", "Close", close));
      const rows = [top];

      const on = ctx.state.houses.filter((house) => house.answering?.agent === agent);
      rows.push(make("p", "label", "Right now"));
      rows.push(make("p", "on", on.length === 0 ? "Not on a job." : on.map((house) => `On ${house.project}${house.working ? `: ${house.working}` : ""}`).join(" · ")));

      const hands = ctx.callers.filter((caller) => caller.from === agent);
      for (const caller of hands) {
        rows.push(
          button("hand-row", `Waiting on you: ${caller.title}`, () => {
            close();
            ctx.openTurn(caller.key);
          }),
        );
      }

      const board = (ctx.state.whiteboard?.crew ?? []).find((member) => member.agent === agent);
      if (board !== undefined) rows.push(make("p", "label", "School"), studiedOf(board, ctx));

      const learning = (ctx.state.learning?.crew ?? []).find((member) => member.agent === agent);
      if (learning !== undefined && learning.entries.length > 0) {
        rows.push(make("p", "label", "Their log"));
        const log = make("ul", "log");
        for (const entry of learning.entries.slice(0, 5)) {
          const item = make("li");
          item.append(make("b", "", entry.topic || "Lesson"), make("span", "", entry.summary || entry.text.split("\n").slice(1).join(" ").slice(0, 160)), make("span", "when", entry.date));
          log.append(item);
        }
        rows.push(log);
      }
      if (learning?.proof?.latest) rows.push(make("p", "label", "Role check"), checksOf([learning]));
      if (learning?.proof?.notes?.length > 0) rows.push(make("p", "label", "Your notes to them"), notesOf(learning.proof.notes));
      if (board === undefined && learning === undefined) rows.push(make("p", "aside", "Nothing in their school log yet."));

      panel.replaceChildren(...rows);
      sheet.hidden = false;
      panel.scrollTop = 0;
      panel.querySelector(".close")?.focus();
    },
  };
}
