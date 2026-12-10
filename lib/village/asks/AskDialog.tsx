"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { NOTE_MAX_LENGTH, noteFieldLabel } from "../../decisions/words";
import { drawSprite, palette } from "../engine";
import type { Ask, Stamp, StampRole } from "./asks";
import { portraitOf, type Asker } from "./askers";
import { ASK_FOCUSABLE, STAMP_LOOK } from "./look";
import { PixelPicture, PixelText } from "./PixelPicture";
import { askTypeIcons } from "./sprites";
import { NOTE_NEEDED, noDoorWordsFor, type AfterAnswer } from "./words";

/** Tab and Shift+Tab go round the open dialog's own controls, never out to the village behind it. */
function keepFocusInside(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Tab") return;
  const inside = [...event.currentTarget.querySelectorAll<HTMLElement>(ASK_FOCUSABLE)];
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
      const first = [".ask-note textarea", ".ask-stamp", ".ask-preview", ".ask-close", ".ask-letter-text"]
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
