// A PreToolUse hook for a run that may use only the terminal commands named here. The
// owner's own Claude settings already allow plenty of commands (npm, git, cp),
// and a hook's "deny" is the only word that beats them.
//
// Usage: node command-gate.mjs <a command, as it must be typed>...
const only = process.argv.slice(2).filter((command) => command !== "");

const answerOf = (decision, reason) => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason } });

let raw = "";
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  let command = null;
  try {
    command = JSON.parse(raw).tool_input?.command;
  } catch {
    // Unreadable is refused below, the same as any other command.
  }
  const isAllowed = typeof command === "string" && only.includes(command.trim());
  process.stdout.write(isAllowed ? answerOf("allow", "A command this run may use.") : answerOf("deny", `The only ${only.length > 1 ? "commands" : "command"} you can run here: ${only.join("  or  ")}`));
});
