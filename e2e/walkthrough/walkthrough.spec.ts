import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHubStore } from "../../lib/store";
import { bootHub, iPhone15, PHONE_PROJECT, REPO, type BootedHub } from "../break-phone/boot";
import { SCENES, type Scene } from "./script";

// A narrated walkthrough video of the hub on a phone, on the invented test hub
// (never the real data/). Only runs with WALKTHROUGH=1, from scripts/walkthrough/make-video.sh,
// which speaks script.ts first: each screen is held as long as its narration, and the
// moment each scene starts is written to the timeline so the voice lands on it.

const PAGE = "/phone/versions/home/index.html";
const BUILD = join(REPO, "docs", "walkthrough", "build");
const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";

let hub: BootedHub;
let videoStart = 0;
let shown = 0;
const timeline: { id: string; at: number }[] = [];
const spoken: Record<string, number> = existsSync(join(BUILD, "durations.json")) ? JSON.parse(readFileSync(join(BUILD, "durations.json"), "utf8")) : {};

test.skip(!process.env.WALKTHROUGH, "set WALKTHROUGH=1 to record the walkthrough");
test.use({ ...iPhone15, viewport: { width: 390, height: 844 }, video: { mode: "on", size: { width: 780, height: 1688 } }, actionTimeout: 20_000 });

function writeSchool(root: string): void {
  const school = join(root, "data", "crew-school");
  const today = new Date().toISOString().slice(0, 10);
  const at = new Date().toISOString();
  mkdirSync(join(school, "sora", "creations"), { recursive: true });
  writeFileSync(join(school, "sora", "learned.md"), `# sora\n\n## ${today} Quiet motion\nTitle: Quiet motion\nSource: a book on motion design.\n\n## 2026-12-10 five-second-test\n\nShow a screen for five seconds, then ask what it was for.\n`);
  writeFileSync(join(school, "sora", "goals.json"), JSON.stringify([{ goal: "Ship a calm screen", kind: "my own growth", steps: 4, done: 2, updated: today }]));
  writeFileSync(join(school, "sora", "used.jsonl"), lines({ at, run: "run-sora-1", lesson: "Quiet motion", how: "Slowed the card animation.", project: PHONE_PROJECT, result: "caught 2 jumpy screens" }));
}

function writeAsk(root: string, id = "walk-ask-1"): void {
  const store = openHubStore(join(root, "data", "hub.sqlite"));
  try {
    store.addLines([
      {
        project: PHONE_PROJECT,
        agent: "mars",
        request: "POST-1",
        step: "gate",
        status: "needs_human",
        when: new Date().toISOString(),
        demo: false,
        id,
        what: "Post the launch note?",
        choices: [
          { id: "approve", label: "Post it" },
          { id: "edit", label: "Change it" },
          { id: "reject", label: "Not yet" },
        ],
        details: { title: "Launch post", draft: "Kites are back for spring.", kind: "post", notesNeededFor: ["edit"] },
      },
    ]);
  } finally {
    store.close();
  }
}

function classroomOf(soraTier = 1) {
  const now = Date.now();
  const iso = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
  const exams = (verdict: string, runs: number) => ({ verdict, comparedOn: runs > 0 ? { checks: "v1", model: "haiku" } : null, series: runs > 0 ? [{ checks: "v1", model: "haiku", runs: Array.from({ length: runs }, (_, at) => ({ at: iso(9 - at), score: 0.5 + at / 10, passed: 3 + at, total: 6 })), verdict }] : [] });
  const stage = { name: "Pre-K", band: "Early", since: "2026-12-16T08:00:00.000Z" };
  const checkpoint = { start: "2027-01-13", end: "2027-01-19", open: false };
  return {
    crew: [
      { name: "mello", level: 1, provenUses: 2, levelStartsAt: 1, nextLevelAt: 4, stage, tier: 1, checkpoint, goals: [{ id: "catch-more", goal: "Catch more real bugs", kind: "for Keani", steps: 3, done: 0, proof: [] }], exams: exams("not enough yet", 1), thenVsNow: [{ at: iso(1), newer: "creations/review-map", older: "creations/first-pass.md", winner: "unsure", why: "First read picked newer: x. Second read picked older: y.", model: "haiku", judge: "jig", tooSoon: true }] },
      { name: "neo", level: 0, provenUses: 0, levelStartsAt: 0, nextLevelAt: 1, stage, tier: 1, checkpoint, goals: [], exams: exams("not enough yet", 0), thenVsNow: [] },
      {
        name: "sora",
        level: 1,
        provenUses: 2,
        levelStartsAt: 1,
        nextLevelAt: 4,
        goals: [
          { id: "calm-screen", goal: "Ship a calm screen", kind: "for Keani", steps: 4, done: 2, proof: [{ at: iso(6), goal: "calm-screen", kind: "creation", ref: "creations/five-second-test", note: "Made creations/five-second-test at school." }, { at: iso(0.2), goal: "calm-screen", kind: "job", ref: "run-1a2b3c4d", note: "Used a lesson on a real job (run run-1a2b3c4d)." }] },
          { id: "model-3d", goal: "Model a real object in 3D", kind: "my own growth", steps: 5, done: 1, proof: [{ at: iso(2), goal: "model-3d", kind: "exam", ref: "2026-12-14T10:00:00Z", note: "Passed every task." }] },
        ],
        exams: exams("better", 3),
        thenVsNow: [{ at: iso(0.5), newer: "creations/five-second-test", older: "creations/ux-laws", winner: "newer", why: "The newer piece is a usable layout with a clear first read, while the older one is a generic checklist.", model: "haiku", judge: "mello", tooSoon: false }],
        stage,
        tier: soraTier,
        checkpoint,
        reportCard: {
          at: "2026-12-16T22:43:24.556Z",
          window: { name: "Window 1", start: "2026-12-16T08:00:00.000Z", end: "2027-01-13T08:00:00.000Z" },
          goals: [
            { id: "calm-screen", goal: "Ship a calm screen", mark: "developing", label: "developing", done: 2, steps: 4 },
            { id: "model-3d", goal: "Model a real object in 3D", mark: "beginning", label: "beginning", done: 1, steps: 5 },
          ],
        },
        folder: "# Sora: lifelong folder\n\nRole: Designer. Level 1.\nStage: Pre-K (Early), since 2026-12-16.\n\n## Strengths\n- Newest work beat older work in a blind judging\n\n## Stage record (kept for life)\n\n### Pre-K (Early): 2026-12-16 to now\nBest work:\n- Ship a calm screen: creations/five-second-test (creation, 2026-12-16)\n",
      },
    ],
    conference: {
      window: "window-1",
      at: "2026-12-16T22:43:24.556Z",
      text: "Mello is in Pre-K. As our Reviewer, they're at level 1. No new proof of growth this window. Next goal: Catch more real bugs, 0 of 3 steps done.\n\nNeo is in Pre-K. As our Sensei, they're at level 0. Nothing stuck right now.\n\nSora is in Pre-K. As our Designer, they're at level 1. Got better at Ship a calm screen with 2 new steps. Next goal: Ship a calm screen, 2 of 4 steps done.",
    },
  };
}

function sceneOf(id: string): Scene {
  const scene = SCENES.find((one) => one.id === id);
  if (!scene) throw new Error(`no scene ${id}`);
  return scene;
}

/** Marks the scene's start for the voice track and holds it as long as its narration. */
async function hold(page: Page, scene: Scene): Promise<void> {
  timeline.push({ id: scene.id, at: Date.now() - videoStart });
  console.log(`scene ${scene.id}`);
  const seconds = spoken[scene.id] ?? scene.say.split(/\s+/).length / 2.6;
  await page.waitForTimeout(Math.round(seconds * 1000) + 700);
}

// The screen recording runs slower than the wall clock, so make-video.sh finds where each
// scene starts in the video itself: a tiny corner square cycles red, green, blue per scene.
const TAG_COLORS = ["#ff0000", "#00ff00", "#0000ff"];
const tagOf = (index: number) => `<div id="walk-tag" style="position:fixed;left:0;top:0;width:6px;height:6px;z-index:2147483647;background:${TAG_COLORS[index % 3]}"></div>`;

/** Puts the scene's caption card on the page (part of the video), then holds it. */
async function say(page: Page, id: string): Promise<void> {
  const scene = sceneOf(id);
  shown += 1;
  await page.evaluate(
    ({ title, how, count, color, mark }) => {
      // The hub's CSP blocks style attributes in HTML, so every style goes through .style.
      const make = (css: string, text = "") => {
        const box = document.createElement("div");
        box.style.cssText = css;
        box.textContent = text;
        return box;
      };
      document.getElementById("walk-caption")?.remove();
      document.getElementById("walk-tag")?.remove();
      const tag = make(`position:fixed;left:0;top:0;width:6px;height:6px;z-index:2147483647;background:${color}`);
      tag.id = "walk-tag";
      const card = make("position:fixed;left:10px;right:10px;bottom:14px;z-index:2147483647;pointer-events:none;padding:12px 16px 13px;border-radius:20px;background:rgba(16,13,24,.9);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.14);box-shadow:0 0 28px rgba(150,120,255,.28),0 10px 30px rgba(0,0,0,.5);color:#f4f1fa;font:15px/1.38 -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif");
      card.id = "walk-caption";
      card.setAttribute("aria-hidden", "true");
      const top = make("display:flex;justify-content:space-between;align-items:baseline");
      const counter = make("font-size:12px;opacity:.6", count);
      top.append(make("font-size:19px;font-weight:650;text-shadow:0 0 14px rgba(170,140,255,.55)", title), counter);
      if (mark) {
        const option = mark === "option";
        top.prepend(make(`flex:none;margin-right:10px;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:750;letter-spacing:.06em;color:${option ? "#0d1a10" : "#f4f1fa"};background:${option ? "#9fd3a8" : "rgba(255,255,255,.16)"}`, option ? "IF YOU PICK IT" : "NOW"));
        top.style.justifyContent = "flex-start";
        counter.style.marginLeft = "auto";
        if (option) card.style.borderColor = "#9fd3a8";
      }
      card.append(top);
      if (how) card.append(make("margin-top:5px;color:#d9d1f2", how));
      document.body.append(tag, card);
    },
    { title: scene.title, how: scene.how, count: `${shown} / ${SCENES.length}`, color: TAG_COLORS[timeline.length % 3], mark: scene.mark },
  );
  await hold(page, scene);
}

/** A full-screen card in Home's night look, for the parts that live on the Mac. */
async function slate(page: Page, id: string): Promise<void> {
  const scene = sceneOf(id);
  shown += 1;
  const items = (scene.slate ?? []).map((line) => `<li>${line}</li>`).join("");
  // The hub's own pages forbid inline styles, so slates are drawn on a blank page.
  if (page.url() !== "about:blank") await page.goto("about:blank");
  await page.setContent(`${tagOf(timeline.length)}<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:radial-gradient(120% 80% at 50% 20%,#2a2140 0%,#120f1b 55%,#0a0810 100%);color:#f4f1fa;font:17px/1.45 -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif"><div style="width:330px;padding:24px 22px;border-radius:26px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);animation:breathe 4s ease-in-out infinite"><div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;opacity:.55;margin-bottom:6px">${shown} / ${SCENES.length}</div><div style="font-size:26px;font-weight:700;text-shadow:0 0 18px rgba(170,140,255,.6);margin-bottom:12px">${scene.title}</div><ul style="margin:0;padding-left:18px;display:grid;gap:9px">${items}</ul></div><style>@keyframes breathe{0%,100%{box-shadow:0 0 40px rgba(150,120,255,.18)}50%{box-shadow:0 0 70px rgba(150,120,255,.38)}}</style></body>`);
  await hold(page, scene);
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  process.env.HUB_MONEY_FOLDER = mkdtempSync(join(tmpdir(), "walk-money-"));
  hub = await bootHub();
  writeSchool(hub.root);
});
test.afterAll(async () => hub?.close());

test("walkthrough", async ({ page }) => {
  test.setTimeout(20 * 60_000);
  mkdirSync(BUILD, { recursive: true });
  // The recording starts with the page, so the page's own time origin is the video's zero.
  videoStart = await page.evaluate(() => performance.timeOrigin);
  const chat = page.locator("#window");
  const back = () => chat.getByRole("button", { name: "Back to the buddy list" }).click();
  const buddy = (name: string) => page.locator("#buddies .buddy").filter({ has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) });
  await page.route("**/api/classroom", (route) => route.fulfill({ json: classroomOf() }));

  await slate(page, "intro");

  await page.goto(hub.pairLink);
  await page.locator(".house").first().waitFor();
  await say(page, "pair");

  // A phone that last saw Sora with nothing, so their level-up shows once.
  await page.evaluate(() => {
    localStorage.setItem("home-seen-uses", JSON.stringify({ sora: { points: 0, level: 0 } }));
    localStorage.removeItem("home-revealed-uses");
  });
  await page.goto(`${hub.origin}${PAGE}`);
  const reveal = page.locator(".reveal");
  if (await reveal.waitFor({ timeout: 12_000 }).then(() => true, () => false)) {
    await say(page, "levelup");
    await reveal.getByRole("button", { name: "Nice" }).click();
  } else shown += 1;
  await say(page, "home");
  await page.locator("#buddies").scrollIntoViewIfNeeded();
  await say(page, "list");
  await page.evaluate(() => scrollTo(0, 0));

  writeAsk(hub.root);
  const headers = { origin: hub.origin };
  await page.request.post(`${hub.origin}/api/report`, { data: { text: "The chat froze after a send", screen: "chat" }, headers });
  await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers });
  await say(page, "walk");
  await expect(page.locator("#hero-go .caller")).toBeVisible({ timeout: 30_000 });
  await say(page, "face");

  // A level-up that lands late would sit over the floor; close it first.
  if (await reveal.isVisible()) await reveal.getByRole("button", { name: "Nice" }).click();
  await page.locator("#hero-go .caller").click();
  const ask = chat.locator(".ask");
  await ask.waitFor({ timeout: 15_000 });
  await say(page, "ask");
  await ask.getByRole("radio", { name: "Change it" }).click();
  await ask.getByRole("textbox").pressSequentially("Say which day.", { delay: 70 });
  await ask.getByRole("button", { name: /^Send/ }).click();
  await ask.getByRole("button", { name: "Undo" }).click({ timeout: 5000 }).catch(() => null);
  await say(page, "undo");
  await back();

  await buddy("Jig").click();
  const yes = chat.locator(".ask");
  await yes.waitFor({ timeout: 15_000 });
  await yes.getByRole("radio", { name: "Allow" }).click();
  await yes.getByRole("button", { name: /^Send/ }).click();
  await expect(yes.locator(".system")).toHaveText("Jig can go ahead.", { timeout: 15_000 }).catch(() => null);
  await say(page, "yes");
  await back();

  await buddy("C").click();
  await chat.getByRole("tab", { name: "Profile" }).click();
  await say(page, "profile");
  await back();

  await page.locator(".buddy.room").click();
  await chat.getByRole("textbox").pressSequentially("Nice work today", { delay: 60 });
  await chat.getByRole("button", { name: "Send" }).click();
  await say(page, "chat");
  await back();

  const row = page.locator("#buddies .classroom-row");
  await row.scrollIntoViewIfNeeded();
  await say(page, "classroom");
  await row.click();
  const room = chat;
  await room.locator(".desk-name").waitFor({ timeout: 15_000 });
  await say(page, "desks");
  await room.locator(".stand").first().scrollIntoViewIfNeeded();
  await say(page, "school-bar");
  const calm = room.locator(".desk-goal").filter({ hasText: "Ship a calm screen" });
  await calm.scrollIntoViewIfNeeded();
  await calm.locator('.step[data-done="yes"]').first().click();
  await say(page, "goals");
  await say(page, "report");
  const tvn = room.locator(".tvn").first();
  if (await tvn.count()) await tvn.scrollIntoViewIfNeeded();
  await say(page, "tvn");
  const talk = room.locator(".talk");
  await talk.scrollIntoViewIfNeeded();
  await talk.locator(".talk-top").click();
  await say(page, "conference");
  await talk.locator(".talk-top").click();
  await room.locator(".record-toggle").scrollIntoViewIfNeeded();
  await room.locator(".record-toggle").click();
  await room.locator(".record-sheet").scrollIntoViewIfNeeded();
  await say(page, "record");
  await room.locator(".seat", { hasText: "Mello" }).click();
  await page.evaluate(() => scrollTo(0, 0));
  await say(page, "unsure");
  await room.locator(".seat", { hasText: "Neo" }).click();
  await say(page, "new");
  await back();

  await page.goto(`${hub.origin}${PAGE}#classroom`);
  await room.locator(".desk-name").waitFor({ timeout: 15_000 });
  await say(page, "ping");

  for (const id of ["school", "calendar", "report-day", "behind", "calls"]) await slate(page, id);

  // Your calls: each look as it is now, then the option drawn over the real page.
  writeAsk(hub.root, "walk-ask-2");
  await page.goto(`${hub.origin}${PAGE}`);
  await page.locator("#hero-go .caller").waitFor({ timeout: 30_000 });
  if (await reveal.isVisible()) await reveal.getByRole("button", { name: "Nice" }).click();
  await page.evaluate(() => scrollTo(0, 0));
  await say(page, "call1-now");
  await page.evaluate(() => {
    const floor = document.querySelector(".floor");
    if (floor instanceof HTMLElement) floor.style.transform = "scaleX(-1)";
  });
  await say(page, "call1-option");
  await page.evaluate(() => {
    const floor = document.querySelector(".floor");
    if (floor instanceof HTMLElement) floor.style.transform = "";
  });
  await say(page, "call2-now");
  await page.evaluate(() => {
    for (const bust of document.querySelectorAll("#hero-go .caller .standee")) if (bust instanceof HTMLElement) bust.style.visibility = "hidden";
  });
  await say(page, "call2-option");

  await page.unroute("**/api/classroom");
  await page.route("**/api/classroom", (route) => route.fulfill({ json: classroomOf(2) }));
  await page.goto(`${hub.origin}${PAGE}#classroom`);
  await room.locator(".desk-name").waitFor({ timeout: 15_000 });
  await room.locator(".seat", { hasText: "Sora" }).click();
  // The classroom comes in on the home poll, so the extra-help crew shows a beat after load.
  await room.locator('.stand[data-lit="yes"]').waitFor({ timeout: 45_000 });
  await room.locator(".standing").scrollIntoViewIfNeeded();
  await say(page, "call3-now");
  await page.evaluate(() => {
    for (const stand of document.querySelectorAll('.stand[data-lit="yes"]')) if (stand instanceof HTMLElement) delete stand.dataset.lit;
  });
  await say(page, "call3-option");
  await page.evaluate(() => scrollTo(0, 0));
  await room.locator(".seats, .seat").first().scrollIntoViewIfNeeded();
  await say(page, "call4-now");
  await page.evaluate(() => {
    for (const seat of document.querySelectorAll('.seat:not([aria-pressed="true"])')) if (seat instanceof HTMLElement) seat.style.opacity = "0.75";
  });
  await say(page, "call4-option");
  await room.locator(".desk-block h3").first().scrollIntoViewIfNeeded();
  await say(page, "call5-now");
  await page.evaluate(() => {
    for (const label of document.querySelectorAll(".desk-block h3")) if (label instanceof HTMLElement) label.style.color = "var(--dim)";
  });
  await say(page, "call5-option");

  await slate(page, "outro");

  writeFileSync(join(BUILD, "timeline.json"), JSON.stringify(timeline, null, 2));
  await page.close();
  await page.video()?.saveAs(join(BUILD, "screen.webm"));
});
