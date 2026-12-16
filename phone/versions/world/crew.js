// The station's crew as tiny pixel people: one look per agent file, drawn
// straight onto a canvas cell by cell (9 wide, 13 tall), so nothing is loaded.
// A pose only ever reflects what the hub says the agent is doing.

const SPRITE_WIDTH = 9;
const SPRITE_HEIGHT = 13;
const EYE = "#16182a";

/** Colors and one accessory each, so a glance tells who is who. */
const LOOKS = {
  hexx: { skin: "#e8b48a", hair: "#5a3a22", suit: "#f08a3c", trim: "#b85d1e", hat: "hardhat", hatColor: "#ffd34e" },
  sora: { skin: "#c98b62", hair: "#3b2350", suit: "#9b7bf0", trim: "#6c50c4", hat: "beret", hatColor: "#ff8fc0" },
  maya: { skin: "#a8714d", hair: "#2b1d14", suit: "#2fb6a5", trim: "#1d7f73", hat: "long", glasses: true },
  carmina: { skin: "#f0c9a0", hair: "#d9572b", suit: "#57c26b", trim: "#368a47", hat: "goggles", hatColor: "#3f4a5a" },
  mello: { skin: "#d7a27c", hair: "#7a5236", suit: "#4f8ff0", trim: "#2f62b8", glasses: true },
  jig: { skin: "#e3b48f", hair: "#3a2a20", suit: "#8a93a6", trim: "#5c6478", hat: "beanie", hatColor: "#d84a4a", brow: true },
  mars: { skin: "#8d5a3b", hair: "#15110f", suit: "#ff6f61", trim: "#c4463b", hat: "headset", hatColor: "#2a2d3a" },
  neo: { skin: "#e0b088", hair: "#c9c9d6", suit: "#ece6d6", trim: "#2a2a2a", hat: "headband", hatColor: "#e2483f", beard: true },
  "big-bro": { skin: "#b07850", hair: "#121212", suit: "#2b3a67", trim: "#d84a4a", shades: true, tie: true },
  benjamin: { skin: "#f1c7a5", hair: "#6b4a2b", suit: "#e8eef7", trim: "#3d4f6a", hat: "visor", hatColor: "#3fae5a" },
  conductor: { skin: "#dcae86", hair: "#8a8a96", suit: "#25305a", trim: "#c9a24a", hat: "cap", hatColor: "#1b2245", tie: true, beard: true },
};
const STRANGER = { skin: "#d6a882", hair: "#555a6e", suit: "#7d8aa5", trim: "#55607a" };

/** Small talk the crew is known by: shown under a name, never as something they did. */
const KNOWN_FOR = {
  hexx: "builds it to last",
  sora: "makes it look right",
  maya: "finds the facts",
  carmina: "tries to break it",
  mello: "reads every line",
  jig: "asks what could go wrong",
  mars: "gets the word out",
  neo: "teaches the crew",
  "big-bro": "keeps the days in order",
  benjamin: "counts every dollar",
};

/** "Big Bro" or "big-bro" to the agent file's name. */
export function agentKeyOf(name) {
  if (typeof name !== "string") return "";
  const key = name.trim().toLowerCase().replace(/\s+/g, "-");
  return key === "c" ? "carmina" : key;
}

export function lookOf(agent) {
  return LOOKS[agentKeyOf(agent)] ?? STRANGER;
}

export function knownForOf(agent) {
  return KNOWN_FOR[agentKeyOf(agent)] ?? "";
}

export const SPRITE = { width: SPRITE_WIDTH, height: SPRITE_HEIGHT };

/**
 * Draws one crew member with the top-left at (x, y) in canvas pixels.
 * pose: "work" | "wave" | "rest" | "read" | "talk"; frame: 0 or 1.
 * `faceOnly` stops after the head, for chat badges.
 */
export function drawCrew(context, agent, x, y, pose = "rest", frame = 0, faceOnly = false) {
  const look = lookOf(agent);
  const dot = (dx, dy, color, w = 1, h = 1) => {
    context.fillStyle = color;
    context.fillRect(x + dx, y + dy, w, h);
  };

  if (!faceOnly) {
    // legs, body, arms
    dot(2, 11, look.trim, 2, 2);
    dot(5, 11, look.trim, 2, 2);
    dot(2, 7, look.suit, 5, 4);
    if (look.tie) dot(4, 7, look.trim, 1, 3);
    if (agentKeyOf(agent) === "neo") dot(2, 9, look.trim, 5, 1);
    if (agentKeyOf(agent) === "benjamin") {
      dot(2, 7, look.trim, 1, 4);
      dot(6, 7, look.trim, 1, 4);
    }
    if (pose === "work") {
      dot(1, 8, look.suit, 1, 2);
      dot(7, frame === 0 ? 7 : 8, look.suit, 1, 2);
      dot(7, frame === 0 ? 9 : 10, look.skin);
    } else if (pose === "wave") {
      dot(7, 8, look.suit, 1, 2);
      dot(0, frame === 0 ? 4 : 5, look.skin);
      dot(1, frame === 0 ? 5 : 6, look.suit, 1, 2);
    } else if (pose === "read") {
      dot(1, 8, look.suit, 1, 2);
      dot(7, 8, look.suit, 1, 2);
      dot(2, 8, frame === 0 ? "#f4e7c5" : "#efe0b8", 5, 2);
      dot(4, 8, "#c9a86a", 1, 2);
    } else {
      dot(1, 8, look.suit, 1, 3);
      dot(7, 8, look.suit, 1, 3);
    }
  }

  // head
  dot(2, 2, look.skin, 5, 5);
  const closed = pose === "rest" && frame === 1;
  if (closed) {
    dot(3, 4, EYE);
    dot(5, 4, EYE);
  } else {
    dot(3, 3, EYE, 1, 2);
    dot(5, 3, EYE, 1, 2);
  }
  if (pose === "talk" && frame === 1) dot(4, 5, "#7a2e2e");
  if (look.brow) dot(5, 2, EYE);
  if (look.glasses) {
    dot(2, 3, "#dfe8ff");
    dot(4, 3, "#dfe8ff");
    dot(6, 3, "#dfe8ff");
  }
  if (look.shades) dot(2, 3, EYE, 5, 1);
  if (look.beard) dot(3, 6, look.hair, 3, 1);

  // hair, then the hat over it
  dot(2, 1, look.hair, 5, 1);
  dot(2, 2, look.hair, 1, 1);
  dot(6, 2, look.hair, 1, 1);
  switch (look.hat) {
    case "hardhat":
      dot(3, 0, look.hatColor, 3, 1);
      dot(2, 1, look.hatColor, 5, 1);
      dot(1, 2, look.hatColor, 7, 1);
      break;
    case "beret":
      dot(3, 0, look.hatColor, 4, 1);
      dot(2, 1, look.hatColor, 6, 1);
      break;
    case "long":
      dot(1, 2, look.hair, 1, faceOnly ? 5 : 7);
      dot(7, 2, look.hair, 1, faceOnly ? 5 : 7);
      dot(2, 0, look.hair, 5, 1);
      break;
    case "goggles":
      dot(2, 0, look.hair, 5, 1);
      dot(1, 3, look.hatColor, 7, 1);
      dot(3, 3, "#7fe7ff");
      dot(5, 3, "#7fe7ff");
      break;
    case "beanie":
      dot(2, 0, look.hatColor, 5, 2);
      dot(4, -1, "#f4f4f4");
      break;
    case "headset":
      dot(2, 0, look.hair, 5, 1);
      dot(1, 2, look.hatColor, 1, 3);
      dot(7, 2, look.hatColor, 1, 3);
      dot(6, 5, look.hatColor, 1, 1);
      break;
    case "headband":
      dot(2, 2, look.hatColor, 5, 1);
      dot(7, 2, look.hatColor, 1, 2);
      break;
    case "cap":
      dot(2, 0, look.hatColor, 5, 2);
      dot(1, 2, look.hatColor, 7, 1);
      dot(4, 0, "#c9a24a");
      break;
    case "visor":
      dot(1, 2, look.hatColor, 7, 1);
      break;
    default:
      break;
  }
}

/** A face on its own small canvas, for chat bubbles and lists. */
export function faceCanvas(agent, scale = 3) {
  const canvas = document.createElement("canvas");
  canvas.width = SPRITE_WIDTH;
  canvas.height = 8;
  canvas.className = "face";
  canvas.style.width = `${SPRITE_WIDTH * scale}px`;
  canvas.style.height = `${8 * scale}px`;
  canvas.setAttribute("aria-hidden", "true");
  const context = canvas.getContext("2d");
  if (context !== null) drawCrew(context, agent, 0, 1, "rest", 0, true);
  return canvas;
}
