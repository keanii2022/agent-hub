import { crewWindowOf, newestReadingOf, type WindowUse } from "./window-budget";

/** GET /api/usage: the newest usage readings the hub already has. It never asks the account or starts Claude. */

export type UsageRead = { used: number; resetsAt: string | null; readAt: string | null };
export type PhoneUsage = { window: (UsageRead & { crewStopsAt: number }) | null; week: UsageRead | null };

function timeOf(ms: number): string | null {
  const time = new Date(ms);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

function readOf(reading: WindowUse | null): UsageRead | null {
  if (reading === null) return null;
  return { used: Math.min(Math.max(reading.used, 0), 1), resetsAt: timeOf(reading.resetsAt * 1000), readAt: reading.readAt ?? null };
}

export function phoneUsageOf(chatsFolder: string, now: Date): PhoneUsage {
  const window = readOf(newestReadingOf(chatsFolder, "five_hour"));
  const crew = crewWindowOf(chatsFolder, now);
  return {
    // Once the owner pushes the crew past its share, only the end of the window stops it.
    window: window === null ? null : { ...window, crewStopsAt: crew.pushed ? 1 : crew.share },
    week: readOf(newestReadingOf(chatsFolder, "seven_day")),
  };
}
