import { setPixel, type ColourName, type Surface } from "../engine";
import type { CornerView } from "./layout";

// Drawing in the corner view: where the side wall and the floor are at any
// column, painting onto the side wall so its lines run to the room's
// vanishing point, and the ordered dither the rooms are shaded with.

/** The side wall's first row at column `x`, left of the corner. */
export function sideWallTopAt(view: CornerView, x: number): number {
  return view.ceilingTop + Math.round(((view.wallTop - view.ceilingTop) * x) / view.cornerX);
}

/** The first row of floor at column `x`: under the side wall left of the corner, under the back wall right of it. */
export function floorTopAt(view: CornerView, x: number): number {
  if (x >= view.cornerX) return view.floorTop;
  return view.floorTop + Math.round((view.sideWallDrop * (view.cornerX - x)) / view.cornerX);
}

/** The row at height `along` up the side wall at column `x`: 0 is its top, 1 its foot. */
export function sideWallRowAt(view: CornerView, x: number, along: number): number {
  const top = sideWallTopAt(view, x);
  return Math.round(top + along * (floorTopAt(view, x) - top));
}

/**
 * Paints a panel flat on the side wall, between columns `left` and `right`
 * and from `top` to `bottom` of the way down it, so its edges run with the wall.
 * `colourAt` is asked for every pixel, with how far across (0 to 1) and down (0 to 1) the panel it is.
 */
export function paintOnSideWall(
  surface: Surface,
  view: CornerView,
  panel: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number },
  colourAt: (across: number, down: number, x: number, y: number) => ColourName | null,
): void {
  const width = Math.max(1, panel.right - panel.left - 1);
  for (let x = panel.left; x < panel.right; x += 1) {
    const first = sideWallRowAt(view, x, panel.top);
    const last = sideWallRowAt(view, x, panel.bottom);
    const height = Math.max(1, last - first - 1);
    for (let y = first; y < last; y += 1) {
      const colour = colourAt((x - panel.left) / width, (y - first) / height, x, y);
      if (colour !== null) setPixel(surface, x, y, colour);
    }
  }
}

/**
 * Where a floor pixel's depth line meets the back wall's foot: pixels with the
 * same answer lie on one line running away from whoever looks in.
 */
export function floorColumnAt(view: CornerView, x: number, y: number): number {
  const { x: vanishX, y: vanishY } = view.vanishingPoint;
  return vanishX + ((x - vanishX) * (view.floorTop - vanishY)) / (y - vanishY);
}

/** The column at row `y` of the depth line that meets the back wall's foot at `footX`. */
export function columnOnDepthLine(view: CornerView, footX: number, y: number): number {
  const { x: vanishX, y: vanishY } = view.vanishingPoint;
  return Math.round(vanishX + ((footX - vanishX) * (y - vanishY)) / (view.floorTop - vanishY));
}

const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const;

/** Ordered dither: true on about `amount` (0 to 1) of the pixels, spread evenly. */
export function dithered(x: number, y: number, amount: number): boolean {
  return BAYER[((y % 4) + 4) % 4][((x % 4) + 4) % 4] < amount * 16;
}

/**
 * A shaft of light, from a line of `top` (left to right) at row `topY` down to
 * one at `bottomY`. Every pixel inside it whose dither is on turns `colour`;
 * the shaft is strongest at the top and fades to `fadeTo` of that at the bottom.
 */
export function shineShaft(
  surface: Surface,
  shaft: {
    readonly topY: number;
    readonly bottomY: number;
    readonly top: readonly [left: number, right: number];
    readonly bottom: readonly [left: number, right: number];
  },
  colour: ColourName,
  amount: number,
  fadeTo: number,
  keep: (x: number, y: number) => boolean = () => true,
): void {
  const rows = Math.max(1, shaft.bottomY - shaft.topY);
  for (let y = shaft.topY; y <= shaft.bottomY; y += 1) {
    const down = (y - shaft.topY) / rows;
    const left = Math.round(shaft.top[0] + down * (shaft.bottom[0] - shaft.top[0]));
    const right = Math.round(shaft.top[1] + down * (shaft.bottom[1] - shaft.top[1]));
    const strength = amount * (1 - down * (1 - fadeTo));
    for (let x = left; x <= right; x += 1) {
      if (dithered(x, y, strength) && keep(x, y)) setPixel(surface, x, y, colour);
    }
  }
}

/** A soft round glow: rings of dither, denser towards the middle. */
export function glowAround(
  surface: Surface,
  middle: { readonly x: number; readonly y: number },
  rings: readonly { readonly reach: number; readonly colour: ColourName; readonly amount: number }[],
  squash = 1,
): void {
  for (const ring of rings) {
    const reachY = Math.ceil(ring.reach * squash);
    for (let y = middle.y - reachY; y <= middle.y + reachY; y += 1) {
      for (let x = middle.x - ring.reach; x <= middle.x + ring.reach; x += 1) {
        const away = Math.hypot(x - middle.x, (y - middle.y) / squash);
        if (away <= ring.reach && dithered(x, y, ring.amount)) setPixel(surface, x, y, ring.colour);
      }
    }
  }
}
