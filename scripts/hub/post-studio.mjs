// The one command Sora may run on a social post (step 192): it runs the script
// he wrote, make.sh, closed in. No network, it can only write in his own
// workshop folder, and it can't read the rest of the owner's home. What he
// leaves in the workshop's `out` folder is then put beside the post, never
// over a file that's already there.
//
// Usage: node post-studio.mjs <workshop> <the post's folder> [--read <folder>...]
import { spawn, spawnSync } from "node:child_process";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const LONGEST_MS = 40 * 60_000;
/** One Blender at a time: two at once overheat the Mac. */
const WAIT_FOR_BLENDER_MS = 15 * 60_000;
const LOOK_AGAIN_MS = 5000;
const LETTERS_KEPT = 4000;
const MEDIA = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(mp4|mov|png|jpe?g|webp)$/i;

const [workshopGiven, postGiven, ...rest] = process.argv.slice(2);
const readable = rest[0] === "--read" ? rest.slice(1) : [];
const stop = (words) => {
  console.log(words);
  process.exit(1);
};

if (!workshopGiven || !postGiven || !existsSync(workshopGiven) || !existsSync(postGiven)) stop("The workshop or the post's folder isn't there.");
const workshop = realpathSync(workshopGiven);
const post = realpathSync(postGiven);
if (!existsSync(join(workshop, "make.sh"))) stop(`Write ${join(workshop, "make.sh")} first.`);

const quoted = (path) => JSON.stringify(path);
const within = (paths) => paths.map((path) => `(subpath ${quoted(path)})`).join(" ");
const home = realpathSync(homedir());
const seen = [workshop, post, ...readable.filter(existsSync).map((path) => realpathSync(path)), join(home, "Library", "Python")];
const temporary = ["/private/tmp/post-studio", "/private/var/folders"];
// The last rule that fits wins, so the wide "no" comes before the narrow "yes".
const profile = [
  "(version 1)(allow default)(deny network*)",
  `(deny file-write*)(allow file-write* ${within([workshop, ...temporary])} (literal "/dev/null"))`,
  `(deny file-read-data (subpath ${quoted(home)}))(allow file-read-data ${within(seen)})`,
  `(deny file-read-data (regex #"/\\.env[^/]*$"))`,
].join("");

const isBlenderOn = () => spawnSync("pgrep", ["-ix", "blender"]).status === 0;
const waitTill = Date.now() + WAIT_FOR_BLENDER_MS;
if (isBlenderOn()) console.log("Waiting for another render to finish.");
while (isBlenderOn()) {
  if (Date.now() > waitTill) stop("Another render is still going on this Mac, so this one didn't start.");
  await new Promise((done) => setTimeout(done, LOOK_AGAIN_MS));
}

mkdirSync(join(workshop, "out"), { recursive: true });
let said = "";
const hear = (part) => (said = `${said}${part}`.slice(-LETTERS_KEPT));
const run = spawn("nice", ["-n", "10", "/usr/bin/sandbox-exec", "-p", profile, "/bin/sh", "make.sh"], { cwd: workshop, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: home, LANG: "en_US.UTF-8", TMPDIR: process.env.TMPDIR ?? "/private/tmp" } });
run.stdout.on("data", hear);
run.stderr.on("data", hear);
let isOutOfTime = false;
/** The whole group, so a Blender it started stops too. */
const end = () => {
  try {
    process.kill(-run.pid, "SIGKILL");
  } catch {
    // Already over.
  }
};
const clock = setTimeout(() => {
  isOutOfTime = true;
  end();
}, LONGEST_MS);
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => (end(), process.exit(1)));
const code = await new Promise((done) => {
  run.on("error", (problem) => (hear(problem.message), done(1)));
  run.on("close", done);
});
clearTimeout(clock);
console.log(said.trim());
if (isOutOfTime) stop("make.sh took longer than 40 minutes, so it was stopped.");
if (code !== 0) stop(`make.sh stopped with a problem (${code}). Nothing was put beside the post.`);

for (const name of readdirSync(join(workshop, "out"))) {
  const from = join(workshop, "out", name);
  if (!MEDIA.test(name) || !lstatSync(from).isFile()) console.log(`Left ${name} where it is: only a picture or clip with a plain name goes beside the post.`);
  else if (existsSync(join(post, name))) console.log(`${name} is already beside the post, so it stays as it was. A new one needs a new name.`);
  else {
    copyFileSync(from, join(post, name), constants.COPYFILE_EXCL);
    console.log(`Put ${name} beside the post, in ${dirname(join(post, name))}.`);
  }
}
