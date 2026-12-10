"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CHAT_LIVES_IN_WIDGET_WORDS, planCardButtonWords, planCardLines } from "../chat";
import { SCREEN_HEIGHT, SCREEN_WIDTH, palette, type Surface } from "../engine";
import type { PlacedHouse } from "../houses/place";
import type { VillageNews } from "../state/house-status";
import { drawFocusMark } from "./draw";
import type { Rect } from "./layout";

// Clicking a house on the web plaza shows its plan card (step 50). The chat
// with the house's Claude lives in the widget: a web page can't start one.

function partOfScreen(pixels: number, screenPixels: number): string {
  return `${(pixels / screenPixels) * 100}%`;
}

function overPicture(area: Rect): CSSProperties {
  return {
    position: "absolute",
    left: partOfScreen(area.x, SCREEN_WIDTH),
    top: partOfScreen(area.y, SCREEN_HEIGHT),
    width: partOfScreen(area.width, SCREEN_WIDTH),
    height: partOfScreen(area.height, SCREEN_HEIGHT),
    padding: 0,
    border: "none",
    background: "transparent",
    cursor: "pointer",
    pointerEvents: "auto",
    // The focus mark is painted in the picture itself, in pixels.
    outline: "none",
  };
}

const cardStyle: CSSProperties = {
  position: "absolute",
  left: "50%",
  top: "50%",
  transform: "translate(-50%, -50%)",
  minWidth: "40%",
  maxWidth: "70%",
  padding: "10px 14px",
  border: `3px solid ${palette.stone}`,
  background: palette.ink,
  color: palette.cream,
  boxShadow: `4px 4px 0 ${palette.night}`,
  font: "14px/1.4 ui-monospace, Menlo, monospace",
  pointerEvents: "auto",
};

const cardTitleStyle: CSSProperties = { margin: "0 0 6px", fontSize: 15, color: palette.peach };
const cardLineStyle: CSSProperties = { margin: 0 };
const cardNoteStyle: CSSProperties = { margin: "8px 0", color: palette.mist };
const cardButtonStyle: CSSProperties = {
  padding: "2px 10px",
  border: `1px solid ${palette.stone}`,
  background: palette.dusk,
  color: palette.cream,
  font: "inherit",
  cursor: "pointer",
};

export type HousePlans = {
  /** The house whose card is showing; null while none is. */
  readonly openHouse: PlacedHouse | null;
  /** Call once per frame after the plaza is drawn: marks the house the keyboard is on. */
  paint(surface: Surface): void;
  /** A button over each house, then the card while one is open. */
  readonly controls: ReactNode;
};

export function useHousePlans(houses: readonly PlacedHouse[], news: VillageNews): HousePlans {
  const [openHouse, setOpenHouse] = useState<PlacedHouse | null>(null);
  // The picture reads it on every frame, between React's own updates.
  const houseWithFocusRef = useRef<PlacedHouse | null>(null);
  const buttonsRef = useRef(new Map<string, HTMLButtonElement>());
  const closeRef = useRef<HTMLButtonElement>(null);

  const close = (): void => {
    const project = openHouse?.project;
    setOpenHouse(null);
    requestAnimationFrame(() => {
      if (project) buttonsRef.current.get(project)?.focus();
    });
  };

  useEffect(() => {
    if (openHouse === null) return;
    closeRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  });

  const withProjects = houses.filter((house): house is PlacedHouse & { project: string } => house.project !== null);
  const controls = (
    <>
      {withProjects.map((house) => (
        <button
          key={house.project}
          ref={(button) => {
            if (button) buttonsRef.current.set(house.project, button);
            else buttonsRef.current.delete(house.project);
          }}
          type="button"
          aria-label={planCardButtonWords(house.project)}
          aria-haspopup="dialog"
          hidden={openHouse !== null}
          style={overPicture(house.clickBounds)}
          onClick={() => setOpenHouse(house)}
          onFocus={(event) => {
            // A mouse click focuses the button too, but only keyboard focus needs a mark.
            houseWithFocusRef.current = event.currentTarget.matches(":focus-visible") ? house : null;
          }}
          onBlur={() => {
            if (houseWithFocusRef.current === house) houseWithFocusRef.current = null;
          }}
        />
      ))}
      {openHouse?.project && (
        <div role="dialog" aria-label={planCardButtonWords(openHouse.project)} style={cardStyle}>
          <h2 style={cardTitleStyle}>{openHouse.project}</h2>
          {planCardLines(openHouse.project, typeof news === "string" ? undefined : news.whiteboards).map((line) => (
            <p key={line} style={cardLineStyle}>
              {line}
            </p>
          ))}
          <p style={cardNoteStyle}>{CHAT_LIVES_IN_WIDGET_WORDS}</p>
          <button ref={closeRef} type="button" style={cardButtonStyle} onClick={close}>
            Close
          </button>
        </div>
      )}
    </>
  );

  return {
    openHouse,
    paint: (surface) => {
      if (houseWithFocusRef.current) drawFocusMark(surface, houseWithFocusRef.current.clickBounds);
    },
    controls,
  };
}
