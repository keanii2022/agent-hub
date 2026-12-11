import { readFileSync, readdirSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { IN_MEMORY_DATABASE, openHubStore } from "../../lib/store";
import { catchUpHub } from "../../lib/hub";
import { INVENTED_PROJECTS, inventedLines } from "./helpers";
import { NETWORK_IS_OFF, keepTheNetworkOff } from "./network-off";

const network = keepTheNetworkOff();

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

describe("the hub with the network off", () => {
  it("H11: the network really is off in these tests", async () => {
    expect(() => net.connect(9, "127.0.0.1")).toThrow(NETWORK_IS_OFF);
    await expect((async () => fetch("http://127.0.0.1:9/"))()).rejects.toThrow(
      NETWORK_IS_OFF,
    );
    expect(network.attempts.splice(0)).toEqual(["opened a connection", "called fetch"]);
  });

  it("H11: the hub starts and takes lines without the network", () => {
    const lines = inventedLines(20);
    const feed = { project: "boxcutter", read: () => ({ lines, refused: [], newestRow: null }) };
    const store = openHubStore(IN_MEMORY_DATABASE);
    catchUpHub({ store, realFeeds: [feed] });

    const stored = store.readLines();
    store.close();
    expect(new Set(stored.map((row) => row.line.project))).toEqual(new Set(INVENTED_PROJECTS));
    expect(network.attempts).toEqual([]);
  });

  it("H11: the hub's own code never reaches for the network or an AI service", () => {
    const reachesOut =
      /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|["'](node:)?(http|https|http2|net|tls|dgram|dns|child_process)["']|https?:\/\//;
    const sources = filesUnder("lib/hub");

    expect(sources.length).toBeGreaterThan(5);
    for (const path of sources) {
      expect(readFileSync(path, "utf8"), path).not.toMatch(reachesOut);
    }
  });
});
