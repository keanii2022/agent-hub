import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Sora's one command on a post (step 192). The real sandbox, with tiny scripts in place of renders.
// The folders sit under the home folder, like the real ones: the system's temp folder is open to any script.
const STUDIO = join(process.cwd(), "scripts", "hub", "post-studio.mjs");
let root = "";
let workshop = "";
let post = "";

beforeEach(() => {
  mkdirSync(join(process.cwd(), "data"), { recursive: true });
  root = realpathSync(mkdtempSync(join(process.cwd(), "data", ".post-studio-test-")));
  workshop = join(root, "workshop");
  post = join(root, "post");
  for (const folder of [workshop, post]) mkdirSync(folder);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// pgrep is stood in for, so a real render on this Mac doesn't hold the test up.
const make = (script: string, reads: string[] = []) => {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "pgrep"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  writeFileSync(join(workshop, "make.sh"), script);
  const ran = spawnSync(process.execPath, [STUDIO, workshop, post, ...(reads.length === 0 ? [] : ["--read", ...reads])], { encoding: "utf8", env: { ...process.env, HOME: homedir(), PATH: `${bin}:${process.env.PATH}` } });
  return { code: ran.status, said: ran.stdout };
};

describe.skipIf(process.platform !== "darwin")("Sora's workshop command (step 192)", () => {
  it("puts new pictures and clips beside the post, never over an old one, and nothing else", () => {
    writeFileSync(join(post, "clip.mp4"), "the old one");
    const { code, said } = make("echo made it\necho new > out/clip.mp4\necho new > out/clip-2.mp4\necho x > out/notes.txt\nln -s /etc/hosts out/link.png\n");
    expect(code).toBe(0);
    expect(said).toContain("made it");
    expect(readFileSync(join(post, "clip.mp4"), "utf8")).toBe("the old one");
    expect(readFileSync(join(post, "clip-2.mp4"), "utf8")).toBe("new\n");
    expect([existsSync(join(post, "notes.txt")), existsSync(join(post, "link.png"))]).toEqual([false, false]);
  });

  it("H3: his script can't write outside the workshop, read the rest of home, or reach the internet", () => {
    writeFileSync(join(root, "secret.txt"), "hush");
    writeFileSync(join(post, ".env"), "KEY=hush");
    const { said } = make(
      `echo x > "${post}/status.json" || echo no-write\ncat "${root}/secret.txt" || echo no-read\ncat "${post}/.env" || echo no-keys\n/usr/bin/nc -z -G 2 127.0.0.1 22 || echo no-net\n/usr/bin/curl -sS -m 3 https://example.com || echo no-web\ntrue\n`,
    );
    for (const word of ["no-write", "no-read", "no-keys", "no-net", "no-web"]) expect(said).toContain(word);
    expect(said).not.toContain("hush");
    expect(existsSync(join(post, "status.json"))).toBe(false);
  });

  it("can look at the post and the folders it's given", () => {
    const pieces = join(root, "pieces");
    mkdirSync(pieces);
    writeFileSync(join(pieces, "box.txt"), "the box");
    writeFileSync(join(post, "words.txt"), "the words");
    expect(make(`cat "${pieces}/box.txt" "${post}/words.txt"\n`, [pieces]).said).toContain("the boxthe words");
  });

  it("says so and copies nothing when the script breaks or isn't there", () => {
    expect(make("echo half > out/clip-2.mp4\nexit 3\n")).toMatchObject({ code: 1, said: expect.stringContaining("Nothing was put beside the post.") });
    expect(existsSync(join(post, "clip-2.mp4"))).toBe(false);
    rmSync(join(workshop, "make.sh"));
    expect(spawnSync(process.execPath, [STUDIO, workshop, post], { encoding: "utf8" }).stdout).toMatch(/^Write .+make\.sh first\./);
  });
});
