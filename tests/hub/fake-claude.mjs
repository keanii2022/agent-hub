// A stand-in for the claude CLI, only ever used in tests: it never calls
// anything. It answers like `claude -p --output-format stream-json` would,
// saves the session where Claude Code saves one (under CLAUDE_CONFIG_DIR), and
// writes down every call it gets. What it does depends on the message:
//   "slow"           answers one word, then waits a long time before the rest
//   "/parallel"      is saved as the real CLI saves a slash command (its marker,
//                    then the command's text as a meta entry), then works slowly
//   "push"           is refused, as a command the house's rule doesn't allow
//   "read the plan"  needs a yes to read a PLAN.md beside the house: like the real CLI, it starts
//                    the server in --mcp-config, calls --permission-prompt-tool
//                    with { tool_name, input, tool_use_id }, and holds the
//                    answer to the same contract (step 55)
//   "read the long plan"  the same, for a PLAN.md so deep its request is cut on the card
//   anything else gets "You said: <message>".
// While a file called "signed-out" sits in CLAUDE_CONFIG_DIR, every run fails as the real CLI's does once
// its login has run out, and `claude auth status` says so.

import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const home = process.env.CLAUDE_CONFIG_DIR;
const message = args[args.indexOf("--") + 1];
const isFirst = args.includes("--session-id");
const sessionId = args[args.indexOf(isFirst ? "--session-id" : "--resume") + 1];
appendFileSync(join(home, "fake-calls.jsonl"), `${JSON.stringify({ args, cwd: process.cwd(), apiKey: process.env.ANTHROPIC_API_KEY ?? null })}\n`);

const signedOut = existsSync(join(home, "signed-out"));
if (args[0] === "auth" && args[1] === "status") {
  console.log(JSON.stringify({ loggedIn: !signedOut }));
  process.exit(signedOut ? 1 : 0);
}
if (signedOut) {
  const result = "Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again, or use `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN for unattended jobs";
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: true, result }));
  process.exit(1);
}

/** Asks the permission prompt tool, as the real CLI does, and returns its decision. */
function askPermission(toolName, input) {
  const [, serverName, tool] = args[args.indexOf("--permission-prompt-tool") + 1].split("__");
  const server = JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers[serverName];
  const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ["pipe", "pipe", "inherit"] });
  const send = (body) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...body })}\n`);
  return new Promise((resolve) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const reply = JSON.parse(line);
      if (reply.id !== 2) return;
      child.stdin.end();
      const decision = JSON.parse(reply.result.content[0].text);
      const fits = decision.behavior === "allow" ? decision.updatedInput === undefined || typeof decision.updatedInput === "object" : decision.behavior === "deny" && typeof decision.message === "string";
      if (!fits) {
        console.error("Expected {behavior: 'allow', updatedInput?: object} or {behavior: 'deny', message: string}.");
        process.exit(1);
      }
      resolve(decision);
    });
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/call", params: { name: tool, arguments: { tool_name: toolName, input, tool_use_id: "tool-1" } } });
  });
}

const folder = join(home, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
const sessionFile = join(folder, `${sessionId}.jsonl`);
if (isFirst === existsSync(sessionFile)) {
  console.error(isFirst ? "Session ID is already in use." : `No conversation found with session ID: ${sessionId}`);
  process.exit(1);
}
mkdirSync(folder, { recursive: true });

const say = (body) => process.stdout.write(`${JSON.stringify(body)}\n`);
const save = (body) => appendFileSync(sessionFile, `${JSON.stringify({ sessionId, timestamp: new Date().toISOString(), ...body })}\n`);
const delta = (text) => say({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });

say({ type: "system", subtype: "init", session_id: sessionId });
if (message === "/parallel") {
  save({ type: "user", message: { role: "user", content: "<command-message>parallel</command-message>\n<command-name>/parallel</command-name>" } });
  save({ type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: "When this command is invoked, build every remaining PLAN.md step." }] } });
} else {
  save({ type: "user", message: { role: "user", content: message } });
}

if (message.includes("slow") || message === "/parallel") {
  say({ type: "stream_event", event: { type: "message_start" } });
  delta("Thinking ");
  setTimeout(() => process.exit(0), 60_000);
} else if (message.includes("read the plan") || message.includes("read the long plan")) {
  const deep = message.includes("read the long plan") ? "deep/".repeat(50) : "";
  // A plan outside the house's own folder: one inside it goes through without asking.
  const tool = { type: "tool_use", id: "tool-1", name: "Read", input: { file_path: join(dirname(process.cwd()), "shared", `${deep}PLAN.md`) } };
  say({ type: "assistant", message: { role: "assistant", content: [tool] } });
  save({ type: "assistant", message: { role: "assistant", content: [tool] } });
  const decision = await askPermission(tool.name, tool.input);
  const allowed = decision.behavior === "allow";
  const result = { type: "tool_result", tool_use_id: "tool-1", ...(allowed ? { content: "1. Plan" } : { is_error: true, content: decision.message }) };
  say({ type: "user", message: { role: "user", content: [result] } });
  save({ type: "user", message: { role: "user", content: [result] } });
  const text = { type: "text", text: allowed ? "I read PLAN.md." : `I couldn't read PLAN.md: ${decision.message}` };
  say({ type: "assistant", message: { role: "assistant", content: [text] } });
  save({ type: "assistant", message: { role: "assistant", content: [text] } });
  say({ type: "result", subtype: "success", is_error: false, result: text.text, permission_denials: allowed ? [] : [{ tool_name: "Read" }] });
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
} else if (message.includes("try this project on my phone")) {
  // Step 60b's Phone link button: a tunnel link on its own line, as the builder is asked to give it.
  const text = { type: "text", text: "Tunnel is up:\nhttps://quiet-river-maple-stone.trycloudflare.com" };
  say({ type: "assistant", message: { role: "assistant", content: [text] } });
  save({ type: "assistant", message: { role: "assistant", content: [text] } });
  say({ type: "result", subtype: "success", is_error: false, result: text.text, permission_denials: [] });
} else {
  const reply = `You said: ${message}`;
  say({ type: "stream_event", event: { type: "message_start" } });
  delta(reply.slice(0, 5));
  delta(reply.slice(5));
  say({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: reply }] } });
  save({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: reply }] } });
  say({ type: "result", subtype: "success", is_error: false, result: reply, permission_denials: [] });
}
