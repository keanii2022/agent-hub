import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pageOf, resumeFileOf, SIZES, wordsOfFile, type Printer } from "../../scripts/hub/resume-page";
import { addPerson, changePerson, personFolderOf, personOf, type Resume } from "../../scripts/hub/resume-tool";
import type { ChatDesk } from "../../scripts/hub/talk-to-house";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const folder = () => (roots.push(mkdtempSync(join(tmpdir(), "resume-page-"))), roots.at(-1)!);

const line = { plain: "Ran the register <fast>", polished: "Operated the register", from: ["F1"] };
const resume: Resume = { sections: [{ title: "Work", entries: [{ heading: "Diner", place: "", when: "2025", from: ["F1"], lines: [line] }] }], skills: [] };
const contact = { fullName: "Robin Vale", phone: "", email: "robin@example.com", city: "", link: "" };

describe("the page", () => {
  it("shows one way of saying it, with nothing from anyone's words run as code", () => {
    const plain = pageOf(resume, contact, "plain", 10);
    expect(plain).toContain("Ran the register &lt;fast&gt;");
    expect(plain).not.toContain("Operated");
    expect(pageOf(resume, contact, "polished", 10)).toContain("Operated the register");
  });

  it("gets smaller until it fits on one page, and is made once", async () => {
    const root = folder();
    const desk = { chatsFolder: join(root, "data", "chats"), now: new Date("2026-12-25T10:00:00Z") } as unknown as ChatDesk;
    const { id } = addPerson(desk, { mine: true })[1] as { id: string };
    changePerson(desk, id, { resume: "Ran the register" });
    const file = join(personFolderOf(desk.chatsFolder, id), "person.json");
    const printed: string[] = [];
    const print: Printer = async (html, out, kind) => {
      printed.push(kind);
      const isSmall = readFileSync(html, "utf8").includes(`html{font-size:${SIZES[2]}pt}`);
      writeFileSync(out, kind === "png" ? "picture" : isSmall ? "/Type /Page " : "/Type /Page /Type /Page /Type /Pages");
    };
    expect(await resumeFileOf(desk.chatsFolder, id, "plain", "pdf", print)).toBeNull();
    const { createHash } = await import("node:crypto");
    const basis = createHash("sha256").update(JSON.stringify([[{ id: "F1", text: "Ran the register" }], "", ""])).digest("hex").slice(0, 16);
    writeFileSync(file, JSON.stringify({ ...personOf(desk.chatsFolder, id), made: { basis, resume, leftOut: [] } }));
    const [pdf, png] = await Promise.all([resumeFileOf(desk.chatsFolder, id, "plain", "pdf", print), resumeFileOf(desk.chatsFolder, id, "plain", "png", print)]);
    expect(pdf!.toString()).toBe("/Type /Page ");
    expect(png!.toString()).toBe("picture");
    expect(printed).toEqual(["pdf", "pdf", "pdf", "png"]);
  });
});

describe("reading a file somebody already has", () => {
  it("takes the words out of a Word file and plain text", () => {
    const root = folder();
    mkdirSync(join(root, "in"));
    writeFileSync(join(root, "in", "a.txt"), "Robin Vale\nRan the register");
    execFileSync("textutil", ["-convert", "docx", join(root, "in", "a.txt")]);
    expect(wordsOfFile(readFileSync(join(root, "in", "a.docx")), root)).toBe("Robin Vale\nRan the register");
    expect(wordsOfFile(Buffer.from("Ran  the register\r\n\r\n\r\n\r\nBoxed cakes"), root)).toBe("Ran the register\n\nBoxed cakes");
  });

  it("says no to a picture, an empty file and a broken PDF", () => {
    const root = folder();
    for (const bytes of [Buffer.from([0xff, 0xd8, 0, 0, 1]), Buffer.from("  \n"), Buffer.from("%PDF-1.4 nothing here")]) expect(wordsOfFile(bytes, root)).toBeNull();
  });
});
