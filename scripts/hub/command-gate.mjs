// A PreToolUse hook for a run that may use exactly one terminal command. The
// owner's own Claude settings already allow plenty of commands (npm, git, cp),
// and a hook's "deny" is the only word that beats them.
//
// Usage: node command-gate.mjs <the one command, as it must be typed>
const only = process.argv[2] ?? "";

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
  const isAllowed = only !== "" && typeof command === "string" && command.trim() === only;
  process.stdout.write(isAllowed ? answerOf("allow", "The one command this run may use.") : answerOf("deny", `The only command you can run here is: ${only}`));
});
