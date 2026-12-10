// The ask dialog inside the floating widget (step 51): the web plaza's RPG
// dialog and letter, built in plain JavaScript with the same look, words and
// stamps (lib/village/asks). A decision is carried by `npm run hub:decide`,
// the same decision writer the web plaza uses; the hub refuses a second
// decision on its own (H6). Loaded by float.js next to it.

const LOOK_ID = "agent-hub-ask-look";
// The web plaza's dialog is sized for its village at twice the pixels. The
// widget lays it out at that size and shrinks it to its own picture, so the
// two dialogs match to the pixel.
const WEB_SCALE = 2;

const WIDGET_LOOK = `
.agent-hub-ask { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: none; }
.agent-hub-ask .ask-box, .agent-hub-ask .ask-letter { text-align: left; }
`;

function shellQuoted(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The whole shell command for one decision: the widget's decide command, then what the stamp sent as its one argument. */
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
 * Builds the dialog layer inside `stage` (empty until an asker is picked) and
 * returns its controls. `onAnswered(key)` runs the moment an ask has its one
 * decision on record, so its "!" can clear at once; `onClose()` runs when the
 * dialog closes, for the island to put the focus back.
 */
export function startAsks(stage, village, { onAnswered, onClose }) {
  const page = stage.ownerDocument;
  const { engine, asks, decisions } = village;
  if (!page.getElementById(LOOK_ID)) {
    page.head.append(make(page, "style", { id: LOOK_ID, text: asks.askCss + WIDGET_LOOK }));
  }
  const layer = make(page, "div", { className: "agent-hub-ask" });
  const webWidth = engine.SCREEN_WIDTH * WEB_SCALE;
  layer.style.width = `${webWidth}px`;
  layer.style.height = `${engine.SCREEN_HEIGHT * WEB_SCALE}px`;
  stage.append(layer);
  const fitToStage = () => {
    layer.style.transform = `scale(${stage.offsetWidth / webWidth})`;
  };

  const state = { news: "loading", door: null, talking: null };

  function pixelPicture(width, height, scale, paint) {
    const canvas = make(page, "canvas", { width, height, "aria-hidden": "true" });
    canvas.style.cssText = `width: ${width * scale}px; height: ${height * scale}px; image-rendering: pixelated; display: block;`;
    const surface = engine.createSurface(width, height);
    paint(surface);
    canvas.getContext("2d")?.putImageData(new ImageData(surface.pixels, width, height), 0, 0);
    return canvas;
  }

  // A letter the sign font doesn't have would show as a hollow box, so such words are written in ordinary type.
  function pixelText(text, colour, scale) {
    if (![...text].every((letter) => engine.hasGlyph(letter))) return make(page, "span", { className: "ask-plain-type", text });
    const size = engine.measureText(text);
    return make(page, "span", { className: "ask-pixel-text" }, [
      pixelPicture(Math.max(1, size.width), size.height, scale, (surface) => engine.drawText(surface, text, 0, 0, colour)),
      make(page, "span", { className: "ask-off-screen", text }),
    ]);
  }

  function stampButton({ words, choiceLabel, role, isBusy, onPress }) {
    const look = asks.STAMP_LOOK[role ?? "plain"];
    const sameWords = choiceLabel === undefined || choiceLabel.toUpperCase() === words;
    const button = make(
      page,
      "button",
      {
        type: "button",
        className: "ask-stamp",
        "data-stamp": role ?? "plain",
        "aria-label": sameWords ? undefined : `${words}: ${choiceLabel}`,
        "aria-disabled": String(isBusy),
      },
      [pixelText(words, "cream", 3)],
    );
    button.style.background = engine.palette[look.face];
    button.style.boxShadow = `0 5px 0 ${engine.palette[look.edge]}`;
    button.addEventListener("click", () => {
      if (!isBusy) onPress();
    });
    return button;
  }

  /** Tab and Shift+Tab go round the open dialog's own controls, never out to the village behind it. */
  function keepFocusInside(event) {
    if (event.key !== "Tab") return;
    const inside = [...event.currentTarget.querySelectorAll(asks.ASK_FOCUSABLE)];
    if (inside.length === 0) return;
    const first = inside[0];
    const last = inside[inside.length - 1];
    if (event.shiftKey && page.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && page.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // An older hub's answer doesn't say which projects can be answered; then the hub's own refusal is the word.
  function canAnswer(ask) {
    const answerable = typeof state.news === "string" ? undefined : state.news.canAnswer;
    return !Array.isArray(answerable) || answerable.includes(ask.project);
  }

  async function press(stamp, note) {
    const talking = state.talking;
    if (talking === null || talking.busy) return;
    if (stamp.needsNote && note === undefined) {
      talking.noteFor = stamp;
      talking.note = "";
      talking.problem = null;
      return render("stamp");
    }
    talking.busy = true;
    for (const stamp of layer.querySelectorAll(".ask-stamp")) stamp.setAttribute("aria-disabled", "true");
    const { ask } = talking;
    const request = { project: ask.project, lineId: ask.lineId, choice: stamp.choice.id, ...(note !== undefined && { note }) };
    let outcome = "unreachable";
    try {
      if (state.door === null) throw new Error("This widget can't run commands.");
      outcome = outcomeFromCommand(await state.door.run(decideCommandFor(state.door.decideCommand, request))) ?? "unreachable";
    } catch {
      // The command didn't run to its end, so nothing here can tell; the next refresh shows what the record holds.
    }
    if (asks.answerIsOnRecord(outcome)) onAnswered(ask.key);
    if (state.talking !== talking) return;
    talking.busy = false;
    talking.noteFor = null;
    talking.isLetterOpen = false;
    talking.said = asks.wordsAfterAnswer(outcome, ask.project);
    render("stamp");
  }

  function noteBox(talking) {
    const stamp = talking.noteFor;
    const noteId = "agent-hub-ask-note";
    const problemId = "agent-hub-ask-note-problem";
    const field = make(page, "textarea", {
      id: noteId,
      rows: 2,
      maxlength: decisions.NOTE_MAX_LENGTH,
      "aria-required": "true",
      "aria-invalid": String(talking.problem !== null),
      "aria-describedby": talking.problem === null ? undefined : problemId,
    });
    field.value = talking.note;
    field.addEventListener("input", () => {
      talking.note = field.value;
      if (talking.problem === null) return;
      talking.problem = null;
      field.setAttribute("aria-invalid", "false");
      field.removeAttribute("aria-describedby");
      field.parentElement?.querySelector(".ask-note-problem")?.remove();
    });
    return make(page, "div", { className: "ask-note" }, [
      make(page, "label", { for: noteId, text: decisions.noteFieldLabel(stamp.choice.id) }),
      field,
      talking.problem !== null && make(page, "p", { id: problemId, className: "ask-note-problem", role: "alert", text: talking.problem }),
      make(page, "div", { className: "ask-stamps" }, [
        stampButton({
          words: "BACK",
          role: null,
          isBusy: false,
          onPress: () => {
            talking.noteFor = null;
            render("stamp");
          },
        }),
        stampButton({
          words: stamp.words,
          choiceLabel: stamp.choice.label,
          role: stamp.role,
          isBusy: talking.busy,
          onPress: () => {
            // H7: refused here, before anything leaves the widget. The hub checks again.
            if (talking.note.trim() === "") {
              talking.problem = asks.NOTE_NEEDED;
              return render("stamp");
            }
            void press(stamp, talking.note);
          },
        }),
      ]),
    ]);
  }

  function stampsOrNote(talking) {
    if (talking.noteFor !== null) return noteBox(talking);
    if (!canAnswer(talking.ask)) return make(page, "p", { className: "ask-no-door", text: asks.noDoorWordsFor(talking.ask.project) });
    return make(
      page,
      "div",
      { className: "ask-stamps" },
      talking.ask.stamps.map((stamp) =>
        stampButton({
          words: stamp.words,
          choiceLabel: stamp.choice.label,
          role: stamp.role,
          isBusy: talking.busy,
          onPress: () => void press(stamp),
        }),
      ),
    );
  }

  function box(talking) {
    const { asker, ask, said } = talking;
    const portrait = asks.portraitOf(asker.look);
    const icon = asks.askTypeIcons[ask.type];
    const name = ask.from.toUpperCase();
    const heading = ask.title === null ? name : `${name}: ${ask.title.toUpperCase()}`;
    const close = make(page, "button", { type: "button", className: "ask-close", "aria-label": "Close" }, [pixelText("ESC", "mist", 1)]);
    close.addEventListener("click", closeDialog);

    let middle;
    if (said === null) {
      middle = make(page, "button", { type: "button", className: "ask-preview", "aria-label": `Read the whole letter: ${ask.preview}`, text: ask.preview });
      middle.addEventListener("click", () => {
        talking.isLetterOpen = true;
        talking.noteFor = null;
        render("stamp");
      });
    } else {
      middle = make(page, "p", { className: said.wasTaken ? "ask-said" : "ask-said ask-said-trouble", role: "status", text: said.words });
    }
    const bottom =
      said === null
        ? stampsOrNote(talking)
        : make(page, "div", { className: "ask-stamps" }, [stampButton({ words: "OK", role: said.wasTaken ? "go" : null, isBusy: false, onPress: closeDialog })]);

    const shown = make(page, "div", { className: "ask-box", role: "dialog", "aria-modal": "true", "aria-labelledby": "agent-hub-ask-heading", hidden: talking.isLetterOpen }, [
      make(page, "div", { className: "ask-portrait" }, [
        pixelPicture(portrait.width, portrait.height, 4, (surface) => engine.drawSprite(surface, portrait, 0, 0)),
        make(page, "span", { className: "ask-portrait-icon" }, [pixelPicture(icon.width, icon.height, 3, (surface) => engine.drawSprite(surface, icon, 0, 0))]),
      ]),
      make(page, "div", { className: "ask-body" }, [
        make(page, "h2", { id: "agent-hub-ask-heading", className: "ask-heading" }, [pixelText(heading, "lamp", 2), close]),
        middle,
        bottom,
      ]),
    ]);
    shown.addEventListener("keydown", keepFocusInside);
    return shown;
  }

  function letter(talking) {
    const { ask } = talking;
    const facts = [
      make(page, "dt", {}, [pixelText("FROM:", "clay", 2)]),
      make(page, "dd", { text: `${ask.from} at ${ask.project}` }),
    ];
    if (ask.title !== null) facts.push(make(page, "dt", {}, [pixelText("SUBJ:", "clay", 2)]), make(page, "dd", { text: ask.title }));
    const shown = make(page, "div", { className: "ask-letter", role: "dialog", "aria-modal": "true", "aria-labelledby": "agent-hub-ask-letter-heading" }, [
      make(page, "h2", { id: "agent-hub-ask-letter-heading", className: "ask-heading" }, [pixelText("THE LETTER", "wood", 3)]),
      make(page, "hr", { className: "ask-letter-rule" }),
      make(page, "dl", { className: "ask-letter-facts" }, facts),
      make(page, "p", { className: "ask-letter-text", tabindex: 0, text: ask.fullText }),
      stampsOrNote(talking),
    ]);
    shown.addEventListener("keydown", keepFocusInside);
    return shown;
  }

  /** Draws the dialog again from `state.talking`, then moves the focus: to the preview for "preview", else to the first control. */
  function render(focus) {
    const talking = state.talking;
    if (talking === null) return layer.replaceChildren();
    const dim = make(page, "div", { className: "ask-dim" });
    dim.addEventListener("click", closeDialog);
    const top = make(page, "div", { className: "ask-layer", "data-ask": talking.ask.key, "data-ask-type": talking.ask.type }, [
      dim,
      box(talking),
      talking.isLetterOpen && letter(talking),
    ]);
    top.addEventListener("keydown", onKey);
    fitToStage();
    layer.replaceChildren(top);
    const inside = top.querySelector(talking.isLetterOpen ? ".ask-letter" : ".ask-box");
    if (focus === "preview") top.querySelector(".ask-preview")?.focus();
    else {
      // In this order: one selector list would hand back whichever comes first on the page.
      [".ask-note textarea", ".ask-stamp", ".ask-preview", ".ask-close", ".ask-letter-text"].map((selector) => inside?.querySelector(selector)).find((found) => found)?.focus();
    }
  }

  function onKey(event) {
    const talking = state.talking;
    if (event.key !== "Escape" || talking === null) return;
    // Escape closes the top layer only, and never reaches the village behind.
    event.stopPropagation();
    if (talking.noteFor !== null) {
      talking.noteFor = null;
      render("stamp");
    } else if (talking.isLetterOpen) {
      talking.isLetterOpen = false;
      render("preview");
    } else closeDialog();
  }

  function closeDialog() {
    if (state.talking === null) return;
    const { asker } = state.talking;
    state.talking = null;
    render();
    onClose(asker);
  }

  return {
    /** The key of the asker whose dialog is open, or null. */
    get talkingTo() {
      return state.talking?.asker.key ?? null;
    },
    open(asker) {
      state.talking = { asker, ask: asker.asks[0], isLetterOpen: false, noteFor: null, note: "", problem: null, said: null, busy: false };
      render("stamp");
    },
    /** The latest news and the way to run a decision. An open dialog keeps the ask it was opened with. */
    show(news, door) {
      state.news = news;
      state.door = door ?? null;
    },
  };
}
