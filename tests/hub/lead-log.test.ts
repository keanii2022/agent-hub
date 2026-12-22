import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { leadsTodayOf, logLead } from "../../scripts/crew/lead-log";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the lead log the phone reads", () => {
  it("keeps every lead on disk and hands back only today's, oldest first", () => {
    const folder = mkdtempSync(join(tmpdir(), "lead-log-"));
    folders.push(folder);
    const now = new Date(2026, 11, 21, 18, 0);
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString();
    logLead(folder, { at: at(20, 9), board: "BoxCutter leads", name: "Yesterday's", detail: "" });
    logLead(folder, { at: at(21, 9), board: "BoxCutter leads", name: "Cobbler", detail: "shoe repair" });
    logLead(folder, { at: at(21, 10), board: "AI Job Leads", name: "AI evals at Acme", detail: "Yes" });
    expect(leadsTodayOf(folder, now).map((lead) => lead.name)).toEqual(["Cobbler", "AI evals at Acme"]);
  });

  it("is empty before outreach ever ran", () => {
    expect(leadsTodayOf(join(tmpdir(), "no-such-lead-log"), new Date())).toEqual([]);
  });
});
