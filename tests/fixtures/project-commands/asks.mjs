// A stand-in for a project's `hub:asks` command. The first argument picks what it does.
const draft = {
  id: "lead-1",
  title: "Cover letter for a bakery job",
  what: "The draft is ready for your eyes",
  choices: [
    { id: "approve", label: "Approve" },
    { id: "changes", label: "Make changes", needsNote: true },
    { id: "reject", label: "Reject" },
  ],
  link: "https://example.com/drafts/lead-1",
};
const second = { id: "lead-2", title: "Thank-you note", what: "Ready to send", choices: [{ id: "approve", label: "Approve" }] };

const printed = {
  two: [draft, second],
  one: [second],
  redrafted: [{ ...draft, what: "The draft was rewritten" }, second],
  none: [],
  "some-junk": ["not json at all", { ...second, colour: "blue" }, draft],
  "only-junk": ["npm WARN something", "hello"],
}[process.argv[2]];

if (process.argv[2] === "fail") process.exit(1);
if (process.argv[2] === "sleep") setTimeout(() => {}, 10_000);
else for (const line of printed) console.log(typeof line === "string" ? line : JSON.stringify(line));
