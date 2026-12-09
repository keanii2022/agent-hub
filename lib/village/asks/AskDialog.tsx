"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { NOTE_MAX_LENGTH, noteFieldLabel } from "../../decisions/words";
import { drawSprite, palette, type ColourName } from "../engine";
import type { Ask, Stamp, StampRole } from "./asks";
import { portraitOf, type Asker } from "./askers";
import { PixelPicture, PixelText } from "./PixelPicture";
import { askTypeIcons } from "./sprites";
import { NOTE_NEEDED, noDoorWordsFor, type AfterAnswer } from "./words";

const STAMP_LOOK: Record<StampRole | "plain", { face: ColourName; edge: ColourName }> = {
  go: { face: "leaf", edge: "moss" },
  edit: { face: "sunset", edge: "clay" },
  no: { face: "ember", edge: "bark" },
  plain: { face: "stone", edge: "slate" },
};

/** Sits in the page once, with the dialog: the village's own look for it, in its palette. */
export const askCss = `
.ask-asker:focus-visible { outline: 3px solid ${palette.lamp}; outline-offset: 2px; }
.ask-dim { position: absolute; inset: 0; background: ${palette.ink}a6; pointer-events: auto; }
.ask-off-screen { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ask-pixel-text { display: inline-block; vertical-align: middle; }
.ask-plain-type { font-weight: 700; letter-spacing: 0.04em; }
.ask-box {
  position: absolute; left: 3%; right: 3%; bottom: 3%;
  display: flex; gap: 18px; align-items: stretch;
  padding: 16px 18px; pointer-events: auto;
  background: ${palette.night}; color: ${palette.cream};
  border: 4px solid ${palette.wood}; box-shadow: inset 0 0 0 3px ${palette.sand}, inset 0 0 0 6px ${palette.bark}, 0 6px 0 ${palette.ink};
  font-family: "Trebuchet MS", "Segoe UI", system-ui, sans-serif;
}
.ask-box[hidden] { display: none; }
.ask-portrait { position: relative; flex-shrink: 0; align-self: flex-start; padding: 6px; background: ${palette.dusk}; border: 3px solid ${palette.sand}; box-shadow: 0 0 0 3px ${palette.bark}; }
.ask-portrait-icon { position: absolute; right: -14px; bottom: -12px; }
.ask-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.ask-heading { display: flex; align-items: center; gap: 10px; margin: 0; }
.ask-demo { display: inline-block; padding: 3px 4px; background: ${palette.mauve}; border: 2px solid ${palette.ink}; }
.ask-close { margin-left: auto; padding: 4px 6px; border: 2px solid ${palette.stone}; background: transparent; cursor: pointer; }
.ask-preview {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  margin: 0; padding: 2px 0; border: none; background: transparent; text-align: left; cursor: pointer;
  color: ${palette.cream}; font: inherit; font-size: 24px; line-height: 1.3; font-weight: 600;
}
.ask-preview:hover { color: ${palette.peach}; }
.ask-said { margin: 0; font-size: 24px; line-height: 1.3; font-weight: 600; color: ${palette.peach}; }
.ask-said-trouble { color: ${palette.rose}; }
.ask-stamps { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 16px; margin-top: auto; }
.ask-stamp {
  padding: 12px 20px; border: 3px solid ${palette.ink}; border-radius: 2px; cursor: pointer;
  color: ${palette.cream}; font: inherit; font-size: 22px; transform: rotate(-1deg);
}
.ask-stamp:nth-child(2n) { transform: rotate(1deg); }
.ask-stamp:active { transform: translateY(3px); box-shadow: none !important; }
.ask-stamp[aria-disabled="true"] { opacity: 0.55; cursor: default; }
.ask-box :focus-visible, .ask-letter :focus-visible { outline: 3px solid ${palette.lamp}; outline-offset: 3px; }
.ask-no-door { margin: 0 0 0 auto; color: ${palette.mist}; font-size: 18px; }
.ask-note { display: flex; flex-direction: column; gap: 6px; }
.ask-note label { font-size: 16px; color: ${palette.sand}; }
.ask-note textarea {
  font: inherit; font-size: 18px; padding: 8px; resize: vertical;
  background: ${palette.cream}; color: ${palette.ink}; border: 3px solid ${palette.wood};
}
.ask-note-problem { margin: 0; color: ${palette.rose}; font-size: 16px; }
.ask-letter {
  position: absolute; top: 4%; bottom: 4%; right: 4%; width: min(52%, 460px);
  display: flex; flex-direction: column; gap: 12px; padding: 22px 24px 20px;
  pointer-events: auto; color: ${palette.ink};
  background: ${palette.cream}; border: 4px solid ${palette.sand}; box-shadow: inset 0 0 0 3px ${palette.peach}, 0 0 0 3px ${palette.wood}, 0 8px 0 ${palette.ink};
  font-family: "Trebuchet MS", "Segoe UI", system-ui, sans-serif;
  transform-origin: top; animation: ask-unroll 320ms steps(6, end);
}
.ask-letter .ask-stamps { justify-content: space-between; }
.ask-letter .ask-note label { color: ${palette.wood}; }
.ask-letter-rule { border: none; border-top: 3px solid ${palette.sand}; margin: 0; }
.ask-letter-facts { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; align-items: center; margin: 0; font-size: 20px; }
.ask-letter-facts dd { margin: 0; }
.ask-letter-text { flex: 1; min-height: 0; overflow-y: auto; margin: 0; font-size: 20px; line-height: 1.45; white-space: pre-wrap; }
@keyframes ask-unroll { from { transform: scaleY(0.08); } to { transform: scaleY(1); } }
@media (prefers-reduced-motion: reduce) { .ask-letter { animation: none; } }
`;

const FOCUSABLE = "button, textarea, [href], [tabindex]:not([tabindex='-1'])";

/** Tab and Shift+Tab go round the open dialog's own controls, never out to the village behind it. */
function keepFocusInside(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Tab") return;
  const inside = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (inside.length === 0) return;
  const first = inside[0];
  const last = inside[inside.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

type StampButtonProps = {
  words: string;
  /** The line's own choice, when the stamp says something else: read out with it. */
  choiceLabel?: string;
  role: StampRole | null;
  isBusy: boolean;
  onPress(): void;
};

function StampButton({ words, choiceLabel, role, isBusy, onPress }: StampButtonProps) {
  const look = STAMP_LOOK[role ?? "plain"];
  const sameWords = choiceLabel === undefined || choiceLabel.toUpperCase() === words;
  return (
    <button
      type="button"
      className="ask-stamp"
      data-stamp={role ?? "plain"}
      aria-label={sameWords ? undefined : `${words}: ${choiceLabel}`}
      aria-disabled={isBusy}
      style={{ background: palette[look.face], boxShadow: `0 5px 0 ${palette[look.edge]}` }}
      onClick={() => {
        if (!isBusy) onPress();
      }}
    >
      <PixelText text={words} colour="cream" scale={3} />
    </button>
  );
}

type NoteBoxProps = {
  stamp: Stamp;
  isBusy: boolean;
  onSend(note: string): void;
  onBack(): void;
};

function NoteBox({ stamp, isBusy, onSend, onBack }: NoteBoxProps) {
  const noteId = useId();
  const problemId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => fieldRef.current?.focus(), []);

  return (
    <div className="ask-note">
      <label htmlFor={noteId}>{noteFieldLabel(stamp.choice.id)}</label>
      <textarea
        id={noteId}
        ref={fieldRef}
        rows={2}
        maxLength={NOTE_MAX_LENGTH}
        value={note}
        aria-required="true"
        aria-invalid={problem !== null}
        aria-describedby={problem === null ? undefined : problemId}
        onChange={(event) => {
          setNote(event.target.value);
          setProblem(null);
        }}
      />
      {problem !== null && (
        <p id={problemId} className="ask-note-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="ask-stamps">
        <StampButton words="BACK" role={null} isBusy={false} onPress={onBack} />
        <StampButton
          words={stamp.words}
          choiceLabel={stamp.choice.label}
          role={stamp.role}
          isBusy={isBusy}
          onPress={() => {
            // H7: refused here, before anything leaves the page. The hub checks again.
            if (note.trim() === "") {
              setProblem(NOTE_NEEDED);
              fieldRef.current?.focus();
              return;
            }
            onSend(note);
          }}
        />
      </div>
    </div>
  );
}

export type AskDialogProps = {
  asker: Asker;
  ask: Ask;
  /** null until the hub has said which doors are open. */
  canAnswer: boolean | null;
  onAnswer(stamp: Stamp, note?: string): Promise<AfterAnswer>;
  onClose(): void;
};

/**
 * The game moment: the agent's portrait, what it asks in two lines, and big
 * stamps. The preview unrolls the whole letter, with the same stamps.
 */
export function AskDialog({ asker, ask, canAnswer, onAnswer, onClose }: AskDialogProps) {
  const headingId = useId();
  const letterHeadingId = useId();
  const [isLetterOpen, setLetterOpen] = useState(false);
  const [noteFor, setNoteFor] = useState<Stamp | null>(null);
  const [said, setSaid] = useState<AfterAnswer | null>(null);
  const [isBusy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const letterRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLButtonElement>(null);

  /** After the next paint, when the layer it names is on the page. */
  const focusFirstStamp = (layer: RefObject<HTMLDivElement | null>): void => {
    requestAnimationFrame(() => {
      const inside = layer.current;
      // In this order: one selector list would hand back whichever comes first on the page.
      const first = [".ask-note textarea", ".ask-stamp", ".ask-preview", ".ask-close"]
        .map((selector) => inside?.querySelector<HTMLElement>(selector))
        .find((found) => found);
      first?.focus();
    });
  };

  useEffect(() => focusFirstStamp(boxRef), []);

  async function press(stamp: Stamp, note?: string): Promise<void> {
    if (isBusy) return;
    if (stamp.needsNote && note === undefined) {
      setNoteFor(stamp);
      return;
    }
    setBusy(true);
    const after = await onAnswer(stamp, note);
    setBusy(false);
    setNoteFor(null);
    setLetterOpen(false);
    setSaid(after);
    focusFirstStamp(boxRef);
  }

  function onKey(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "Escape") return;
    // Escape closes the top layer only, and never reaches the village behind.
    event.stopPropagation();
    if (noteFor !== null) {
      setNoteFor(null);
      focusFirstStamp(isLetterOpen ? letterRef : boxRef);
    } else if (isLetterOpen) {
      setLetterOpen(false);
      requestAnimationFrame(() => previewRef.current?.focus());
    } else onClose();
  }

  const stampsOrNote = (): ReactNode => {
    if (noteFor !== null) {
      return (
        <NoteBox
          stamp={noteFor}
          isBusy={isBusy}
          onSend={(note) => void press(noteFor, note)}
          onBack={() => {
            setNoteFor(null);
            focusFirstStamp(isLetterOpen ? letterRef : boxRef);
          }}
        />
      );
    }
    if (canAnswer === false) return <p className="ask-no-door">{noDoorWordsFor(ask.project)}</p>;
    return (
      <div className="ask-stamps">
        {ask.stamps.map((stamp) => (
          <StampButton
            key={stamp.choice.id}
            words={stamp.words}
            choiceLabel={stamp.choice.label}
            role={stamp.role}
            isBusy={isBusy || canAnswer === null}
            onPress={() => void press(stamp)}
          />
        ))}
      </div>
    );
  };

  const portrait = portraitOf(asker.look);
  const icon = askTypeIcons[ask.type];
  const name = ask.from.toUpperCase();
  const heading = ask.title === null ? name : `${name}: ${ask.title.toUpperCase()}`;

  return (
    <div className="ask-layer" onKeyDown={onKey} data-ask={ask.key} data-ask-type={ask.type}>
      <div className="ask-dim" onClick={onClose} />
      <div
        ref={boxRef}
        className="ask-box"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        hidden={isLetterOpen}
        onKeyDown={keepFocusInside}
      >
        <div className="ask-portrait">
          <PixelPicture
            width={portrait.width}
            height={portrait.height}
            scale={4}
            paintKey={asker.key}
            paint={(surface) => drawSprite(surface, portrait, 0, 0)}
          />
          <span className="ask-portrait-icon">
            <PixelPicture
              width={icon.width}
              height={icon.height}
              scale={3}
              paintKey={ask.type}
              paint={(surface) => drawSprite(surface, icon, 0, 0)}
            />
          </span>
        </div>
        <div className="ask-body">
          <h2 id={headingId} className="ask-heading">
            <PixelText text={heading} colour="lamp" scale={2} />
            {ask.isDemo && (
              <span className="ask-demo">
                <PixelText text="DEMO" colour="cream" scale={1} />
              </span>
            )}
            <button type="button" className="ask-close" aria-label="Close" onClick={onClose}>
              <PixelText text="ESC" colour="mist" scale={1} />
            </button>
          </h2>
          {said === null ? (
            <button
              ref={previewRef}
              type="button"
              className="ask-preview"
              aria-label={`Read the whole letter: ${ask.preview}`}
              onClick={() => {
                setLetterOpen(true);
                setNoteFor(null);
                focusFirstStamp(letterRef);
              }}
            >
              {ask.preview}
            </button>
          ) : (
            <p className={said.wasTaken ? "ask-said" : "ask-said ask-said-trouble"} role="status">
              {said.words}
            </p>
          )}
          {said === null ? (
            stampsOrNote()
          ) : (
            <div className="ask-stamps">
              <StampButton words="OK" role={said.wasTaken ? "go" : null} isBusy={false} onPress={onClose} />
            </div>
          )}
        </div>
      </div>
      {isLetterOpen && (
        <div
          ref={letterRef}
          className="ask-letter"
          role="dialog"
          aria-modal="true"
          aria-labelledby={letterHeadingId}
          onKeyDown={keepFocusInside}
        >
          <h2 id={letterHeadingId} className="ask-heading">
            <PixelText text="THE LETTER" colour="wood" scale={3} />
            {ask.isDemo && (
              <span className="ask-demo">
                <PixelText text="DEMO" colour="cream" scale={1} />
              </span>
            )}
          </h2>
          <hr className="ask-letter-rule" />
          <dl className="ask-letter-facts">
            <dt>
              <PixelText text="FROM:" colour="clay" scale={2} />
            </dt>
            <dd>
              {ask.from} at {ask.project}
            </dd>
            {ask.title !== null && (
              <>
                <dt>
                  <PixelText text="SUBJ:" colour="clay" scale={2} />
                </dt>
                <dd>{ask.title}</dd>
              </>
            )}
          </dl>
          <p className="ask-letter-text" tabIndex={0}>
            {ask.fullText}
          </p>
          {stampsOrNote()}
        </div>
      )}
    </div>
  );
}
