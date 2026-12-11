import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { tunnelLinkOf } from "../../lib/village/chat";
import { pinnedLinkOf, unpinLink } from "../../scripts/hub/pinned-link";
import type { ChatTurn } from "../../scripts/hub/talk-to-house";

// Step 60b: a tunnel link in a crew reply pins at the top of the house's chat.

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function chatsFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-pin-"));
  folders.push(folder);
  return folder;
}

function reply(text: string): ChatTurn {
  return { who: "agent", agent: "hexx", label: "Hexx · builder", text };
}

const FIRST = "https://quiet-river-maple-stone.trycloudflare.com";
const SECOND = "https://mac.tail1234.ts.net:8443/approval-desk";

describe("finding a tunnel link", () => {
  it("finds cloudflared, Tailscale and ngrok links, without trailing punctuation", () => {
    expect(tunnelLinkOf(`Here you go:\n${FIRST}\n`)).toBe(FIRST);
    expect(tunnelLinkOf(`Open ${SECOND}.`)).toBe(SECOND);
    expect(tunnelLinkOf("(https://abc-12.ngrok-free.app/path?x=1)")).toBe("https://abc-12.ngrok-free.app/path?x=1");
    expect(tunnelLinkOf(`old ${FIRST} then new **${SECOND}**`)).toBe(SECOND);
  });

  it("ignores plain web links, http, and lookalike hosts", () => {
    expect(tunnelLinkOf("see https://github.com/x and http://a.trycloudflare.com")).toBeNull();
    expect(tunnelLinkOf("https://trycloudflare.com.evil.example/x")).toBeNull();
  });
});

describe("the pinned link", () => {
  it("pins the newest link a finished reply gave and keeps it in <house>.pinned.json", () => {
    const folder = chatsFolder();
    const turns: ChatTurn[] = [reply(`link: ${FIRST}`), { who: "you", text: "thanks" }, reply("All good.")];
    expect(pinnedLinkOf(folder, "kite-shop", turns, false)).toBe(FIRST);
    expect(JSON.parse(readFileSync(join(folder, "kite-shop.pinned.json"), "utf8"))).toEqual({ link: FIRST, hidden: false });
  });

  it("waits while the reply still runs, so half a link never pins", () => {
    expect(pinnedLinkOf(chatsFolder(), "kite-shop", [reply("https://quiet-riv")], true)).toBeNull();
  });

  it("unpins with the ×, stays unpinned for the same link, and the next link replaces it", () => {
    const folder = chatsFolder();
    const turns = [reply(FIRST)];
    pinnedLinkOf(folder, "kite-shop", turns, false);
    expect(unpinLink(folder, "kite-shop")).toEqual({ unpinned: true });
    expect(pinnedLinkOf(folder, "kite-shop", turns, false)).toBeNull();
    expect(unpinLink(folder, "kite-shop")).toEqual({ unpinned: false });
    expect(pinnedLinkOf(folder, "kite-shop", [...turns, reply(`new one ${SECOND}`)], false)).toBe(SECOND);
  });
});
