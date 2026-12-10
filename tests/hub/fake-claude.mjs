// A stand-in for the claude CLI, only ever used in tests: it never calls
// anything. It answers like `claude -p --output-format stream-json` would,
// saves the session where Claude Code saves one (under CLAUDE_CONFIG_DIR), and
// writes down every call it gets. What it does depends on the message:
//   "slow"  answers one word, then waits a long time before the rest
//   "push"  is refused, as a command the house's rule doesn't allow
//   anything else gets "You said: <message>".

import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const home = process.env.CLAUDE_CONFIG_DIR;
const message = args[args.indexOf("--") + 1];
const isFirst = args.includes("--session-id");
const sessionId = args[args.indexOf(isFirst ? "--session-id" : "--resume") + 1];
appendFileSync(join(home, "fake-calls.jsonl"), `${JSON.stringify({ args, cwd: process.cwd(), apiKey: process.env.ANTHROPIC_API_KEY ?? null })}\n`);

const folder = join(home, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
const sessionFile = join(folder, `${sessionId}.jsonl`);
if (isFirst === existsSync(sessionFile)) {
  console.error(isFirst ? "Session ID is already in use." : `No conversation found with session ID: ${sessionId}`);
  process.exit(1);
}
mkdirSync(folder, { recursive: true });

const say = (body) => process.stdout.write(`${JSON.stringify(body)}\n`);
const save = (body) => appendFileSync(sessionFile, `${JSON.stringify({ sessionId, ...body })}\n`);
const delta = (text) => say({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });

say({ type: "system", subtype: "init", session_id: sessionId });
save({ type: "user", message: { role: "user", content: message } });

if (message.includes("slow")) {
  say({ type: "stream_event", event: { type: "message_start" } });
  delta("Thinking ");
  setTimeout(() => process.exit(0), 60_000);
} else if (message.includes("push")) {
  const tool = { type: "tool_use", id: "tool-1", name: "Bash", input: { command: "git push" } };
  say({ type: "assistant", message: { role: "assistant", content: [tool] } });
  save({ type: "assistant", message: { role: "assistant", content: [tool] } });
  const refused = { type: "tool_result", tool_use_id: "tool-1", is_error: true, content: "Permission to use Bash has been denied." };
  say({ type: "user", message: { role: "user", content: [refused] } });
  save({ type: "user", message: { role: "user", content: [refused] } });
  const text = { type: "text", text: "I can't push from here." };
  say({ type: "assistant", message: { role: "assistant", content: [text] } });
  save({ type: "assistant", message: { role: "assistant", content: [text] } });
  say({ type: "result", subtype: "success", is_error: false, result: text.text, permission_denials: [{ tool_name: "Bash" }] });
} else {
  const reply = `You said: ${message}`;
  say({ type: "stream_event", event: { type: "message_start" } });
  delta(reply.slice(0, 5));
  delta(reply.slice(5));
  say({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: reply }] } });
  save({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: reply }] } });
  say({ type: "result", subtype: "success", is_error: false, result: reply, permission_denials: [] });
}
