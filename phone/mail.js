// The mailbox and "who got it / send to…" on the phone (step 73a), the widget's
// mailbox.js and chat.js "send to…" in a phone's size. Letters and the crew come
// from the hub (scripts/hub/phone-mail.ts); the phone only ever names a letter
// by its id, one fixed action, and a crew member from the house's own list.

import { deliveredWords } from "/widget/mailbox.js";

const MAIL_EVERY_MS = 30000;
const OPEN_MAIL_EVERY_MS = 5000;
/** Longer than the widget's 4 s: a thumb needs the time a mouse doesn't. */
const ROUTED_SHOW_MS = 7000;
const MAILBOX_ROWS = [".......", "#######", "##...##", "#.#.#.#", "#..#..#", "#.....#", "#######"];
const CANT_REACH_WORDS = "The phone couldn't reach the hub.";

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, words) {
  const made = make("button", className, words);
  made.type = "button";
  return made;
}

/**
 * Wires the mailbox button on the Hub screen, its sheet, and the "who got it"
 * line in the chat. `api` and the glyph makers are phone.js's own, so pairing,
 * the Mac-asleep note and the pixel look stay one.
 */
export function startMail({ api, pixelGlyph, pixelsOfRows, glyph, colourOf, sounds }) {
  const mailButton = document.getElementById("mailbox");
  const count = make("span", "mail-count");
  count.setAttribute("aria-hidden", "true");

  const sheet = make("div", "confirm mail-sheet");
  sheet.id = "mail-sheet";
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-label", "Mailbox");
  sheet.hidden = true;
  const top = make("div", "mail-top");
  const heading = make("h2", "", "Mail");
  const backButton = button("icon mail-back");
  backButton.replaceChildren(glyph("left"));
  backButton.setAttribute("aria-label", "Back to the letters");
  const closeButton = button("icon");
  closeButton.replaceChildren(glyph("close"));
  closeButton.setAttribute("aria-label", "Close the mailbox");
  top.append(backButton, heading, closeButton);
  const list = make("ul", "mail-list");
  const letterView = make("article", "mail-letter");
  const said = make("p", "said mail-said");
  said.setAttribute("role", "status");
  sheet.append(top, list, letterView, said);
  document.body.append(sheet);

  let letters = [];
  let openId = null;
  let confirming = false;
  /** Pressed here, until the hub's own list shows the bots out or back. */
  const sentHere = new Set();
  let timer = null;

  function botsOut(mailbox) {
    return mailbox.botsOut || sentHere.has(mailbox.id);
  }

  function showCount(unread) {
    const words = unread === 0 ? "Mailbox" : `Mailbox, ${unread} unread`;
    mailButton.replaceChildren(pixelGlyph(pixelsOfRows(MAILBOX_ROWS)), count);
    count.textContent = unread === 0 ? "" : String(Math.min(unread, 9));
    mailButton.setAttribute("aria-label", words);
    mailButton.title = words;
    mailButton.dataset.unread = unread === 0 ? "no" : "yes";
  }

  function rowOf(mailbox) {
    const item = make("li");
    const row = button("mail-row");
    row.dataset.unread = mailbox.unread ? "yes" : "no";
    const name = make("span", "mail-house", mailbox.project);
    const when = make("span", "mail-when", mailbox.letter === null ? "No letter yet" : deliveredWords(mailbox.letter.writtenAt, new Date().toISOString()));
    const gist = make("span", "mail-gist", botsOut(mailbox) ? "The bots are out…" : (mailbox.letter?.what ?? ""));
    row.append(name, when, gist);
    row.setAttribute("aria-label", `${mailbox.project}${mailbox.unread ? ", unread" : ""}: ${when.textContent}`);
    row.addEventListener("click", () => openLetter(mailbox.id));
    item.append(row);
    return item;
  }

  function sectionOf(title, lines, tone) {
    if (lines.length === 0) return [];
    const section = make("section", "mail-section");
    section.dataset.tone = tone;
    const items = make("ul");
    items.append(...lines.map((line) => make("li", "", line)));
    section.append(make("h3", "", title), items);
    return [section];
  }

  function letterNodes(mailbox) {
    const letter = mailbox.letter;
    const head = make("header", "mail-head");
    head.append(make("h3", "mail-house", mailbox.project), make("p", "mail-when", letter === null ? "No letter yet" : deliveredWords(letter.writtenAt, new Date().toISOString())));
    if (letter === null) return [head, make("p", "mail-what", "The crew hasn't written about this house yet.")];
    const nodes = [head];
    if (letter.what) nodes.push(make("p", "mail-what", letter.what));
    nodes.push(
      ...sectionOf("You can", letter.youCan, "grass"),
      ...sectionOf("Can't yet", letter.cantYet, "ember"),
      ...sectionOf("Your turn", letter.waitingOnYou, "lamp"),
      ...sectionOf("Now", letter.now ? [letter.now] : [], "cyan"),
      ...sectionOf("Next", letter.next, "mist"),
      ...sectionOf("Plan notes", letter.planNotes, "ember"),
    );
    if (letter.total > 0) {
      const progress = make("p", "mail-progress");
      const bar = make("span", "mail-bar");
      bar.style.setProperty("--done", `${Math.round((100 * letter.done) / letter.total)}%`);
      bar.append(make("i"));
      progress.append(bar, make("span", "", `${letter.done} of ${letter.total} steps done`));
      nodes.push(progress);
    }
    return nodes;
  }

  function actionNodes(mailbox) {
    if (botsOut(mailbox)) {
      const out = button("mail-send", "The bots are out…");
      out.disabled = true;
      return [out];
    }
    if (!confirming) {
      const send = button("mail-send", "Send the bots");
      send.addEventListener("click", () => {
        confirming = true;
        render();
      });
      return [send];
    }
    const warning = make(
      "p",
      "mail-effect",
      `The bots take ${mailbox.project}'s plan and latest commits to a small Claude model on the Mac, and it writes a fresh letter that replaces this one. It takes a minute or two.`,
    );
    const row = make("div", "row");
    const no = button("no", "Not now");
    no.addEventListener("click", () => {
      confirming = false;
      render();
    });
    const yes = button("yes", "Send them");
    yes.addEventListener("click", () => sendBots(mailbox));
    row.append(no, yes);
    return [warning, row];
  }

  function render() {
    const mailbox = letters.find((each) => each.id === openId) ?? null;
    if (openId !== null && mailbox === null) openId = null;
    backButton.hidden = mailbox === null;
    heading.textContent = mailbox === null ? "Mail" : "Letter";
    list.hidden = mailbox !== null;
    letterView.hidden = mailbox === null;
    if (mailbox === null) {
      list.replaceChildren(...(letters.length === 0 ? [make("li", "mail-empty", "No houses on the street yet.")] : letters.map(rowOf)));
      return;
    }
    letterView.replaceChildren(...letterNodes(mailbox), ...actionNodes(mailbox));
  }

  async function refresh() {
    clearTimeout(timer);
    try {
      const answer = await api("mail");
      if (Array.isArray(answer?.letters)) {
        letters = answer.letters;
        for (const mailbox of letters) if (mailbox.botsOut) sentHere.delete(mailbox.id);
        showCount(letters.filter((each) => each.unread).length);
        if (!sheet.hidden) render();
      }
    } catch {
      // phone.js's own polls say when the Mac or the pairing is gone.
    }
    timer = setTimeout(refresh, sheet.hidden ? MAIL_EVERY_MS : OPEN_MAIL_EVERY_MS);
  }

  async function openLetter(id) {
    openId = id;
    confirming = false;
    said.textContent = "";
    render();
    letterView.scrollTop = 0;
    const mailbox = letters.find((each) => each.id === id);
    if (mailbox?.unread !== true) return;
    const answer = await api("mail/read", { id }).catch(() => null);
    if (answer?.read === true) {
      mailbox.unread = false;
      showCount(letters.filter((each) => each.unread).length);
    }
  }

  async function sendBots(mailbox) {
    confirming = false;
    const answer = await api("mail/act", { id: mailbox.id, action: "send-bots", confirm: true }).catch(() => null);
    if (answer?.sent === true) {
      sentHere.add(mailbox.id);
      sounds.sent();
      said.textContent = "";
    } else said.textContent = answer?.reason ?? CANT_REACH_WORDS;
    render();
    refresh();
  }

  function openSheet() {
    sheet.hidden = false;
    openId = null;
    said.textContent = "";
    render();
    refresh();
    closeButton.focus({ preventScroll: true });
  }

  function closeSheet() {
    sheet.hidden = true;
    openId = null;
    confirming = false;
    mailButton.focus({ preventScroll: true });
  }

  mailButton.addEventListener("click", openSheet);
  closeButton.addEventListener("click", closeSheet);
  backButton.addEventListener("click", () => {
    openId = null;
    confirming = false;
    render();
  });
  showCount(0);
  refresh();

  // ---- who got it, and "send to…"

  const routed = make("div", "routed");
  routed.id = "routed";
  routed.hidden = true;
  const routedName = make("span", "routed-name");
  const elsewhere = button("routed-more", "Send to…");
  elsewhere.prepend(glyph("more"));
  elsewhere.setAttribute("aria-expanded", "false");
  const picker = make("div", "routed-picker");
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "Send to");
  picker.hidden = true;
  routed.append(make("i", "routed-dot"), routedName, elsewhere, picker);
  document.getElementById("approvals").before(routed);
  let routedFor = null;
  let routedTimer = null;

  function hideRouted() {
    clearTimeout(routedTimer);
    routed.hidden = true;
    picker.hidden = true;
    elsewhere.setAttribute("aria-expanded", "false");
    routedFor = null;
  }

  /** After a send: who got it, for a moment, with the house's other crew members to give it to instead. */
  function showSent(project, answering, crew) {
    hideRouted();
    if (!answering?.agent) return;
    routedFor = project;
    routed.style.setProperty("--agent-colour", colourOf(answering.agent));
    routedName.textContent = `Sent to ${answering.display}`;
    const others = (Array.isArray(crew) ? crew : []).filter((member) => member.agent !== answering.agent);
    elsewhere.hidden = others.length === 0;
    picker.replaceChildren(
      ...others.map((member) => {
        const choice = button("", member.display);
        choice.style.setProperty("--agent-colour", colourOf(member.agent));
        choice.addEventListener("click", () => sendTo(member, crew));
        return choice;
      }),
    );
    routed.hidden = false;
    routedTimer = setTimeout(hideRouted, ROUTED_SHOW_MS);
  }

  async function sendTo(member, crew) {
    const project = routedFor;
    if (project === null) return;
    hideRouted();
    routedName.textContent = `Giving it to ${member.display}…`;
    routed.hidden = false;
    const outcome = await api("send-to", { project, agent: member.agent }).catch(() => null);
    if (outcome?.sent === true) {
      sounds.sent();
      showSent(project, outcome.answering, crew);
      return;
    }
    routedName.textContent = outcome?.reason ?? CANT_REACH_WORDS;
    routedTimer = setTimeout(hideRouted, ROUTED_SHOW_MS);
  }

  elsewhere.addEventListener("click", () => {
    picker.hidden = !picker.hidden;
    elsewhere.setAttribute("aria-expanded", String(!picker.hidden));
    clearTimeout(routedTimer);
    if (picker.hidden) routedTimer = setTimeout(hideRouted, ROUTED_SHOW_MS);
  });

  return { showSent, hideRouted };
}
