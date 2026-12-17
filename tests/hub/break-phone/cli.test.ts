import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { breakFolder, cleanBreakFolders } from "../break/break-desk";

afterEach(cleanBreakFolders);

const repo = resolve(import.meta.dirname, "../../..");

/** `npm run hub:phone -- <args>` without npm, against a throwaway data folder. Never the serve command. */
function hubPhone(args: string[]) {
  const data = join(breakFolder(), "data");
  const run = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/phone-server.ts", ...args],
    { cwd: repo, encoding: "utf8", timeout: 20_000, env: { ...process.env, HUB_DATABASE_PATH: join(data, "hub.sqlite"), HUB_NOTIFIER: "" } },
  );
  return { ...run, tokenFile: join(data, "phone-token"), codeFile: join(data, "phone-pair-code") };
}

describe("hub:phone on the command line", () => {
  it("won't listen on any address, a hostname, or outside Tailscale's range, and makes no token for it", () => {
    for (const host of ["0.0.0.0", "::", "100.63.255.255", "100.128.0.1", "192.168.1.5", "localhost", "my-mac.tail1234.ts.net", "fd7a:115c:a1e1::1", "::ffff:8.8.8.8"]) {
      const run = hubPhone(["--host", host]);
      expect(run.status, host).toBe(1);
      expect(run.stderr, host).toMatch(/isn't loopback or a Tailscale address|takes an IP address/);
      expect(existsSync(run.tokenFile), host).toBe(false);
    }
    // Nine CLI starts one after another: past vitest's 5s when the whole suite shares the CPU.
  }, 30_000);

  it("refuses a bad port, a --host with no address, and words it doesn't know", () => {
    for (const args of [["--port", "0"], ["--port", "65536"], ["--port", "abc"], ["--port", "-1"], ["--host"], ["--hots", "127.0.0.1"], ["serve"]]) {
      const run = hubPhone(args);
      expect(run.status, args.join(" ")).toBe(1);
      expect(run.stderr, args.join(" ")).toMatch(/doesn't understand/);
    }
  });

  it("pair prints the token only after #, on a Tailscale IPv6 address too, and keeps the file private", () => {
    const run = hubPhone(["pair", "--host", "fd7a:115c:a1e0::1", "--port", "4999"]);
    expect(run.status).toBe(0);
    const token = readFileSync(run.tokenFile, "utf8").trim();
    const [link, codeLine] = run.stdout.trim().split("\n");
    expect(link).toBe(`http://[fd7a:115c:a1e0::1]:4999/pair#${token}`);
    expect(run.stderr).not.toContain(token);
    expect(statSync(run.tokenFile).mode & 0o777).toBe(0o600);
    const code = /the code (\d{6}) /.exec(codeLine)?.[1];
    expect(JSON.parse(readFileSync(run.codeFile, "utf8")).code).toBe(code);
    expect(statSync(run.codeFile).mode & 0o777).toBe(0o600);
  });

  it("only pair makes a code, and each pair makes a new one", () => {
    const first = hubPhone(["new-token"]);
    expect(existsSync(first.codeFile)).toBe(false);
    const codes = new Set([hubPhone(["pair"]), hubPhone(["pair"])].map((run) => /the code (\d{6}) /.exec(run.stdout)?.[1]));
    expect(codes.size).toBe(2);
  });
});
