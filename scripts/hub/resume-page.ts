import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Wording } from "../../lib/hub/resume-check";
import { personFolderOf, personOf, readyResumeOf, RESUME_LETTERS_AT_MOST, type Contact, type Resume } from "./resume-tool";

/** A resume in and out of the Mac (step 182): words out of a file somebody already has, and one page to send. Only what macOS and Chrome already do. */
const READ_TIMEOUT_MS = 20_000;
const PRINT_TIMEOUT_MS = 30_000;
export const RESUME_FILE_BYTES_AT_MOST = 8 * 1024 * 1024;

const READ_PDF = 'ObjC.import("PDFKit"); function run(argv) { const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0])); return pdf.isNil() ? "" : ObjC.unwrap(pdf.string) || ""; }';

const startsWith = (bytes: Buffer, words: string): boolean => bytes.subarray(0, words.length).toString("latin1") === words;

/** The words in a PDF, a Word file or plain text; null when there are none to read, such as a photo saved as a PDF. */
export function wordsOfFile(bytes: Buffer, folder: string): string | null {
  const kind = startsWith(bytes, "%PDF") ? "pdf" : startsWith(bytes, "PK\u0003\u0004") ? "docx" : startsWith(bytes, "\u00d0\u00cf\u0011\u00e0") ? "doc" : startsWith(bytes, "{\\rtf") ? "rtf" : "txt";
  if (kind === "txt" && bytes.includes(0)) return null;
  const inside = mkdtempSync(join(folder, "reading-"));
  try {
    const file = join(inside, `resume.${kind}`);
    if (kind !== "txt") writeFileSync(file, bytes, { mode: 0o600 });
    const options = { encoding: "utf8" as const, timeout: READ_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] as ("ignore" | "pipe")[] };
    const text = kind === "txt" ? bytes.toString("utf8")
      : kind === "pdf" ? execFileSync("osascript", ["-l", "JavaScript", "-e", READ_PDF, file], options)
      : execFileSync("textutil", ["-convert", "txt", "-stdout", file], options);
    const words = text.replaceAll(/\r\n?|\u2028|\f/g, "\n").replaceAll(/[ \t\u00a0]+/g, " ").replaceAll(/ ?\n ?/g, "\n").replaceAll(/\n{3,}/g, "\n\n").trim().slice(0, RESUME_LETTERS_AT_MOST);
    return /\p{L}{2}/u.test(words) ? words : null;
  } catch {
    return null;
  } finally {
    rmSync(inside, { recursive: true, force: true });
  }
}

const safe = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Steps down until it all fits on one page. */
export const SIZES = [10.5, 10, 9.5, 9, 8.5] as const;

export function pageOf(resume: Resume, contact: Contact, wording: Wording, size: number): string {
  const reach = [contact.phone, contact.email, contact.city, contact.link].filter(Boolean).map(safe).join(" &nbsp;·&nbsp; ");
  const sections = resume.sections.map((section) => `<section><h2>${section.title}</h2>${section.entries.map((entry) => {
    const title = [entry.heading && `<b>${safe(entry.heading)}</b>`, entry.place && safe(entry.place)].filter(Boolean).join(", ");
    return `<article>${title || entry.when ? `<h3><span>${title}</span><time>${safe(entry.when)}</time></h3>` : ""}${entry.lines.length > 0 ? `<ul>${entry.lines.map((line) => `<li>${safe(line[wording])}</li>`).join("")}</ul>` : ""}</article>`;
  }).join("")}</section>`).join("");
  const skills = resume.skills.length > 0 ? `<section><h2>Skills</h2><p>${resume.skills.map((skill) => safe(skill.name)).join(", ")}</p></section>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${safe(contact.fullName || "Resume")}</title><style>
@page{size:Letter;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
html{font-size:${size}pt}
body{width:8.5in;min-height:11in;padding:.7in .8in;background:#fff;color:#1a1a1a;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;line-height:1.42}
h1{font-size:2.1em;font-weight:600;letter-spacing:-.01em;line-height:1.15}
header p{margin-top:.35em;color:#444}
section{margin-top:1.5em}
h2{font-size:1em;font-weight:600;padding-bottom:.25em;border-bottom:.6pt solid #bbb}
article{margin-top:.75em;break-inside:avoid}
h3{display:flex;justify-content:space-between;gap:1em;font-size:1em;font-weight:400}
h3 b{font-weight:600}
time{color:#555;white-space:nowrap}
ul{margin:.2em 0 0 1.1em}
li{margin-top:.15em}
section>p{margin-top:.5em}
</style></head><body>${contact.fullName || reach ? `<header>${contact.fullName ? `<h1>${safe(contact.fullName)}</h1>` : ""}${reach ? `<p>${reach}</p>` : ""}</header>` : ""}${sections}${skills}</body></html>`;
}

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function browserOf(): string | null {
  if (existsSync(CHROME)) return CHROME;
  const kept = join(homedir(), "Library", "Caches", "ms-playwright");
  const builds = existsSync(kept) ? readdirSync(kept).filter((name) => name.startsWith("chromium_headless_shell-")).sort().reverse() : [];
  return builds.flatMap((name) => ["chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64"].map((kind) => join(kept, name, kind, "chrome-headless-shell"))).find((file) => existsSync(file)) ?? null;
}

/** Prints an HTML file as a PDF or a picture. Its own throwaway profile, so Keani's Chrome is never touched. */
export type Printer = (htmlFile: string, outFile: string, kind: "pdf" | "png") => Promise<void>;

export const chromePrinter: Printer = (htmlFile, outFile, kind) => new Promise((done, fail) => {
  const browser = browserOf();
  if (browser === null) return fail(new Error("No browser to print with."));
  const profile = mkdtempSync(join(outFile, "..", "profile-"));
  const how = kind === "pdf" ? ["--no-pdf-header-footer", `--print-to-pdf=${outFile}`] : ["--window-size=816,1056", "--force-device-scale-factor=2", "--hide-scrollbars", `--screenshot=${outFile}`];
  execFile(browser, ["--headless", "--disable-gpu", "--no-first-run", "--disable-extensions", "--disable-background-networking", "--use-mock-keychain", `--user-data-dir=${profile}`, ...how, `file://${encodeURI(htmlFile)}`], { timeout: PRINT_TIMEOUT_MS }, (problem) => {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    // Chrome can grumble on its way out after the file is already written.
    if (existsSync(outFile)) done();
    else fail(problem ?? new Error("Nothing was printed."));
  });
});

const pagesIn = (pdf: Buffer): number => pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length ?? 0;

const printing = new Map<string, Promise<Buffer | null>>();

/** The page to look at or send, made once for each version of the words. Null when there's no finished resume. */
export async function resumeFileOf(chatsFolder: string, id: string, wording: Wording, kind: "pdf" | "png", print: Printer = chromePrinter): Promise<Buffer | null> {
  const person = personOf(chatsFolder, id);
  const ready = person === null ? null : readyResumeOf(person);
  if (ready === null) return null;
  const folder = join(personFolderOf(chatsFolder, id), "pages");
  const stamp = `${ready.basis}-${person!.updatedAt.replaceAll(/\D/g, "")}-${wording}`;
  const madeFile = join(folder, `${stamp}.${kind}`);
  if (existsSync(madeFile)) return readFileSync(madeFile);
  const going = printing.get(`${id}/${stamp}`) ?? makeBoth().finally(() => printing.delete(`${id}/${stamp}`));
  printing.set(`${id}/${stamp}`, going);
  await going;
  return existsSync(madeFile) ? readFileSync(madeFile) : null;

  async function makeBoth(): Promise<null> {
    mkdirSync(folder, { recursive: true });
    const html = join(folder, `${stamp}.html`);
    const [pdf, png] = [join(folder, `${stamp}.draft.pdf`), join(folder, `${stamp}.draft.png`)];
    for (const size of SIZES) {
      writeFileSync(html, pageOf(ready!.resume, ready!.contact, wording, size));
      rmSync(pdf, { force: true });
      await print(html, pdf, "pdf");
      if (pagesIn(readFileSync(pdf)) <= 1) break;
    }
    await print(html, png, "png");
    rmSync(html, { force: true });
    renameSync(png, join(folder, `${stamp}.png`));
    renameSync(pdf, join(folder, `${stamp}.pdf`));
    return null;
  }
}
