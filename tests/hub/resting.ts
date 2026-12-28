import { mkdirSync } from "node:fs";
import { rememberWindowUse } from "../../scripts/hub/window-budget";

/** Claude has hit its 5-hour limit for another hour. */
export function rest(chatsFolder: string, now: Date): void {
  mkdirSync(chatsFolder, { recursive: true });
  const resetsAt = Math.floor(now.getTime() / 1000) + 3600;
  rememberWindowUse(
    chatsFolder,
    JSON.stringify({
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", resetsAt, rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: 1, resetsAt, status: "rejected" } } },
    }),
  );
}
