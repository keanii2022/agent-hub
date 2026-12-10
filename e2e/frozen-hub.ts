import { expect, type Locator } from "@playwright/test";

/**
 * The one moment the hub is frozen at for every browser test. In the invented
 * test village (e2e/fixture-village.ts) boxcutter has all three agents in, two
 * working and one waiting on two asks, one of them urgent.
 */
export const FROZEN_HUB_MOMENT = "2026-10-05T14:07:30Z";

/** The shared test hub's own record, inside the ignored data folder, rewritten before every start. */
export function frozenHubRecord(port: string): string {
  return `data/e2e/frozen-hub-${port}/hub.sqlite`;
}

/**
 * Waits until the picture shows the frozen hub's news. Fails in plain words
 * when the hub is running live, which happens when a hub was already up on
 * this port before the tests started.
 */
export async function expectTheFrozenVillage(canvas: Locator): Promise<void> {
  await expect(
    canvas,
    "The village is not showing the frozen moment. Stop any hub already running on this port, so the tests can start their own frozen one.",
  ).toHaveAttribute("data-village-as-of", FROZEN_HUB_MOMENT);
}
