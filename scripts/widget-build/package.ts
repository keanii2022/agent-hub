// The widget package: the village's drawing code as plain JavaScript modules a
// desktop widget can import, compiled from the village source.
// Output goes to dist/widget (git-ignored); its front door is index.js.
// Like the other scripts, it works from the repo's top folder.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const repoRoot = process.cwd();
export const WIDGET_PACKAGE_FOLDER = join(repoRoot, "dist", "widget");
export const PHONE_PACKAGE_FOLDER = join(repoRoot, "dist", "phone-village");
const ENTRY_MODULE = "./scripts/widget-build/village.js";

const RELATIVE_IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"']*)\2/g;
const OUTSIDE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^."'][^"']*)["']/;

function javascriptFilesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".js"))
    .map((name) => join(folder, name));
}

// The source imports without file endings (TypeScript resolves them). A widget
// loads plain modules, which need the full file name.
function withFullFileName(fromFile: string, specifier: string): string {
  const target = resolve(dirname(fromFile), specifier);
  if (existsSync(`${target}.js`)) return `${specifier}.js`;
  if (existsSync(join(target, "index.js"))) return `${specifier}/index.js`;
  throw new Error(`${fromFile} imports "${specifier}", which the package does not hold`);
}

// A widget has no process, so code that reads one would break only once loaded.
function withoutProcess(file: string, code: string): string {
  if (/\bprocess\b/.test(code.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ""))) {
    throw new Error(`${file} uses process, which a widget does not have`);
  }
  return code;
}

/** Builds into `folder`: the widget's own, or another, such as the phone page's (step 61), so two builds never clear each other's. */
// Builds next to `folder` and swaps it in at the end, so a server already
// serving `folder` (a second hub:phone in this checkout) never sees it half built.
export async function buildWidgetPackage(folder: string = WIDGET_PACKAGE_FOLDER): Promise<void> {
  const building = `${folder}.building-${process.pid}`;
  rmSync(building, { recursive: true, force: true });
  try {
    compileInto(building);
    swapIn(building, folder);
  } finally {
    rmSync(building, { recursive: true, force: true });
  }
}

function swapIn(built: string, folder: string): void {
  const old = `${folder}.old-${process.pid}`;
  try {
    renameSync(folder, old);
  } catch {
    // Nothing there yet, or another build moved it first.
  }
  try {
    renameSync(built, folder);
  } catch {
    // Another build put its copy in first; it's built from the same source.
  }
  rmSync(old, { recursive: true, force: true });
}

// A git worktree has no node_modules of its own; Node finds the main checkout's by looking upward, so this does too.
function tscPath(): string {
  for (let folder = repoRoot; ; folder = dirname(folder)) {
    const tsc = join(folder, "node_modules", ".bin", "tsc");
    if (existsSync(tsc) || dirname(folder) === folder) return tsc;
  }
}

function compileInto(folder: string): void {
  execFileSync(tscPath(), ["-p", "scripts/widget-build/tsconfig.json", "--outDir", folder], {
    cwd: repoRoot,
    stdio: "inherit",
  });

  for (const file of javascriptFilesIn(folder)) {
    const code = readFileSync(file, "utf8").replace(
      RELATIVE_IMPORT,
      (_whole, keyword: string, quote: string, specifier: string) =>
        `${keyword}${quote}${withFullFileName(file, specifier)}${quote}`,
    );
    // Anything from outside the package (React, Node) would not load in a widget.
    const outside = OUTSIDE_IMPORT.exec(code);
    if (outside) throw new Error(`${file} imports "${outside[1]}", which a widget does not have`);
    writeFileSync(file, withoutProcess(file, code));
  }

  writeFileSync(join(folder, "index.js"), `export * from "${ENTRY_MODULE}";\n`);
  writeFileSync(
    join(folder, "package.json"),
    JSON.stringify({ name: "agent-hub-village", private: true, type: "module", main: "index.js" }, null, 2) + "\n",
  );
}
