import { villageHouses } from "../houses/village";
import { plazaLayout, type MainStreetPlace, type Rect } from "../plaza/layout";
import { areaOf, placeBoardOf } from "../street/draw";
import { hasDoor } from "../street/places";
import { lookOfPlace } from "./looks";
import type { OpenablePlace } from "./state";

// Everything on the plaza whose inside can be opened: every house, and each
// place on Main Street that has a door and a look sheet of its own.

/** A place on Main Street that opens like a house. */
export type StreetDoor = {
  readonly street: MainStreetPlace;
  /** Its name in plain words, for example "post office". */
  readonly name: string;
  /** No project lives here: whoever works inside comes for work in a project without a house. */
  readonly project: null;
  /** The area a click or the keyboard reaches: the place and the board over it. */
  readonly clickBounds: Rect;
};

function around(first: Rect, second: Rect): Rect {
  const x = Math.min(first.x, second.x);
  const y = Math.min(first.y, second.y);
  return {
    x,
    y,
    width: Math.max(first.x + first.width, second.x + second.width) - x,
    height: Math.max(first.y + first.height, second.y + second.height) - y,
  };
}

export function streetDoorsOf(places: readonly MainStreetPlace[] = plazaLayout.mainStreet): StreetDoor[] {
  return places
    .filter((place) => hasDoor(place.place) && lookOfPlace(place.place) !== null)
    .map((place) => ({
      street: place,
      name: place.place,
      project: null,
      clickBounds: around(areaOf(place), placeBoardOf(place)),
    }));
}

/** The houses in list order, then the places on Main Street, left to right. */
export const openablePlaces: readonly OpenablePlace[] = [...villageHouses, ...streetDoorsOf()];
