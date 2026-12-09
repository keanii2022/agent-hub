// The desk inside the floating widget: what the web desk's "Waiting for you"
// shows, in its order and words, over the island. A decision is carried by
// `npm run hub:decide`, the same decision writer the web desk uses; nothing is
// decided or refused here that the hub wouldn't refuse itself. Plain
// JavaScript, loaded by float.js next to it.

const LOOK_ID = "agent-hub-desk-look";
const HUB_IS_SILENT = "The desk can't reach the hub right now. It keeps trying.";
const LOOKING = "Looking at what is on the desk.";
const NOTHING_WAITING = "Nothing is waiting for you.";
// The request has had its one answer (H6), so its buttons don't come back, even while it still waits.
const ANSWERED_OUTCOMES = ["accepted", "refused_by_project", "no_answer", "already_decided"];

function lookOf(palette) {
  return `
.agent-hub-spot {
  position: absolute;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}
.agent-hub-spot:focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 1px; }
.agent-hub-desk {
  position: absolute;
  inset: 0;
  overflow-y: auto;
  padding: 14px 16px 20px;
  border-radius: 6px;
  background: ${palette.ink};
  color: ${palette.cream};
  font-family: system-ui, sans-serif;
  font-size: 13px;
  line-height: 1.45;
  text-align: left;
}
.agent-hub-desk[hidden] { display: none; }
.agent-hub-desk *, .agent-hub-desk *::before, .agent-hub-desk *::after { box-sizing: border-box; }
.agent-hub-desk :focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 2px; border-radius: 2px; }
.agent-hub-desk h1:focus, .agent-hub-desk-said:focus { outline: none; }
.agent-hub-desk-top { display: flex; align-items: baseline; gap: 8px; color: ${palette.mist}; font-size: 12px; }
.agent-hub-desk-top p { margin: 0; }
.agent-hub-desk-back { padding: 0; border: none; background: none; color: ${palette.lamp}; font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.agent-hub-desk kbd, .agent-hub-desk-tag { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 10px; letter-spacing: 0.06em; }
.agent-hub-desk kbd { padding: 0 5px; border: 1px solid ${palette.stone}; border-bottom-width: 2px; border-radius: 3px; background: ${palette.night}; color: ${palette.cream}; }
.agent-hub-desk h1 { margin: 8px 0 2px; font-size: 22px; line-height: 1.2; }
.agent-hub-desk h2 { margin: 14px 0 4px; padding-bottom: 6px; border-bottom: 2px solid ${palette.plum}; font-size: 16px; color: ${palette.peach}; }
.agent-hub-desk-lead { margin: 0; color: ${palette.cloud}; }
.agent-hub-desk-count { color: ${palette.mist}; font-weight: 400; }
.agent-hub-desk-hint { margin: 6px 0 10px; color: ${palette.mist}; font-size: 12px; }
.agent-hub-desk-note { margin: 8px 0; padding: 6px 10px; border-left: 4px solid ${palette.mauve}; background: ${palette.night}; color: ${palette.cloud}; }
.agent-hub-desk-note-trouble { border-left-color: ${palette.sunset}; }
.agent-hub-desk-empty { margin: 10px 0; padding: 14px 10px; border: 1px dashed ${palette.stone}; border-radius: 6px; color: ${palette.cloud}; text-align: center; }
.agent-hub-desk-said { margin: 8px 0; padding: 6px 10px; border-left: 4px solid ${palette.lamp}; background: ${palette.night}; }
.agent-hub-desk-said:empty { margin: 0; padding: 0; border: 0; }
.agent-hub-desk-items { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.agent-hub-desk-item { padding: 10px 12px; border: 1px solid ${palette.dusk}; border-left: 4px solid ${palette.mauve}; border-radius: 6px; background: ${palette.night}; }
.agent-hub-desk-item-urgent { border-left-color: ${palette.sunset}; }
.agent-hub-desk-tags { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 6px; }
.agent-hub-desk-tag { display: inline-block; padding: 0 6px; border: 1px solid ${palette.stone}; border-radius: 3px; color: ${palette.cloud}; white-space: nowrap; }
.agent-hub-desk-tag-urgent { border-color: ${palette.sunset}; background: ${palette.sunset}; color: ${palette.ink}; font-weight: 700; }
.agent-hub-desk-tag-decision { border-color: ${palette.lamp}; color: ${palette.lamp}; }
.agent-hub-desk-tag-result { border-color: ${palette.cyan}; color: ${palette.cyan}; }
.agent-hub-desk-tag-demo { border-style: dashed; }
.agent-hub-desk-item h3 { margin: 0 0 6px; font-size: 14px; line-height: 1.35; }
.agent-hub-desk-facts { display: flex; flex-wrap: wrap; gap: 2px 18px; margin: 0; }
.agent-hub-desk-facts div { display: flex; gap: 6px; }
.agent-hub-desk-facts dt { color: ${palette.mist}; }
.agent-hub-desk-facts dd { margin: 0; }
.agent-hub-desk-reference { margin: 6px 0 0; color: ${palette.mist}; font-size: 11px; }
.agent-hub-desk-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; padding-top: 8px; border-top: 1px solid ${palette.dusk}; }
.agent-hub-desk-actions:empty { display: none; }
.agent-hub-desk-button { min-height: 28px; padding: 3px 12px; border: 1px solid ${palette.stone}; border-radius: 4px; background: ${palette.night}; color: ${palette.cream}; font: inherit; cursor: pointer; }
.agent-hub-desk-button:hover { border-color: ${palette.lamp}; }
.agent-hub-desk-button-main { border-color: ${palette.lamp}; color: ${palette.lamp}; font-weight: 600; }
.agent-hub-desk-button[aria-disabled="true"] { opacity: 0.55; cursor: progress; }
.agent-hub-desk-answered { margin: 0; color: ${palette.cloud}; }
.agent-hub-desk-note-form { display: grid; gap: 6px; width: 100%; }
.agent-hub-desk-note-form label { color: ${palette.mist}; font-size: 12px; }
.agent-hub-desk-note-form textarea { width: 100%; padding: 6px 8px; border: 1px solid ${palette.stone}; border-radius: 4px; background: ${palette.ink}; color: ${palette.cream}; font: inherit; resize: vertical; }
.agent-hub-desk-note-form textarea[aria-invalid="true"] { border-color: ${palette.sunset}; }
.agent-hub-desk-note-problem { margin: 0; color: ${palette.peach}; font-size: 12px; }
.agent-hub-desk-buttons { display: flex; flex-wrap: wrap; gap: 6px; }
`;
}

function shellQuoted(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The whole shell command for one decision: the widget's decide command, then what the button sent as its one argument. */
export function decideCommandFor(decideCommand, request) {
  return `${decideCommand} ${shellQuoted(JSON.stringify(request))}`;
}

/** The decision outcome the command printed, or null when it printed something else. */
export function outcomeFromCommand(output) {
  const lastLine = String(output ?? "").trim().split("\n").pop() ?? "";
  try {
    const outcome = JSON.parse(lastLine);
    return typeof outcome?.outcome === "string" && typeof outcome.words === "string" ? outcome : null;
  } catch {
    return null;
  }
}

function make(page, tag, attributes = {}, children = []) {
  const made = page.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === "text") made.textContent = value;
    else if (name === "className") made.className = value;
    else made.setAttribute(name, value === true ? "" : String(value));
  }
  made.append(...children.filter(Boolean));
  return made;
}

/**
 * Builds the desk inside `stage` (hidden until opened) and returns its controls.
 * `onOpen` runs each time the owner opens it.
 */
export function startDesk(stage, village, { onOpen }) {
  const page = stage.ownerDocument;
  const { desk: waiting, decisions } = village;
  if (!page.getElementById(LOOK_ID)) {
    page.head.append(make(page, "style", { id: LOOK_ID, text: lookOf(village.engine.palette) }));
  }

  const state = { news: "loading", door: null, answered: new Map(), noteFor: null, busy: false, opener: null };

  const back = make(page, "button", { type: "button", className: "agent-hub-desk-back", text: "Back to the village" });
  const heading = make(page, "h1", { tabindex: -1, text: "Your desk" });
  const demoNote = make(page, "div");
  const count = make(page, "span", { className: "agent-hub-desk-count" });
  const said = make(page, "p", {
    className: "agent-hub-desk-said",
    tabindex: -1,
    role: "status",
    "aria-live": "polite",
    "data-desk-said": true,
  });
  const body = make(page, "div");
  const panel = make(page, "section", { className: "agent-hub-desk", "aria-label": "Your desk", hidden: true }, [
    make(page, "div", { className: "agent-hub-desk-top" }, [back, make(page, "p", {}, [page.createTextNode("or press "), make(page, "kbd", { text: "Esc" })])]),
    heading,
    make(page, "p", { className: "agent-hub-desk-lead", text: "Everything your agents are waiting on you for." }),
    demoNote,
    make(page, "h2", {}, [page.createTextNode("Waiting for you"), count]),
    said,
    body,
  ]);
  stage.append(panel);

  function close() {
    panel.hidden = true;
    state.noteFor = null;
    said.textContent = "";
    state.opener?.focus();
  }

  back.addEventListener("click", close);
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (state.noteFor !== null) {
      state.noteFor = null;
      render();
    } else {
      close();
    }
  });

  async function answer(item, choice, note) {
    if (state.busy) return;
    state.busy = true;
    for (const button of body.querySelectorAll("button")) button.setAttribute("aria-disabled", "true");
    said.textContent = "";
    const request = { project: item.project, lineId: item.lineId, choice: choice.id, ...(note !== undefined && { note }) };
    let words = decisions.DESK_COULD_NOT_REACH_THE_HUB;
    try {
      if (state.door === null) throw new Error("This widget can't run commands.");
      const outcome = outcomeFromCommand(await state.door.run(decideCommandFor(state.door.decideCommand, request)));
      if (outcome !== null) {
        words = outcome.words;
        if (ANSWERED_OUTCOMES.includes(outcome.outcome)) state.answered.set(item.key, outcome.words);
      }
    } catch {
      // The command didn't run to its end, so the desk can't tell; the next refresh shows what the record holds.
    }
    state.busy = false;
    state.noteFor = null;
    render();
    said.textContent = words;
    said.focus();
  }

  function noteForm(item, choice, describedBy) {
    const noteId = `agent-hub-desk-note-${item.key}`;
    const problemId = `${noteId}-problem`;
    const field = make(page, "textarea", {
      id: noteId,
      rows: 3,
      maxlength: decisions.NOTE_MAX_LENGTH,
      "aria-required": "true",
      "aria-describedby": describedBy,
    });
    const problem = make(page, "p", { id: problemId, className: "agent-hub-desk-note-problem", hidden: true });
    const form = make(page, "form", { className: "agent-hub-desk-note-form", novalidate: true }, [
      make(page, "label", { for: noteId, text: decisions.noteFieldLabel(choice.id) }),
      field,
      problem,
      make(page, "div", { className: "agent-hub-desk-buttons" }, [
        make(page, "button", {
          type: "submit",
          className: "agent-hub-desk-button agent-hub-desk-button-main",
          "aria-describedby": describedBy,
          text: `${choice.label} with this note`,
        }),
        make(page, "button", { type: "button", className: "agent-hub-desk-button", text: "Cancel", "data-cancel": true }),
      ]),
    ]);
    field.addEventListener("input", () => {
      problem.hidden = true;
      field.removeAttribute("aria-invalid");
      field.setAttribute("aria-describedby", describedBy);
    });
    form.querySelector("[data-cancel]").addEventListener("click", () => {
      state.noteFor = null;
      render();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (state.busy) return;
      if (field.value.trim() === "") {
        // H7: refused here, before any command runs. The hub checks again.
        problem.textContent = decisions.noteNeededWords(choice.label);
        problem.hidden = false;
        field.setAttribute("aria-invalid", "true");
        field.setAttribute("aria-describedby", `${problemId} ${describedBy}`);
        field.focus();
        return;
      }
      void answer(item, choice, field.value);
    });
    return { form, field };
  }

  // An older hub's answer doesn't say which projects can be answered; then the hub's own refusal is the word.
  function canAnswerHere(item) {
    const answerable = item.line.demo ? state.news.canAnswer : state.news.canAnswerReal;
    return !Array.isArray(answerable) || answerable.includes(item.project);
  }

  function actionsFor(item, describedBy) {
    if (item.kind !== "decision") return [];
    const answered = state.answered.get(item.key);
    if (answered !== undefined) return [make(page, "p", { className: "agent-hub-desk-answered", text: answered })];
    if (!canAnswerHere(item)) return [make(page, "p", { className: "agent-hub-desk-answered", text: decisions.NO_DOOR_NOTE })];
    const choices = item.line.choices ?? [];
    const noteChoice = state.noteFor?.key === item.key ? choices.find((choice) => choice.id === state.noteFor.choiceId) : undefined;
    if (noteChoice !== undefined) return [noteForm(item, noteChoice, describedBy).form];

    return [
      make(
        page,
        "span",
        { className: "agent-hub-desk-buttons" },
        choices.map((choice) => {
          // A choice that needs a note asks for it first (H7); every other choice is sent as it is.
          const asksForNote = village.choiceNeedsNote(item.line, choice.id);
          const button = make(page, "button", {
            type: "button",
            className: asksForNote ? "agent-hub-desk-button" : "agent-hub-desk-button agent-hub-desk-button-main",
            "aria-describedby": describedBy,
            text: choice.label,
          });
          button.addEventListener("click", () => {
            if (state.busy) return;
            if (!asksForNote) return void answer(item, choice);
            state.noteFor = { key: item.key, choiceId: choice.id };
            render();
            body.querySelector("textarea")?.focus();
          });
          return button;
        }),
      ),
    ];
  }

  function card(item, index) {
    const headingId = `agent-hub-desk-item-${index}`;
    const choices = waiting.choicesInWords(item.line.choices);
    const fact = (term, detail) => make(page, "div", {}, [make(page, "dt", { text: term }), make(page, "dd", { text: detail })]);
    return make(page, "li", {}, [
      make(
        page,
        "article",
        {
          className: item.isUrgent ? "agent-hub-desk-item agent-hub-desk-item-urgent" : "agent-hub-desk-item",
          "aria-labelledby": headingId,
          "data-desk-item": item.key,
        },
        [
          make(page, "p", { className: "agent-hub-desk-tags" }, [
            item.isUrgent && make(page, "span", { className: "agent-hub-desk-tag agent-hub-desk-tag-urgent", text: "URGENT" }),
            make(page, "span", { className: `agent-hub-desk-tag agent-hub-desk-tag-${item.kind}`, text: waiting.kindInWords(item.kind) }),
            item.isDemo && make(page, "span", { className: "agent-hub-desk-tag agent-hub-desk-tag-demo", text: "DEMO" }),
          ]),
          make(page, "h3", { id: headingId, text: item.line.what }),
          make(page, "dl", { className: "agent-hub-desk-facts" }, [
            fact("From", `${item.line.agent} at ${item.project}`),
            fact("Waiting", waiting.waitedInWords(item.waitedMs)),
            choices !== "" && fact("You can answer", choices),
          ]),
          make(page, "p", { className: "agent-hub-desk-reference", text: `Request ${item.line.request}` }),
          make(page, "div", { className: "agent-hub-desk-actions" }, actionsFor(item, headingId)),
        ],
      ),
    ]);
  }

  function render() {
    const { news } = state;
    if (typeof news === "string") {
      count.textContent = "";
      demoNote.replaceChildren();
      body.replaceChildren(make(page, "p", { className: "agent-hub-desk-empty", role: "status", text: news === "loading" ? LOOKING : HUB_IS_SILENT }));
      return;
    }
    const items = waiting.deskItemsFrom(news);
    count.textContent = ` (${items.length})`;
    demoNote.replaceChildren(
      ...(items.some((item) => item.isDemo)
        ? [
            make(page, "p", { className: "agent-hub-desk-note" }, [
              make(page, "span", { className: "agent-hub-desk-tag agent-hub-desk-tag-demo", text: "DEMO" }),
              page.createTextNode(" marks a scripted example. It is not real activity."),
            ]),
          ]
        : []),
    );
    const noNews = waiting
      .housesWithNoNews(news)
      .map((house) => make(page, "p", { className: "agent-hub-desk-note agent-hub-desk-note-trouble", "data-no-news-from": house.project, text: house.note }));
    body.replaceChildren(
      ...noNews,
      ...(items.length === 0
        ? [make(page, "p", { className: "agent-hub-desk-empty", text: NOTHING_WAITING })]
        : [
            make(page, "p", { className: "agent-hub-desk-hint", text: waiting.DESK_ORDER_IN_WORDS }),
            make(page, "ul", { className: "agent-hub-desk-items" }, items.map(card)),
          ]),
    );
  }

  return {
    get isOpen() {
      return !panel.hidden;
    },
    open(opener) {
      state.opener = opener;
      if (panel.hidden) onOpen();
      panel.hidden = false;
      render();
      heading.focus();
    },
    /** The latest news and the way to run a decision. A half-written note or an answer on its way is never wiped. */
    show(news, door) {
      state.news = news;
      state.door = door ?? null;
      if (!panel.hidden && state.noteFor === null && !state.busy) render();
    },
  };
}
