/** The wires from a member's head to the live chat lines: chin to their newest line, chest to yours. */

const SVG_NS = "http://www.w3.org/2000/svg";
// The chibi figures are mostly head, so the chin sits about a third of the way down the body box.
const CHIN = 0.36;
const CHEST = 0.52;
const BUBBLE_INSET_PX = 16;

let svg = null;
let embers = null;
let wires = null;
let shown = false;

function wireIn(parent) {
  const line = document.createElementNS(SVG_NS, "path");
  const spark = document.createElementNS(SVG_NS, "path");
  line.classList.add("wire");
  spark.classList.add("wire-spark");
  parent.append(line, spark);
  return { line, spark, d: "" };
}

function build() {
  svg = document.createElementNS(SVG_NS, "svg");
  svg.classList.add("chat-wires");
  svg.setAttribute("aria-hidden", "true");
  wires = { them: wireIn(svg), you: wireIn(svg) };
  wires.them.spark.classList.add("them");
  embers = document.createElement("div");
  embers.className = "chat-embers";
  embers.setAttribute("aria-hidden", "true");
  embers.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
  document.body.append(svg, embers);
}

function curveOf(from, to) {
  if (!to) return "";
  const midY = ((from.y + to.y) / 2).toFixed(1);
  const fx = from.x.toFixed(1);
  const tx = to.x.toFixed(1);
  return `M${fx} ${from.y.toFixed(1)} C${fx} ${midY} ${tx} ${midY} ${tx} ${to.y.toFixed(1)}`;
}

function draw(wire, from, to) {
  const d = curveOf(from, to);
  if (d === wire.d) return;
  wire.d = d;
  wire.line.setAttribute("d", d);
  wire.spark.setAttribute("d", d);
}

/** Where a wire lands on a line's bubble, or null when the bubble is scrolled out of sight. */
function landingOf(line, view, side) {
  if (!line) return null;
  const box = line.getBoundingClientRect();
  if (box.bottom < view.top || box.top > view.bottom || box.height === 0) return null;
  return { x: side === "left" ? box.left + BUBBLE_INSET_PX : box.right - BUBBLE_INSET_PX, y: box.top + 2 };
}

function hide() {
  if (!shown) return;
  shown = false;
  svg.style.opacity = "0";
  svg.classList.remove("thinking");
  embers.classList.remove("shown");
}

/** Runs every frame. `head` is the focused member's on-screen body box, or null when nobody is up close. */
export function drawWires(head, panel, amount) {
  if (!svg) build();
  const list = head && panel ? panel.querySelector(".lines") : null;
  if (!list) return hide();
  const listBox = list.getBoundingClientRect();
  const panelBox = (panel.closest(".focus") ?? panel).getBoundingClientRect();
  const view = { top: Math.max(listBox.top, panelBox.top), bottom: Math.min(listBox.bottom, panelBox.bottom) };
  const themLine = [...list.querySelectorAll(".line.them")].pop();
  const youLine = [...list.querySelectorAll(".line.you")].pop();
  const themTo = landingOf(themLine, view, "left");
  const youTo = landingOf(youLine, view, "right");
  const thinking = themLine?.classList.contains("thinking") ?? false;
  if (!themTo && !youTo && !thinking) return hide();

  const middle = (head.left + head.right) / 2;
  const tall = head.bottom - head.top;
  draw(wires.them, { x: middle, y: head.top + CHIN * tall }, themTo);
  draw(wires.you, { x: middle, y: head.top + CHEST * tall }, youTo);

  shown = true;
  const opacity = Math.min(1, Math.max(0, (amount - 0.5) * 2));
  svg.style.opacity = String(opacity);
  svg.classList.toggle("thinking", thinking);
  embers.classList.toggle("shown", thinking && opacity > 0);
  if (thinking) {
    embers.style.opacity = String(opacity);
    embers.style.transform = `translate(${(middle + tall * 0.18).toFixed(1)}px, ${(head.top + 4).toFixed(1)}px)`;
  }
}
