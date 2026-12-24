import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { drawnBoxes, roomOf, settle, shownNames } from "./stage-kit";

// The Hall on the 3D home (phone/versions/stage/), its own building since step 167: a tall sheet with the whole
// topic, who said each line, the topic's name and New topic, and a full chat
// that grows in place instead of leaving for the old hub. The hall is answered
// here, so no real reply ever starts. HALL_SHOTS=<folder> saves screenshots.

const PAGE = "/phone/versions/stage/index.html";
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

const turnsOf = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    index % 2 === 0
      ? { who: "you", text: `Thinking out loud, part ${index / 2 + 1}: what would a shirt line look like?`, at: `2026-12-19T10:${String(index).padStart(2, "0")}:00Z` }
      : { who: "agent", agent: index % 4 === 1 ? "neo" : "sora", text: `Here's a take on part ${(index + 1) / 2}: start with three designs and see what sells.`, at: `2026-12-19T10:${String(index).padStart(2, "0")}:30Z` },
  );

const hallNow = (title: string, turns: unknown[]) => ({
  topic: { id: title, title, startedAt: "2026-12-19T10:00:00Z" },
  turns,
  answering: false,
  roster: [],
  topics: [],
});

type Reaction = { agent: string; line: string; reaction: string; words: string };

async function openStage(page: Page): Promise<{ problems: string[]; newTopics: number[]; deskSent: string[]; reactions: Reaction[] }> {
  const newTopics: number[] = [];
  const reactions: Reaction[] = [];
  await page.route("**/api/hall/react", (route) => {
    const sent = route.request().postDataJSON() as Reaction;
    reactions.push(sent);
    return route.fulfill({ json: { kept: true, to: sent.agent === "neo" ? "Neo" : "Sora" } });
  });
  const deskSent: string[] = [];
  let desk: { turns: unknown[]; answering: boolean } = { turns: [], answering: false };
  await page.route("**/api/hall/desk", (route) => route.fulfill({ json: desk }));
  await page.route("**/api/hall/desk-send", (route) => {
    const { text } = route.request().postDataJSON() as { text: string };
    deskSent.push(text);
    desk = { turns: [...desk.turns, { who: "you", text, at: "2026-12-20T10:00:00Z" }, { who: "desk", text: "On it. Handed: the shirt mockups to Sora", at: "2026-12-20T10:00:05Z" }], answering: false };
    return route.fulfill({ json: { sent: true } });
  });
  let hall = hallNow("Shirt ideas", turnsOf(16));
  await page.route("**/api/hall", (route) => route.fulfill({ json: hall }));
  await page.route("**/api/hall/private", (route) =>
    route.fulfill({ json: { chats: { sora: { answering: false, turns: [{ who: "you", text: "How's the shirt line?", at: "2026-12-19T10:00:00Z" }, { who: "agent", text: "Three designs in.", at: "2026-12-19T10:00:30Z" }] } } } }),
  );
  await page.route("**/api/hall/new", (route) => {
    newTopics.push(1);
    hall = hallNow("New topic", []);
    return route.fulfill({ json: hall });
  });
  await page.goto(hub.pairLink);
  // The pair link pairs on the door page, then lands on the stage.
  await page.waitForURL(`**${PAGE}`);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${message.text()} ${message.location().url}`);
  });
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".tag[data-agent]")).toHaveCount(10);
  return { problems, newTopics, deskSent, reactions };
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.HALL_SHOTS) return;
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(process.env.HALL_SHOTS, `${name}.png`) });
}

const panel = (page: Page) => page.locator("#focus");
const openHall = (page: Page) => page.getByRole("button", { name: "Hall, the whole crew" }).click();
async function openMember(page: Page, name: string): Promise<void> {
  await page.locator(".tag[data-agent]").filter({ hasText: new RegExp(`^${name}$`) }).focus();
  await page.keyboard.press("Enter");
}
async function onTheStage(page: Page): Promise<void> {
  await page.waitForTimeout(300);
  expect(new URL(page.url()).pathname).toBe(PAGE);
}

test.describe("on a phone", () => {
  test.use({ ...iPhone15 });

  test("the Hall opens tall, names its topic and every speaker, and keeps the whole topic", async ({ page }) => {
    const { problems } = await openStage(page);
    await openHall(page);
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).locator(".hall-topic")).toHaveText("Shirt ideas");
    await expect(panel(page).getByRole("button", { name: "New topic" })).toBeVisible();
    await expect(panel(page).locator(".line")).toHaveCount(16);
    await expect(panel(page).locator(".line-who").first()).toHaveText("You");
    await expect(panel(page).locator(".line.them .line-who").first()).toHaveText("Neo");
    await expect(panel(page).locator(".line.them .line-who").nth(1)).toHaveText("Sora");
    await page.waitForTimeout(500);
    const box = await panel(page).boundingBox();
    const height = page.viewportSize()?.height ?? 0;
    expect(box !== null && box.height >= height * 0.7).toBe(true);
    await expect(panel(page).locator(".line").last()).toBeInViewport();
    await shoot(page, "phone-hall");
    expect(problems).toEqual([]);
  });

  test("tapping the Hall building itself opens the same tall Hall", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { problems } = await openStage(page);
    const name = await page.getByRole("button", { name: "Hall, the whole crew" }).boundingBox();
    expect(name).not.toBeNull();
    await page.waitForTimeout(800);
    // The name sits on the ground in front of the steps; just above it is the building.
    await page.mouse.click(name!.x + name!.width / 2, name!.y - 30);
    await expect(page.locator("#focus-name")).toHaveText("Hall");
    await expect(panel(page).locator(".hall-topic")).toHaveText("Shirt ideas");
    await expect(panel(page).getByRole("textbox", { name: "Message the crew" })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test("the Desk side is a chat with the orchestrator, and a sent line lands there", async ({ page }) => {
    const { problems, deskSent } = await openStage(page);
    await openHall(page);
    await expect(panel(page).getByRole("tab", { name: "Crew" })).toHaveAttribute("aria-selected", "true");
    await panel(page).getByRole("tab", { name: "Desk" }).click();
    await expect(panel(page).getByRole("tab", { name: "Desk" })).toHaveAttribute("aria-selected", "true");
    await expect(panel(page).locator(".hall-topic")).toHaveCount(0);
    const field = panel(page).getByRole("textbox", { name: "Message the desk" });
    await field.fill("plan the shirt line");
    await panel(page).getByRole("button", { name: "Send" }).click();
    await expect(panel(page).locator(".line.you .line-words")).toHaveText("plan the shirt line");
    await expect(panel(page).locator(".line.them .line-who")).toHaveText("Desk");
    expect(deskSent).toEqual(["plan the shirt line"]);
    await shoot(page, "phone-desk");
    await panel(page).getByRole("tab", { name: "Crew" }).click();
    await expect(panel(page).locator(".hall-topic")).toHaveText("Shirt ideas");
    expect(problems).toEqual([]);
  });

  test("a 👍 or a \"That's off\" under a crew line goes back to whoever said it", async ({ page }) => {
    const { problems, reactions } = await openStage(page);
    await openHall(page);
    await expect(panel(page).locator(".line.them").last().locator(".line-react")).toBeInViewport();
    await shoot(page, "phone-hall-react-buttons");
    const neo = panel(page).locator(".line.them").first();
    await expect(panel(page).locator(".line.you .line-react")).toHaveCount(0);
    await neo.getByRole("button", { name: "Good line from Neo" }).click();
    await expect(neo.locator(".line-react-sent")).toHaveText("Sent to Neo's training");
    const sora = panel(page).locator(".line.them").nth(1);
    await sora.getByRole("button", { name: "That's off" }).click();
    await sora.getByRole("textbox", { name: "What's off about Sora's line" }).fill("too generic");
    await sora.getByRole("button", { name: "Send" }).click();
    await expect(sora.locator(".line-react-sent")).toHaveText("Sent to Sora's training");
    expect(reactions).toEqual([
      { agent: "neo", line: "Here's a take on part 1: start with three designs and see what sells.", reaction: "up", words: "" },
      { agent: "sora", line: "Here's a take on part 2: start with three designs and see what sells.", reaction: "off", words: "too generic" },
    ]);
    await shoot(page, "phone-hall-reactions");
    expect(problems).toEqual([]);
  });

  test("New topic starts a fresh one in place", async ({ page }) => {
    const { problems, newTopics } = await openStage(page);
    await openHall(page);
    await panel(page).getByRole("button", { name: "New topic" }).click();
    await expect(panel(page).locator(".hall-topic")).toHaveText("No topic yet");
    await expect(panel(page)).toContainText("Say hi. The whole crew hears it.");
    expect(newTopics).toHaveLength(1);
    expect(problems).toEqual([]);
  });

  test("Open full chat fills the screen on the stage, never the old hub, and Smaller puts it back", async ({ page }) => {
    const { problems } = await openStage(page);
    await openHall(page);
    await panel(page).getByRole("link", { name: "Open full chat" }).click();
    await onTheStage(page);
    await expect(panel(page)).toHaveClass(/\bfull\b/);
    const box = await panel(page).boundingBox();
    const size = page.viewportSize();
    expect(box !== null && size !== null && box.height >= size.height - 2 && box.width >= size.width - 2).toBe(true);
    await expect(panel(page).locator(".hall-topic")).toHaveText("Shirt ideas");
    await expect(panel(page).getByRole("textbox", { name: "Message the crew" })).toBeInViewport();
    await shoot(page, "phone-hall-full");
    await panel(page).getByRole("button", { name: "Smaller" }).click();
    await expect(panel(page)).not.toHaveClass(/\bfull\b/);
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    await openHall(page);
    await expect(panel(page)).not.toHaveClass(/\bfull\b/);
    expect(problems).toEqual([]);
  });

  test("an agent's Talk opens full screen the same way", async ({ page }) => {
    const { problems } = await openStage(page);
    await openMember(page, "Sora");
    await expect(page.locator("#focus-name")).toHaveText("Sora");
    await panel(page).getByRole("link", { name: "Open full chat" }).click();
    await onTheStage(page);
    await expect(panel(page)).toHaveClass(/\bfull\b/);
    await expect(panel(page).getByRole("tab", { name: "Talk" })).toHaveAttribute("aria-selected", "true");
    await expect(panel(page).locator(".line.them .line-who").first()).toHaveText("Sora");
    await expect(panel(page).getByRole("textbox", { name: "Message Sora" })).toBeInViewport();
    await shoot(page, "phone-talk-full");
    expect(problems).toEqual([]);
  });
});

test.describe("on a Mac", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the Hall and a full chat stay roomy on a wide screen", async ({ page }) => {
    const { problems } = await openStage(page);
    await openHall(page);
    await expect(panel(page).locator(".hall-topic")).toHaveText("Shirt ideas");
    await page.waitForTimeout(500);
    const box = await panel(page).boundingBox();
    expect(box !== null && box.height >= 900 * 0.7 && box.y >= 0).toBe(true);
    await shoot(page, "mac-hall");
    await panel(page).getByRole("link", { name: "Open full chat" }).click();
    await onTheStage(page);
    await expect(panel(page)).toHaveClass(/\bfull\b/);
    await shoot(page, "mac-hall-full");
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    await openMember(page, "Sora");
    await panel(page).getByRole("link", { name: "Open full chat" }).click();
    await expect(panel(page)).toHaveClass(/\bfull\b/);
    await shoot(page, "mac-talk-full");
    expect(problems).toEqual([]);
  });
});

for (const size of [{ width: 402, height: 714 }, { width: 402, height: 874 }, { width: 375, height: 667 }, { width: 430, height: 932 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test.describe(`at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, reducedMotion: "reduce" });

    test("with the Hall open the whole crew stands between the top buttons and the sheet", async ({ page }) => {
      await openStage(page);
      await settle(page);
      await openHall(page);
      await expect(panel(page)).toBeVisible();
      await page.waitForTimeout(500);
      await settle(page);
      await shoot(page, `hall-crew-${size.width}x${size.height}`);
      const { topBottom } = await roomOf(page);
      const sheetTop = (await panel(page).boundingBox())!.y;
      const crew = (await drawnBoxes(page)).filter((each) => each.kind === "member");
      expect(crew).toHaveLength(10);
      expect(crew.filter((each) => each.top < topBottom || each.bottom > sheetTop).map((each) => `${each.name} ${Math.round(each.top)}-${Math.round(each.bottom)}, room ${topBottom}-${sheetTop}`)).toEqual([]);
      const names = (await shownNames(page)).filter((each) => each.kind === "crew");
      expect(names.filter((each) => each.bottom > sheetTop).map((each) => each.text)).toEqual([]);
    });

    test("switching between Talk and Jobs moves neither the panel nor the person", async ({ page }) => {
      await openStage(page);
      await settle(page);
      await openMember(page, "Sora");
      const standing = async () => {
        await page.waitForTimeout(700);
        const box = (await panel(page).boundingBox())!;
        const sora = (await drawnBoxes(page)).find((each) => each.name === "Sora")!;
        return [box.y, box.height, sora.top, sora.bottom].map(Math.round);
      };
      const onTalk = await standing();
      await expect(panel(page).getByRole("textbox", { name: "Message Sora" })).toBeInViewport();
      await shoot(page, `talk-${size.width}x${size.height}`);
      await panel(page).getByRole("tab", { name: "Jobs" }).click();
      expect(await standing()).toEqual(onTalk);
      await shoot(page, `jobs-${size.width}x${size.height}`);
      await panel(page).getByRole("tab", { name: "Talk" }).click();
      expect(await standing()).toEqual(onTalk);
      await expect(panel(page).locator(".line").last()).toBeInViewport({ ratio: 0.95 });
    });
  });
}
