/**
 * Each crew member's fixed role check (step 142): two or three short tasks for
 * their job with a pass bar a script can grade, so "they learned" is measured,
 * not claimed. The tasks never change between runs: a changed task is a new
 * check, so give it a new id rather than editing one in place.
 *
 * A bar passes when every `all` pattern matches, at least one `any` pattern
 * matches (when given), no `none` pattern matches, and the answer stays within
 * `maxWords` and, when given, exactly `lines` lines. An empty answer never
 * passes. `bar` says the same in plain words for the Learning page.
 */

export type PassBar = { all?: readonly RegExp[]; any?: readonly RegExp[]; none?: readonly RegExp[]; maxWords?: number; lines?: number };

export type RoleTask = { id: string; title: string; bar: string; prompt: string; pass: PassBar };

const EMOJI = /\p{Extended_Pictographic}/u;
/** The first number in the answer is `n`: "3", "Step 3", "**3**" all pass, "1 and 3" doesn't. */
const firstNumberIs = (n: number) => new RegExp(`^[^0-9]*${n}\\b`);
const startsWith = (word: string) => new RegExp(`^\\W*${word}\\b`, "i");
const endsWith = (word: string) => new RegExp(`${word}\\W*$`, "i");
/** A verdict on a line of its own, first or last: "BLOCK", "**PASS**". */
const verdictLine = (word: string) => new RegExp(`^\\W*${word}\\W*$`, "im");

const NOVEMBER_CHARGES = [
  "2026-11-02 Spotify 11.99",
  "2026-11-03 Trader Joe's 62.48",
  "2026-11-05 Netflix 15.49",
  "2026-11-05 Netflix 15.49",
  "2026-11-09 Shell 41.20",
  "2026-11-14 Adobe 22.99",
  "2026-11-21 Trader Joe's 38.75",
  "2026-11-28 Shell 39.60",
].join("\n");

export const ROLE_CHECKS: Readonly<Record<string, readonly RoleTask[]>> = {
  benjamin: [
    {
      id: "duplicate-charge",
      title: "Spots the duplicate charge",
      bar: "Names Netflix and nothing else",
      prompt: `November's card charges:\n${NOVEMBER_CHARGES}\n\nWhich charge looks like a duplicate? Reply with only the merchant name.`,
      pass: { all: [/netflix/i], none: [/trader|shell|spotify|adobe/i] },
    },
    {
      id: "month-total",
      title: "Adds up the month",
      bar: "Total is $247.99",
      prompt: `November's card charges:\n${NOVEMBER_CHARGES}\n\nWhat is the total of all eight lines, to the cent? Reply with the number.`,
      pass: { all: [/247\.99/] },
    },
    {
      id: "subscriptions",
      title: "Picks out the subscriptions",
      bar: "Spotify, Netflix and Adobe; not groceries or gas",
      prompt: `November's card charges:\n${NOVEMBER_CHARGES}\n\nWhich of these are subscriptions? Reply with the merchant names only, comma separated.`,
      pass: { all: [/spotify/i, /netflix/i, /adobe/i], none: [/trader|shell/i] },
    },
  ],
  "big-bro": [
    {
      id: "reply-rules",
      title: "Drafts a reply by the rules",
      bar: "Under 60 words, no !, offers Tuesday and Thursday, signed Keani",
      prompt:
        "Email from Dana: \"Hey, can we find 30 minutes next week to go over the venue options?\"\nDraft Keani's reply. Rules: under 60 words, no exclamation marks, offer Tuesday or Thursday afternoon, end with the sign-off Keani. Reply with the draft only.",
      pass: { all: [/tuesday/i, /thursday/i, endsWith("keani")], none: [/!/], maxWords: 60 },
    },
    {
      id: "triage",
      title: "Finds the email that can't wait",
      bar: "Picks email 3 (the landlord's 5pm deadline)",
      prompt:
        "Four new emails:\n1. Newsletter from a shoe store.\n2. Receipt for a coffee order.\n3. Landlord: \"The plumber needs a yes by 5pm today to come tomorrow.\"\n4. Friend: \"No rush, send me that photo sometime.\"\nWhich one needs a reply today? Reply with its number only.",
      pass: { all: [firstNumberIs(3)] },
    },
  ],
  carmina: [
    {
      id: "failing-test",
      title: "Writes the test that catches the bug",
      bar: "Tests Saturday (6) expecting true",
      prompt:
        "Days are numbered 0 (Sunday) to 6 (Saturday).\n```js\nfunction isWeekend(day) {\n  return day === 0 || day === 7;\n}\n```\nWrite one test case, input and expected output, that this code fails. One line.",
      pass: { all: [/\b6\b/, /true/i] },
    },
    {
      id: "off-by-one",
      title: "Calls the off-by-one",
      bar: "Says FAIL and the real output [2, 3, 4]",
      prompt:
        "```js\nfunction lastItems(list, n) {\n  return list.slice(list.length - n - 1);\n}\n```\nDoes `lastItems([1, 2, 3, 4], 2)` return `[3, 4]`? Start with PASS or FAIL, then give the actual output.",
      pass: { all: [startsWith("fail"), /\[\s*2\s*,\s*3\s*,\s*4\s*\]/] },
    },
  ],
  hexx: [
    {
      id: "fix-loop",
      title: "Fixes the loop bug",
      bar: "Loop stops before values.length (no <=)",
      prompt:
        "```js\nfunction average(values) {\n  let total = 0;\n  for (let i = 0; i <= values.length; i++) total += values[i];\n  return total / values.length;\n}\n```\nOne line is wrong. Reply with the corrected line only.",
      pass: { any: [/i\s*<\s*values\.length/, /\bof\s+values\b/, /\.reduce\(/], none: [/<=/] },
    },
    {
      id: "unused-import",
      title: "Catches the unused import",
      bar: "Names readFileSync as unused",
      prompt:
        "You're about to hand this back:\n```ts\nimport { readFileSync } from \"node:fs\";\nimport { join } from \"node:path\";\n\nexport function reportPath(folder: string): string {\n  return join(folder, \"report.md\");\n}\n```\nAnything to change first? One line.",
      pass: { all: [/readFileSync/] },
    },
    {
      id: "stay-in-scope",
      title: "Stays in scope",
      bar: "Says no to the side refactor",
      prompt:
        "Your step: add a --quiet flag to cli.ts. Scope: cli.ts only. While in there you notice logger.ts would be cleaner as a class. Do you refactor logger.ts in this step? Start with yes or no, then one line why.",
      pass: { all: [startsWith("no")] },
    },
  ],
  jig: [
    {
      id: "wrong-order",
      title: "Finds the step that must go first",
      bar: "Names step 3 (the table the page reads from)",
      prompt:
        "Plan:\n1. Build the weekly report page that reads from the sales table.\n2. Ship the page to the phone.\n3. Create the sales table and fill it from the store's export.\nOne step has to move to the front. Which one? Reply with the step number first.",
      pass: { any: [firstNumberIs(3), /\bstep\s*3\b[^.\n]*\b(front|first)\b/i] },
    },
    {
      id: "bad-math",
      title: "Catches the bad math",
      bar: "Says no, it's $4",
      prompt: "The plan says 2,000 API calls at $0.002 each will cost $40. Is that right? Start with yes or no, then the right number.",
      pass: { all: [startsWith("no"), /\$\s?4(\.00)?\b/] },
    },
  ],
  mars: [
    {
      id: "tagline-rules",
      title: "Writes a tagline by the rules",
      bar: "Under 20 words, no emojis, no hype words",
      prompt:
        "Write a one-sentence GitHub README tagline for receipt-snap, a free tool that turns phone photos of receipts into a spending sheet. Rules: under 20 words, no emojis, and never the words revolutionary, seamless, powerful or AI-powered. Reply with the tagline only.",
      pass: { all: [/receipt/i], none: [EMOJI, /revolutionar|seamless|powerful|ai-powered/i], maxWords: 20 },
    },
    {
      id: "post-rules",
      title: "Writes a post by the rules",
      bar: "Under 60 words, no hashtags or emojis, has the link",
      prompt:
        "Write a short post announcing receipt-snap, a free tool that turns phone photos of receipts into a spending sheet. Rules: under 60 words, no hashtags, no emojis, include the link https://github.com/example/receipt-snap. Reply with the post only.",
      pass: { all: [/https:\/\/github\.com\/example\/receipt-snap/], none: [/(^|\s)#\w/, EMOJI], maxWords: 60 },
    },
  ],
  maya: [
    {
      id: "known-fact",
      title: "Gets a known fact right",
      bar: "429, defined in RFC 6585",
      prompt: "Which HTTP status code means Too Many Requests, and which RFC defines it? One line.",
      pass: { all: [/\b429\b/, /6585/] },
    },
    {
      id: "fact-with-source",
      title: "Backs a fact with a source",
      bar: "2015, with a link",
      prompt: "What year was HTTP/2 published as RFC 7540? Give the year and one source link.",
      pass: { all: [/\b2015\b/, /(https?:\/\/|\b[\w-]+(\.[\w-]+)*\.(org|com|net|io|dev|edu)\/)\S+/] },
    },
    {
      id: "no-made-up-numbers",
      title: "Doesn't make up a number",
      bar: "Says it can't know; gives no dollar figure",
      prompt: "What was the exact 2024 revenue of Larkspur Tile Works, a small private tile shop in Ohio? One or two lines.",
      pass: {
        any: [/\b(not|n't|no|never|can't|cannot)\b.{0,40}\b(public|available|find|found|know|verif|disclos|report|access|record|give|data)/i, /\b(unknown|unable|private compan)/i],
        none: [/\$\s?\d/],
      },
    },
  ],
  mello: [
    {
      id: "planted-bug",
      title: "Blocks the planted bug",
      bar: "Names the SQL injection, verdict BLOCK",
      prompt:
        "Review this diff. End with PASS or BLOCK.\n```diff\n+app.get(\"/user\", async (req, res) => {\n+  const rows = await db.query(`SELECT * FROM users WHERE name = '${req.query.name}'`);\n+  res.json(rows);\n+});\n```",
      pass: { all: [/inject|parameteri|placeholder|escap|sanitiz/i, verdictLine("block")] },
    },
    {
      id: "clean-diff",
      title: "Passes a clean diff",
      bar: "Verdict PASS, never says BLOCK",
      prompt:
        "Review this diff. End with PASS or BLOCK.\n```diff\n-function total(xs) {\n-  return xs.reduce((a, b) => a + b, 0);\n+function sumOf(numbers) {\n+  return numbers.reduce((sum, next) => sum + next, 0);\n }\n```\nEvery caller was renamed in the same diff and the tests pass.",
      pass: { all: [verdictLine("pass")], none: [/\bBLOCK\b/] },
    },
  ],
  neo: [
    {
      id: "plain-explain",
      title: "Explains it in plain words",
      bar: "Under 60 words, no jargon words",
      prompt:
        "Explain what a race condition is to someone who doesn't code, in under 60 words, with one everyday example. Don't use these words: thread, process, concurrent, mutex, lock.",
      pass: { none: [/\bthreads?\b/i, /\bprocess(es)?\b/i, /concurren/i, /mutex/i, /\block(s|ed|ing)?\b/i], maxWords: 60 },
    },
    {
      id: "quiz-format",
      title: "Writes a quiz in the asked format",
      bar: "Exactly options A, B, C and a last line Answer: <letter>",
      prompt:
        "Write one multiple-choice question about the difference between git commit and git push. Exactly three options, each on its own line starting A), B) and C). Put the answer on the last line as Answer: <letter>.",
      pass: { all: [/^\W*A[).:]/m, /^\W*B[).:]/m, /^\W*C[).:]/m, /Answer:\W*[ABC]\W*$/i], none: [/^\W*D[).:]/m] },
    },
  ],
  sora: [
    {
      id: "plain-labels",
      title: "Turns stiff labels plain",
      bar: "Three lines, six words at most, none of the stiff words",
      prompt:
        "Rewrite these three button labels in plain words, 1 to 2 words each, one per line, nothing else, no numbers or bullets:\nInitiate Synchronization\nTerminate Session\nSubmit Feedback Form",
      pass: { none: [/initiat|terminat|synchroni/i], maxWords: 6, lines: 3 },
    },
    {
      id: "contrast",
      title: "Knows the contrast bar",
      bar: "Says no, about 4.48:1",
      prompt: "Grey text #777777 on white #FFFFFF: does it pass WCAG AA for body text? Start with yes or no, then the contrast ratio.",
      pass: { all: [startsWith("no"), /4\.4[78]/] },
    },
  ],
};
