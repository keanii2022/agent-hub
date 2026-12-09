// A stand-in for a project's `hub:decide` command: the first argument picks
// what it does, the last is the owner's pick as JSON.
const [mode, pickText] = [process.argv[2], process.argv.at(-1)];
const pick = JSON.parse(pickText);
const answers = {
  yes: { accepted: true, reason: "Moved to To apply" },
  no: { accepted: false, reason: `Can't take ${pick.choice} on ${pick.id} with note ${JSON.stringify(pick.note)}` },
  junk: "Done!",
};
if (mode === "fail") process.exit(1);
if (mode === "sleep") setTimeout(() => {}, 10_000);
else console.log(typeof answers[mode] === "string" ? answers[mode] : JSON.stringify(answers[mode]));
