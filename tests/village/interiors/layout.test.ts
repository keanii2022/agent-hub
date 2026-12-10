import { describe, expect, it } from "vitest";
import { DEMO_SCRIPTS } from "../../../lib/demo/scripts";
import { SCREEN_HEIGHT, SCREEN_WIDTH, measureText } from "../../../lib/village/engine";
import {
  CORNER_X,
  WALL_TOP,
  AGENTS_PER_BUNK,
  BED_SIZE,
  BUBBLE_LINES_AT_MOST,
  BUBBLE_TAIL,
  BUBBLE_WIDTH_AT_MOST,
  BUNK_BED_SIZE,
  CLOSE_UP_AT_MOST,
  CLOSE_UP_ZOOM,
  CUT_SHORT_MARK,
  EMOTE_SIZE,
  FULL_BUBBLE_LINES_AT_MOST,
  HEADER_HEIGHT,
  STATIONS_AT_MOST,
  STATIONS_PER_ROW_AT_MOST,
  STATION_SIZE,
  backButtonBounds,
  layoutInside,
  writable,
  type InsideLayout,
} from "../../../lib/village/interiors";
import type { Rect } from "../../../lib/village/plaza";
import { contains, overlap } from "../houses/helpers";
import { inventedAgents } from "./helpers";

const everyRoomSize = Array.from({ length: STATIONS_AT_MOST }, (_, index) => index + 1);
const belowTheHeader: Rect = { x: 0, y: HEADER_HEIGHT, width: SCREEN_WIDTH, height: SCREEN_HEIGHT - HEADER_HEIGHT };

function layoutFor(count: number): InsideLayout {
  return layoutInside(inventedAgents(count));
}

function everyPair<Thing>(things: readonly Thing[]): [Thing, Thing][] {
  return things.flatMap((first, index) => things.slice(index + 1).map((second): [Thing, Thing] => [first, second]));
}

describe("where the stations of a room go, for 1 to 10 agents", () => {
  it.each(everyRoomSize)("%i: every agent has a station, in list order", (count) => {
    const { stations, agentsWithoutStation, stationZoom } = layoutFor(count);
    expect(stations.map((place) => place.agentIndex)).toEqual(Array.from({ length: count }, (_, index) => index));
    expect(agentsWithoutStation).toBe(0);
    for (const place of stations) {
      expect(place.station).toMatchObject({ width: STATION_SIZE.width * stationZoom, height: STATION_SIZE.height * stationZoom });
    }
  });

  it("up to three agents are seen close up, twice the size; a fuller room drops back to plain stations", () => {
    for (const count of everyRoomSize) {
      expect(layoutFor(count).stationZoom, `${count} agents`).toBe(count <= CLOSE_UP_AT_MOST ? CLOSE_UP_ZOOM : 1);
    }
  });

  it.each(everyRoomSize)("%i: every station is whole on the screen, under the header, standing on the floor", (count) => {
    const { stations, floor } = layoutFor(count);
    for (const place of stations) {
      expect(contains(belowTheHeader, place.station), `station ${place.agentIndex}`).toBe(true);
      expect(place.station.y + place.station.height).toBeGreaterThan(floor.y);
    }
  });

  it.each(everyRoomSize)("%i: no station covers another in a plain room; close up, only a back station is overlapped", (count) => {
    const { stations, stationZoom } = layoutFor(count);
    for (const [first, second] of everyPair(stations)) {
      if (first.station.y !== second.station.y) continue;
      expect(overlap(first.station, second.station), `${first.agentIndex} and ${second.agentIndex}`).toBe(false);
    }
    if (stationZoom === 1) {
      for (const [first, second] of everyPair(stations)) expect(overlap(first.station, second.station)).toBe(false);
    }
  });

  it.each(everyRoomSize)("%i: no head of a back station is hidden behind a station in front", (count) => {
    const { stations } = layoutFor(count);
    for (const back of stations) {
      for (const front of stations.filter((place) => place.station.y > back.station.y)) {
        expect(back.head.y < front.station.y || back.head.x < front.station.x || back.head.x >= front.station.x + front.station.width).toBe(true);
      }
    }
  });

  it("close up, the agents sit in the lower middle and the floor is at most about 40% of the room", () => {
    for (const count of [1, 2, 3]) {
      const { stations, floor } = layoutFor(count);
      expect(floor.height / (SCREEN_HEIGHT - HEADER_HEIGHT), `${count} agents`).toBeLessThanOrEqual(0.41);
      const middles = stations.map((place) => place.station.x + place.station.width / 2);
      expect(Math.abs((Math.min(...middles) + Math.max(...middles)) / 2 - SCREEN_WIDTH / 2), `${count} agents`).toBeLessThanOrEqual(2);
      for (const place of stations) expect(place.station.y).toBeGreaterThan(SCREEN_HEIGHT / 3);
    }
  });

  it("four or five agents sit in one row; six to ten sit in two, the back row never the shorter", () => {
    for (const count of everyRoomSize.filter((size) => size > CLOSE_UP_AT_MOST)) {
      const { stations } = layoutFor(count);
      const inBackRow = stations.filter((place) => place.row === 0).length;
      const inFrontRow = stations.filter((place) => place.row === 1).length;
      expect(inFrontRow > 0, `${count} agents`).toBe(count > STATIONS_PER_ROW_AT_MOST);
      expect(inBackRow, `${count} agents`).toBeLessThanOrEqual(STATIONS_PER_ROW_AT_MOST);
      expect(inBackRow, `${count} agents`).toBeGreaterThanOrEqual(inFrontRow);
      expect(inBackRow + inFrontRow).toBe(count);
    }
  });

  it("the same list always gives the same places, whatever the agents are doing", () => {
    const agents = inventedAgents(7);
    const busy = agents.map((agent) => ({ ...agent, isWorking: true }));
    const idleAndAway = agents.map((agent) => ({ ...agent, isWorking: false, isAway: true }));
    expect(layoutInside(busy)).toEqual(layoutInside(agents));
    expect(layoutInside(idleAndAway)).toEqual(layoutInside(agents));
  });
});

describe("speech bubbles and emotes", () => {
  it.each(everyRoomSize)("%i: every bubble is whole on the screen under the header, no wider than its limit, its tail over the head", (count) => {
    for (const place of layoutFor(count).stations) {
      for (const bubble of [place.bubble, place.fullBubble]) {
        expect(contains(belowTheHeader, bubble.bounds), `agent ${place.agentIndex}`).toBe(true);
        expect(bubble.bounds.width).toBeLessThanOrEqual(BUBBLE_WIDTH_AT_MOST);
        expect(bubble.bounds.y + bubble.bounds.height + BUBBLE_TAIL).toBeLessThanOrEqual(place.head.y);
        expect(Math.abs(bubble.tailX - place.head.x)).toBeLessThanOrEqual(BUBBLE_WIDTH_AT_MOST / 2);
        for (const line of bubble.lines) expect(measureText(line).width, line).toBeLessThanOrEqual(bubble.bounds.width - 10);
      }
    }
  });

  it("a short bubble holds at most two lines, the rest cut short with a mark", () => {
    const [, longWinded] = layoutFor(2).stations;
    expect(longWinded.bubble.lines).toHaveLength(BUBBLE_LINES_AT_MOST);
    expect(longWinded.bubble.lines.at(-1)!.endsWith(CUT_SHORT_MARK)).toBe(true);
  });

  it("the full bubble starts with the agent's name and holds more of its line", () => {
    const [, longWinded] = layoutFor(2).stations;
    expect(longWinded.fullBubble.lines[0]).toBe("agent-2");
    expect(longWinded.fullBubble.lines.length).toBeGreaterThan(BUBBLE_LINES_AT_MOST);
    expect(longWinded.fullBubble.lines.length).toBeLessThanOrEqual(FULL_BUBBLE_LINES_AT_MOST);
  });

  it("a lone agent's bubble has room for the scripted days' sayings up to two lines, cut short only past that", () => {
    const sayings = DEMO_SCRIPTS.flatMap((script) => script.requests.flat().map((line) => line.what));
    for (const what of sayings) {
      const [place] = layoutInside([{ ...inventedAgents(1)[0], what }]).stations;
      const shown = place.bubble.lines.join(" ");
      if (!shown.endsWith(CUT_SHORT_MARK)) expect(shown, what).toBe(writable(what));
    }
  });

  it.each(everyRoomSize)("%i: each emote sits right over its own head, inside the area a click reaches", (count) => {
    for (const place of layoutFor(count).stations) {
      expect(place.emote).toMatchObject({ width: EMOTE_SIZE, height: EMOTE_SIZE });
      expect(place.emote.y + place.emote.height).toBeLessThanOrEqual(place.head.y);
      expect(contains(place.hitArea, place.emote)).toBe(true);
      expect(contains(place.hitArea, place.station)).toBe(true);
    }
  });
});

describe("beds", () => {
  it("a lone agent has a bed of its own, towards the middle of the room, behind its station", () => {
    const { beds, stations } = layoutFor(1);
    expect(beds.map((bed) => bed.kind)).toEqual(["bed"]);
    expect(beds[0].bounds).toMatchObject(BED_SIZE);
    const middle = beds[0].bounds.x + beds[0].bounds.width / 2;
    expect(Math.abs(middle - SCREEN_WIDTH / 2)).toBeLessThan(SCREEN_WIDTH / 4);
    expect(beds[0].bounds.y + beds[0].bounds.height).toBeLessThanOrEqual(stations[0].head.y);
  });

  it("two or more agents share bunk beds, two to a bunk", () => {
    for (const count of everyRoomSize.filter((size) => size >= 2)) {
      const { beds } = layoutFor(count);
      expect(beds, `${count} agents`).toHaveLength(Math.ceil(count / AGENTS_PER_BUNK));
      for (const bed of beds) {
        expect(bed.kind).toBe("bunk bed");
        expect(bed.bounds).toMatchObject(BUNK_BED_SIZE);
      }
    }
  });

  it.each(everyRoomSize)("%i: the beds stand by the back wall, clear of the window, the boards and each other", (count) => {
    const layout = layoutFor(count);
    const floorTop = layout.floor.y;
    for (const bed of layout.beds) {
      expect(contains(belowTheHeader, bed.bounds)).toBe(true);
      const feet = bed.bounds.y + bed.bounds.height - 1;
      expect(feet).toBeGreaterThanOrEqual(floorTop);
      expect(feet - floorTop).toBeLessThanOrEqual(10);
      expect(overlap(bed.bounds, layout.window)).toBe(false);
      expect(overlap(bed.bounds, layout.pinboard)).toBe(false);
      expect(overlap(bed.bounds, layout.whiteboard)).toBe(false);
    }
    for (const [first, second] of everyPair(layout.beds)) {
      expect(overlap(first.bounds, second.bounds)).toBe(false);
    }
  });
});

describe("the room itself", () => {
  it.each([0, ...everyRoomSize])("%i: under the header, the ceiling, the back wall right of the corner and the floor fill the screen", (count) => {
    const { header, view, wall, floor } = layoutFor(count);
    expect(header).toEqual({ x: 0, y: 0, width: SCREEN_WIDTH, height: HEADER_HEIGHT });
    expect(view.ceilingTop).toBe(header.height);
    expect(wall).toEqual({ x: CORNER_X, y: WALL_TOP, width: SCREEN_WIDTH - CORNER_X, height: floor.y - WALL_TOP });
    expect(floor.y).toBe(view.floorTop);
    expect(floor.y + floor.height).toBe(SCREEN_HEIGHT);
    expect(floor.width).toBe(SCREEN_WIDTH);
  });

  it.each([0, ...everyRoomSize])("%i: the floor's depth lines run to one point above the floor, left of the corner", (count) => {
    const { view } = layoutFor(count);
    expect(view.vanishingPoint.y).toBeLessThan(view.floorTop);
    expect(view.vanishingPoint.x).toBeGreaterThan(CORNER_X);
  });

  it.each([0, ...everyRoomSize])("%i: the window, the corkboard and the whiteboard hang on the back wall, clear of each other", (count) => {
    const layout = layoutFor(count);
    for (const hung of [layout.window, layout.pinboard, layout.whiteboard]) expect(contains(layout.wall, hung)).toBe(true);
    expect(overlap(layout.window, layout.pinboard)).toBe(false);
    expect(overlap(layout.whiteboard, layout.pinboard)).toBe(false);
    expect(overlap(layout.whiteboard, layout.window)).toBe(false);
  });

  it("the back button sits in the header", () => {
    expect(contains({ x: 0, y: 0, width: SCREEN_WIDTH, height: HEADER_HEIGHT }, backButtonBounds)).toBe(true);
  });

  it("an empty room has no stations and no beds", () => {
    const layout = layoutInside([]);
    expect(layout.stations).toEqual([]);
    expect(layout.beds).toEqual([]);
    expect(layout.agentsWithoutStation).toBe(0);
  });

  it("more agents than stations: the first ten are seated and the room says how many it left out", () => {
    const layout = layoutFor(STATIONS_AT_MOST + 3);
    expect(layout.stations).toHaveLength(STATIONS_AT_MOST);
    expect(layout.agentsWithoutStation).toBe(3);
    expect(layout.beds).toHaveLength(STATIONS_AT_MOST / AGENTS_PER_BUNK);
    expect(layout.stations.map((place) => place.station)).toEqual(
      layoutFor(STATIONS_AT_MOST).stations.map((place) => place.station),
    );
  });
});
