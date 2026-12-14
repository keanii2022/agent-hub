// The ledger docked under the floating village (step 44): every project with
// its step bar and today's commits, drawn by the widget package's ledger in
// the village's font and colours. It is only drawn again when its rows change.

/**
 * Puts the ledger's canvas at the end of `island` and returns `show(news, pixelScale)`.
 * With no rows (no news yet, or a refresh without a ledger) it stays hidden.
 */
export function startLedger(island, village) {
  const page = island.ownerDocument;
  const canvas = page.createElement("canvas");
  canvas.className = "agent-hub-ledger";
  canvas.setAttribute("role", "img");
  canvas.style.marginTop = "6px";
  // The island's own look shows every canvas as a block, which beats the hidden attribute.
  canvas.style.display = "none";
  island.append(canvas);
  let drawn = null;

  return {
    show(news, pixelScale) {
      const rows = village.ledger.ledgerRowsFrom(news);
      const crewWindow = village.ledger.crewWindowFrom(news);
      const key = JSON.stringify({ rows, crewWindow, pixelScale });
      if (key === drawn) return;
      drawn = key;
      canvas.style.display = rows.length === 0 ? "none" : "block";
      if (rows.length === 0) return;
      const surface = village.ledger.ledgerSurface(rows, crewWindow);
      const display = village.engine.createDisplay(canvas, surface.width, surface.height);
      display.setPixelScale(pixelScale);
      display.present(surface);
      canvas.setAttribute("aria-label", village.ledger.describeLedger(rows, crewWindow));
    },
  };
}
