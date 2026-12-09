import { AGENT_HEIGHT, AGENT_WIDTH } from "../characters/agent";
import { MANAGER_HEIGHT, MANAGER_WIDTH } from "../characters/manager";
import type { Surface } from "../engine";
import { drawPlate, plateSizeFor } from "../houses/signs";
import type { Point } from "../plaza/layout";
import type { DeliveryScene } from "./scene";

// Hovering a character out in the plaza shows its name on a little plate over
// its head. The village characters are the crew, so this is how they are told apart.

type Figure = { name: string; at: Point; width: number; height: number };

const capitalised = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

function figuresOf(scene: DeliveryScene): Figure[] {
  return [
    { name: "Manager", at: scene.manager.at, width: MANAGER_WIDTH, height: MANAGER_HEIGHT },
    ...scene.walkers.map((walker) => ({ name: capitalised(walker.name), at: walker.at, width: AGENT_WIDTH, height: AGENT_HEIGHT })),
    ...scene.crewOut.map((member) => ({ name: capitalised(member.name), at: member.at, width: AGENT_WIDTH, height: AGENT_HEIGHT })),
  ];
}

function covers(figure: Figure, point: Point): boolean {
  const left = Math.round(figure.at.x) - Math.floor(figure.width / 2);
  const top = Math.round(figure.at.y) - figure.height + 1;
  return point.x >= left && point.x < left + figure.width && point.y >= top && point.y <= Math.round(figure.at.y);
}

/** The character at a village point, nearest the front when two overlap; null over anyone else or nobody. */
export function characterAt(scene: DeliveryScene, point: Point): Figure | null {
  const under = figuresOf(scene).filter((figure) => covers(figure, point));
  return under.reduce<Figure | null>((front, figure) => (front === null || figure.at.y > front.at.y ? figure : front), null);
}

/** Draws the name of whoever stands at `point` over their head. Draw it after the air, so nothing covers it. */
export function drawNameOver(surface: Surface, scene: DeliveryScene, point: Point | null): void {
  if (point === null) return;
  const figure = characterAt(scene, point);
  if (figure === null) return;
  const plate = plateSizeFor(figure.name);
  const x = Math.min(Math.max(0, Math.round(figure.at.x) - Math.floor(plate.width / 2)), surface.width - plate.width);
  const y = Math.max(0, Math.round(figure.at.y) - figure.height - plate.height - 1);
  drawPlate(surface, figure.name, x, y, { paper: "cream", words: "ink" });
}
