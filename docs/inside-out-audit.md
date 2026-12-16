# Inside-out audit (Jig, 2026-12-16)

The server and auth are solid. The weak part is the training loop and the files it writes.

1. The training loop has never stored a line. No used.jsonl in any shelf, and every rules.md is empty. finalWordsOf (scripts/hub/crew-hook.mjs) reads only text parts, but the crew hand back through a SubagentHandback tool call.
2. Agent files, rules.md and candidates.md each have two writers (scripts/crew/school.ts, scripts/hub/send-back.ts), with no lock and no atomic rename.
3. A corrupt crew.json is read as empty and written back, which wipes the run history (crew-hook.mjs).
4. Notes can route to ghost agents. send-back.ts askOwnerOf and the mcp report tool both default to "claude".
5. Home levels count self-study rather than proven uses (phone/versions/home/levels.js). USED is self-reported.
6. sqlite isn't in WAL mode and the schema is re-run on every open (lib/store/database.ts). Data is spread across about 30 loose JSON files. tests/hub/one-shot.test.ts:154 flakes.
7. The launchd hub runs from the working tree, and its log never rotates (scripts/hub/hub-agent.ts).
8. No tests cover any of the above.

Fix order: 1 and 2 in parallel → 3 → 4 and 5 in parallel → 6 (levels honesty, Keani's call).

Keani's call (2026-12-16): levels count PROVEN uses only, meaning a USED line from a real crew job. Study time doesn't count.

## Plan (Keani, 2026-12-16)
Walkers stay unwired until the inside is done. Proof lives in a plain-words "classroom" in the hub.

1. [done] Lessons save from hand-backs, and crew file writes are locked and atomic.
2. Goals with proof: each member's goals (goals.json) have steps that only tick when real evidence is attached (a job, a creation, an exam score). Self-ticks without evidence don't count.
3. Notes only go to real crew members, and the report tool only accepts known names.
4. Then vs now: a fixed weekly exam per member (checks.jsonl) tracks the score trend, and Mello does a blind judgment of this week's creation against an older one.
5. sqlite in WAL mode with the schema run once, plus a pinned hub server with log rotation.
6. Honest levels: proven uses only.
7. Classroom panel: goals, progress, proof, then vs now, all in plain words.
8. Last: wire the walkers into Home.
