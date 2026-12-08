// The widget package: the village's drawing code as plain JavaScript modules a
// desktop widget can import, compiled from the same source the web page uses.
// Output goes to dist/widget (git-ignored); its front door is index.js.
// Like the other scripts, it works from the repo's top folder.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { NextConfig } from "next";

const repoRoot = process.cwd();
export const WIDGET_PACKAGE_FOLDER = join(repoRoot, "dist", "widget");
const ENTRY_MODULE = "./scripts/widget-build/village.js";

const RELATIVE_IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"']*)\2/g;
const OUTSIDE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^."'][^"']*)["']/;
const SETTING_READ = /\bprocess\.env\.([A-Z_][A-Z0-9_]*)\b/g;

function javascriptFilesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".js"))
    .map((name) => join(folder, name));
}

// The source imports without file endings (Next.js resolves them). A widget
// loads plain modules, which need the full file name.
function withFullFileName(fromFile: string, specifier: string): string {
  const target = resolve(dirname(fromFile), specifier);
  if (existsSync(`${target}.js`)) return `${specifier}.js`;
  if (existsSync(join(target, "index.js"))) return `${specifier}/index.js`;
  throw new Error(`${fromFile} imports "${specifier}", which the package does not hold`);
}

// Next.js builds these settings into the page (see next.config.ts), so the
// package gets the very same values.
function withSettingsBuiltIn(file: string, code: string, builtIn: Record<string, string | undefined>): string {
  const replaced = code.replace(SETTING_READ, (read, name: string) => {
    const value = builtIn[name];
    if (value === undefined) throw new Error(`${file} reads ${read}, which next.config.ts does not build in`);
    return JSON.stringify(value);
  });
  if (/\bprocess\b/.test(replaced.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ""))) {
    throw new Error(`${file} still uses process, which a widget does not have`);
  }
  return replaced;
}

async function settingsNextBuildsIn(): Promise<Record<string, string | undefined>> {
  // Loaded by its address: written as a plain import, the hub's type check
  // would refuse the ".ts" ending that Node needs to run this script.
  const loaded: { default: NextConfig | { default: NextConfig } } = await import(
    pathToFileURL(join(repoRoot, "next.config.ts")).href
  );
  // Playwright loads TypeScript as CommonJS, which wraps the default export once more.
  const config = "default" in loaded.default ? loaded.default.default : loaded.default;
  return config.env ?? {};
}

export async function buildWidgetPackage(): Promise<void> {
  const builtIn = await settingsNextBuildsIn();
  rmSync(WIDGET_PACKAGE_FOLDER, { recursive: true, force: true });
  execFileSync(join(repoRoot, "node_modules", ".bin", "tsc"), ["-p", "scripts/widget-build/tsconfig.json"], {
    cwd: repoRoot,
    stdio: "inherit",
  });

  for (const file of javascriptFilesIn(WIDGET_PACKAGE_FOLDER)) {
    const code = readFileSync(file, "utf8").replace(
      RELATIVE_IMPORT,
      (_whole, keyword: string, quote: string, specifier: string) =>
        `${keyword}${quote}${withFullFileName(file, specifier)}${quote}`,
    );
    // Anything from outside the package (React, Node) would not load in a widget.
    const outside = OUTSIDE_IMPORT.exec(code);
    if (outside) throw new Error(`${file} imports "${outside[1]}", which a widget does not have`);
    writeFileSync(file, withSettingsBuiltIn(file, code, builtIn));
  }

  writeFileSync(join(WIDGET_PACKAGE_FOLDER, "index.js"), `export * from "${ENTRY_MODULE}";\n`);
  writeFileSync(
    join(WIDGET_PACKAGE_FOLDER, "package.json"),
    JSON.stringify({ name: "agent-hub-village", private: true, type: "module", main: "index.js" }, null, 2) + "\n",
  );
}
