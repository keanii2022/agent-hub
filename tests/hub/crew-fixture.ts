import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// An invented crew in the same shape as the owner's agent files, so the chat
// tests never read the real ~/.claude/agents.

const INVENTED_CREW: Record<string, string> = {
  benjamin: "Benjamin, the Accountant. Logs purchases, sorts categories, flags subscriptions and tracks upcoming bills. Use when the owner mentions spending, bills, subscriptions, or budget.",
  "big-bro": "Big Bro, Chief of Staff. Inbox, calendar, job leads and the daily plan. Drafts replies, never sends. Use when the owner asks about email, schedule, or their day.",
  carmina: "C (Carmina), the Tester. Writes and runs tests and tries to break what was built. Use after a step is built, before review. Only touches test files.",
  hexx: "Hexx, the Builder. Writes the code for one plan step and stays in scope. Use when a step needs implementing.",
  jig: "Jig, the Skeptic. Read-only. Pokes holes in a plan or an idea before budget gets spent building it. Use before kicking off a big plan.",
  mars: "Mars (Marina), the Publicist. When a project ships, drafts the README, a portfolio write-up and posts about it. Drafts only.",
  maya: "Maya, the Researcher. Web, docs, market checks, has anyone done this, technical feasibility. Brings sources for everything.",
  mello: "Mello, the Reviewer. Read-only review of a diff before it goes to the owner. Ends every review with PASS or BLOCK.",
  neo: "Neo, the Sensei. Turns what the crew built into lessons and explains concepts in plain words. Use when the owner asks how or why something works.",
  sora: "Sora, the Designer. Screens, layout, look and feel, and the words inside an app. Use when something works but looks generic or feels off.",
};

/** Writes the invented crew's agent files into `claudeHome`/agents. */
export function writeInventedCrew(claudeHome: string): void {
  const folder = join(claudeHome, "agents");
  mkdirSync(folder, { recursive: true });
  for (const [name, description] of Object.entries(INVENTED_CREW)) {
    writeFileSync(join(folder, `${name}.md`), `---\nname: ${name}\ndescription: ${description}\nmodel: opus\n---\n\nAn invented agent for the tests.\n`);
  }
}
