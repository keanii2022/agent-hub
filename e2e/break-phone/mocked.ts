import { expect, type Page } from "@playwright/test";

// Canned /api answers for the phone page, shaped like the real hub:phone's,
// so content and layout can be pushed past what the fake claude can say.
// The page's own files still come from the real server.

export type Turn = { who: "you"; text: string } | { who: "agent"; agent: string; label: string; text: string };
export type Approval = { id: string; words: string; plain?: string; truncated?: boolean; risk?: "read" | "change" | "risky"; why?: string };

export function house(project: string, light = "idle", steps: { done: number; total: number } | null = null) {
  return { project, build: "brick office", light, answering: null as { agent: string; display: string } | null, lastAgent: { agent: "hexx", display: "Hexx" }, steps };
}

export function readOf(project: string, more: Partial<Record<string, unknown>> = {}) {
  return {
    project,
    plan: null,
    turns: [] as Turn[],
    running: false,
    working: null,
    note: null,
    answering: null,
    approvals: [] as Approval[],
    resumable: false,
    lastAgent: { agent: "hexx", display: "Hexx" },
    status: "no git · no server",
    pinned: null,
    ...more,
  };
}

export const agentSaid = (text: string): Turn => ({ who: "agent", agent: "hexx", label: "Hexx", text });

/** Serves `houses` and each house's read from `reads` (or an empty read), and answers POSTs with `posted`. */
export async function mockHub(page: Page, houses: ReturnType<typeof house>[], reads: Record<string, unknown> = {}, posted: (path: string, body: unknown) => unknown = () => ({ sent: true, answered: true })) {
  await page.route("**/api/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (route.request().method() === "POST") return route.fulfill({ json: posted(path, route.request().postDataJSON()) });
    if (path === "/api/houses") return route.fulfill({ json: { houses } });
    if (path === "/api/pulse") return route.fulfill({ json: { pulses: [], glance: null, reports: [] } });
    const project = path.split("/")[3];
    if (path.split("/").length > 4) return route.fulfill({ json: posted(path, null) });
    return route.fulfill({ json: reads[project] ?? readOf(project) });
  });
}

/** Elements sticking out past the right edge of the screen. */
export function sticksOutSideways(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > width) out.push(`page scrollWidth ${document.documentElement.scrollWidth} > ${width}`);
    for (const element of document.querySelectorAll<HTMLElement>("main:not([hidden]) *")) {
      if (element.closest("[hidden]")) continue;
      // A strip built to scroll sideways (the chat's house switcher) may hold items past the edge.
      let scroller = element.parentElement;
      while (scroller !== null && !["auto", "scroll"].includes(getComputedStyle(scroller).overflowX)) scroller = scroller.parentElement;
      if (scroller !== null && scroller !== document.documentElement && scroller !== document.body) continue;
      const box = element.getBoundingClientRect();
      if (box.width === 0) continue;
      if (box.right > width + 0.5 || box.left < -0.5) out.push(`${element.tagName}.${element.className} ${Math.round(box.left)}..${Math.round(box.right)}`);
    }
    return out.slice(0, 5);
  });
}

export async function expectNoSidewaysOverflow(page: Page): Promise<void> {
  expect(await sticksOutSideways(page)).toEqual([]);
}
