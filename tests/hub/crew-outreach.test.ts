import { describe, expect, it } from "vitest";
import { CHAT_APPROVALS_VARIABLE, chatApprovalsPlaceFrom } from "../../scripts/hub/chat-approvals";
import { OUTREACH_SLOTS } from "../../scripts/hub/crew-clock";
import { PERMISSION_PROMPT_TOOL } from "../../scripts/hub/talk-to-house";
import {
  BOXCUTTER_BOARD,
  BOXCUTTER_HALF,
  HARD_LINES,
  JOBS_HALF,
  JOB_BOARDS,
  LEADS_A_DAY,
  outreachArgsOf,
  propertyValueOf,
  rawLeadsOf,
  runOutreach,
  toAsk,
  type Notion,
  type OutreachWorld,
} from "../../scripts/crew/outreach";
import packageJson from "../../package.json";

type Call = { method: string; path: string; body?: { filter?: Record<string, unknown>; parent?: { data_source_id: string }; properties?: Record<string, unknown> } };

const JOB_SCHEMA = { properties: { Role: { type: "title" }, Company: { type: "rich_text" }, Link: { type: "url" }, "Fit 1-5": { type: "number" }, "Remote?": { type: "checkbox" }, Status: { type: "select" }, "Date found": { type: "date" } } };
const BOXCUTTER_SCHEMA = { properties: { Business: { type: "title" }, "Draft subject": { type: "rich_text" }, "Draft email": { type: "rich_text" }, Status: { type: "status" } } };

/** A fake Notion: `waiting` rows per board at its waiting status, `existing` links or names already on a board. */
function fakeNotion(waiting: Record<string, number>, existing: string[] = [], refuseInsert = false): { notion: Notion; calls: Call[] } {
  const calls: Call[] = [];
  const notion: Notion = async (method, path, body) => {
    calls.push({ method, path, body: body as Call["body"] });
    const board = path.split("/")[1];
    if (method === "GET") return board === BOXCUTTER_BOARD.id ? BOXCUTTER_SCHEMA : JOB_SCHEMA;
    if (path === "pages") {
      if (refuseInsert) throw new Error("Notion said 403: Insufficient permissions for this endpoint.");
      return { id: "new" };
    }
    const filter = (body as Call["body"])?.filter as { property: string } & Record<string, { equals: string }>;
    const pageSize = (body as { page_size: number }).page_size;
    if (filter.property === "Status") return { results: Array.from({ length: Math.min(waiting[board] ?? 0, pageSize) }, () => ({})) };
    const value = Object.values(filter).find((each) => typeof each === "object")?.equals;
    return { results: existing.includes(value ?? "") ? [{}] : [] };
  };
  return { notion, calls };
}

const jobLead = (link: string, key = "") => ({ track: "ai", key, role: "AI evals", company: "Acme", link, fit: 4, lane: "evals", remote: "Yes", source: "Company board", posted_on: "2026-12-10", fit_reason: "fits", pay: "$90k", gaps: ["no SQL"], posting_notes: "notes", bullets: ["did a thing"], cover_note: "hi" });
const boxLead = (business: string) => ({ business, draft_subject: "A site for you", draft_email: "Hello", pitch_angle: "angle", sources: ["https://example.com"] });
const answerOf = (leads: object[]) => JSON.stringify({ result: `Done.\n\`\`\`json\n${JSON.stringify({ leads })}\n\`\`\`` });

function worldOf(notion: Notion, answers: Record<string, string> = {}): OutreachWorld & { runs: { args: string[]; cwd: string }[]; saved: string[] } {
  const runs: { args: string[]; cwd: string }[] = [];
  const saved: string[] = [];
  return {
    key: "secret",
    notion,
    runClaude: (args, cwd) => {
      runs.push({ args, cwd });
      return { stdout: answers[cwd] ?? "", failure: null };
    },
    markSaved: (key) => saved.push(key),
    keepAnswer: () => {},
    chatsFolder: "/tmp/chats",
    today: "2026-12-15",
    runs,
    saved,
  };
}

const askedCountOf = (args: string[]) => Number(/with the number (\d+)|batch of (\d+)/.exec(args.at(-1) ?? "")?.slice(1).find(Boolean));

describe("crew outreach (step 93)", () => {
  it("is started by the clock at 9am", () => {
    expect(OUTREACH_SLOTS).toContainEqual({ script: "crew:outreach", hour: 9 });
    expect((packageJson.scripts as Record<string, string>)["crew:outreach"]).toContain("scripts/crew/outreach.ts");
  });

  it("tops up to 20, never piles on", () => {
    expect(toAsk(0)).toBe(LEADS_A_DAY);
    expect(toAsk(7)).toBe(13);
    expect(toAsk(20)).toBe(0);
    expect(toAsk(31)).toBe(0);
  });

  it("asks each run only for what both job boards and BoxCutter are short", async () => {
    const { notion } = fakeNotion({ [JOB_BOARDS[0].id]: 5, [JOB_BOARDS[1].id]: 3, [BOXCUTTER_BOARD.id]: 12 });
    const world = worldOf(notion);
    await runOutreach(world);
    expect(world.runs.map((run) => [run.cwd, askedCountOf(run.args)])).toEqual([
      [JOBS_HALF.folder, 12],
      [BOXCUTTER_HALF.folder, 8],
    ]);
  });

  it("counts BoxCutter by its Status type and status words", async () => {
    const { notion, calls } = fakeNotion({});
    await runOutreach(worldOf(notion), [BOXCUTTER_HALF]);
    const count = calls.find((call) => call.path === `data_sources/${BOXCUTTER_BOARD.id}/query`);
    expect(count?.body?.filter).toEqual({ property: "Status", status: { equals: "email drafted" } });
  });

  it("skips a run with one line when nothing is needed", async () => {
    const { notion } = fakeNotion({ [JOB_BOARDS[0].id]: 20, [BOXCUTTER_BOARD.id]: 25 });
    const world = worldOf(notion);
    const lines = await runOutreach(world);
    expect(world.runs).toEqual([]);
    expect(lines).toEqual(['jobs: skipped, 20 already waiting at "Draft ready".', 'boxcutter: skipped, 20 already waiting at "email drafted".']);
  });

  it("skips everything and says so when the desk key is missing", async () => {
    const { notion, calls } = fakeNotion({});
    const world = { ...worldOf(notion), key: "" };
    const lines = await runOutreach(world);
    expect(world.runs).toEqual([]);
    expect(calls).toEqual([]);
    expect(lines).toEqual(["outreach: skipped, no Notion desk key in the Keychain (service agent-hub-notion-desk)."]);
  });

  it("carries the hard lines and the strict, unattended setup into every run", () => {
    for (const half of [JOBS_HALF, BOXCUTTER_HALF]) {
      const args = outreachArgsOf(half, 9, "/tmp/chats", "run-1");
      expect(args).toEqual(expect.arrayContaining(["-p", "--strict-mcp-config", "--no-session-persistence"]));
      expect(args[args.indexOf("--permission-prompt-tool") + 1]).toBe(PERMISSION_PROMPT_TOOL);
      expect(args[args.indexOf("--permission-mode") + 1]).toBe("manual");
      expect(args[args.indexOf("--append-system-prompt") + 1]).toBe(HARD_LINES);
      expect(args.at(-1)).toContain(HARD_LINES);
      expect(HARD_LINES).toMatch(/never send email/i);
      expect(HARD_LINES).toMatch(/never submit an application, never fill or open a form/i);
      expect(HARD_LINES).toMatch(/public information only/i);
      const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]) as { mcpServers: Record<string, { env: Record<string, string> }> };
      expect(Object.keys(config.mcpServers)).toHaveLength(1);
      const place = chatApprovalsPlaceFrom(Object.values(config.mcpServers)[0].env[CHAT_APPROVALS_VARIABLE]);
      expect(place).toMatchObject({ unattended: true, folders: { write: [half.folder], read: [] } });
      expect(args[args.indexOf("--settings") + 1]).toContain(half.folder);
      const allowed = args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--disallowedTools"));
      // Bash is never pre-allowed: it goes through the permission tool's safe-command check.
      expect(allowed).not.toContain("Bash");
      expect(args.slice(args.indexOf("--disallowedTools") + 1)).toContain("Agent");
    }
  });

  it("writes drafted jobs at Draft ready on their own board, skips links already there, then marks them saved", async () => {
    const { notion, calls } = fakeNotion({}, ["https://jobs/old"]);
    const world = worldOf(notion, { [JOBS_HALF.folder]: answerOf([jobLead("https://jobs/new", "k1"), jobLead("https://jobs/old", "k2"), { role: "half done" }]) });
    const [line] = await runOutreach(world, [JOBS_HALF]);
    const created = calls.filter((call) => call.path === "pages");
    expect(created).toHaveLength(1);
    expect(created[0].body?.parent?.data_source_id).toBe(JOB_BOARDS[0].id);
    expect(created[0].body?.properties).toMatchObject({ Status: { select: { name: "Draft ready" } }, Link: { url: "https://jobs/new" }, "Remote?": { checkbox: true }, "Fit 1-5": { number: 4 } });
    expect(world.saved).toEqual(["k1", "k2"]);
    expect(line).toBe("jobs: 0 waiting, asked for 20, 3 came back, 1 added to Notion.");
  });

  it("writes BoxCutter leads at email drafted and never more than asked", async () => {
    const { notion, calls } = fakeNotion({ [BOXCUTTER_BOARD.id]: 19 });
    const world = worldOf(notion, { [BOXCUTTER_HALF.folder]: answerOf([boxLead("Cobbler"), boxLead("Tailor")]) });
    await runOutreach(world, [BOXCUTTER_HALF]);
    const created = calls.filter((call) => call.path === "pages");
    expect(created).toHaveLength(1);
    expect(created[0].body?.properties).toMatchObject({ Business: { title: [{ text: { content: "Cobbler" } }] }, Status: { status: { name: "email drafted" } } });
  });

  it("notes each lead that lands, with its board, so the phone can show who was found", async () => {
    const { notion } = fakeNotion({ [BOXCUTTER_BOARD.id]: 18 });
    const noted: { board: string; name: string; detail: string }[] = [];
    const world = { ...worldOf(notion, { [BOXCUTTER_HALF.folder]: answerOf([{ ...boxLead("Cobbler"), category: "shoe repair", city_street: "Mission St" }, boxLead("Tailor")]) }), noteLead: (lead: { board: string; name: string; detail: string }) => noted.push(lead) };
    await runOutreach(world, [BOXCUTTER_HALF]);
    expect(noted.map(({ board, name, detail }) => ({ board, name, detail }))).toEqual([
      { board: "BoxCutter leads", name: "Cobbler", detail: "shoe repair · Mission St" },
      { board: "BoxCutter leads", name: "Tailor", detail: "" },
    ]);
  });

  it("notes a job lead as role at company, and not one that was already on a board", async () => {
    const { notion } = fakeNotion({}, ["https://jobs/old"]);
    const noted: { board: string; name: string }[] = [];
    const world = { ...worldOf(notion, { [JOBS_HALF.folder]: answerOf([jobLead("https://jobs/new"), jobLead("https://jobs/old")]) }), noteLead: (lead: { board: string; name: string }) => noted.push(lead) };
    await runOutreach(world, [JOBS_HALF]);
    expect(noted.map(({ board, name }) => ({ board, name }))).toEqual([{ board: "AI Job Leads", name: "AI evals at Acme" }]);
  });

  it("says to tick Insert content when Notion refuses new rows, and keeps the job unsaved", async () => {
    const { notion } = fakeNotion({}, [], true);
    const world = worldOf(notion, { [JOBS_HALF.folder]: answerOf([jobLead("https://jobs/new", "k1")]) });
    const [line] = await runOutreach(world, [JOBS_HALF]);
    expect(line).toContain('tick "Insert content"');
    expect(world.saved).toEqual([]);
  });

  it("reads leads from the last json block and shapes values by the board's own types", () => {
    expect(rawLeadsOf('```json\n{"leads":[{"a":1}]}\n```\n```json\n{"leads":[{"b":2}]}\n```')).toEqual([{ b: 2 }]);
    expect(rawLeadsOf("no json here")).toEqual([]);
    expect(propertyValueOf({ type: "select" }, "evals")).toEqual({ select: { name: "evals" } });
    // Notion refused "Piano tuning, repair and sales" and the rest of the batch never landed.
    expect(propertyValueOf({ type: "select" }, "Piano tuning, repair and sales")).toEqual({ select: { name: "Piano tuning / repair and sales" } });
    expect(propertyValueOf({ type: "status" }, "x".repeat(150))).toEqual({ status: { name: "x".repeat(100) } });
    expect(propertyValueOf(undefined, "x")).toBeNull();
    expect(propertyValueOf({ type: "rich_text" }, "a".repeat(2000))).toMatchObject({ rich_text: [{}, {}] });
  });
});
