import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { LookedHouseEntry } from "../../config/houses";
import { ANSWERS_FILE, ART_FOLDER, PICTURE_BYTES_AT_MOST, answerArt, artPathOf, artPictureIn, artPictureOf, listedArtOf, phoneArtReadOf, waitingArtOf } from "../../scripts/hub/phone-art";
import { phoneReadOf } from "../../scripts/hub/phone-reads";
import type { ChatDesk } from "../../scripts/hub/talk-to-house";
import { artAnswerOf, artCaptionOf } from "../../phone/art.js";

const made: string[] = [];

function freshFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-art-"));
  made.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A project folder whose art shelf holds `pictures` and lists `review`. */
function projectWith(review: unknown, pictures: Record<string, string | Buffer> = {}): { project: string; art: string } {
  const project = freshFolder();
  const art = join(project, ART_FOLDER);
  mkdirSync(art, { recursive: true });
  writeFileSync(join(art, "review.json"), typeof review === "string" ? review : JSON.stringify(review));
  for (const [name, bytes] of Object.entries(pictures)) {
    mkdirSync(join(art, name, ".."), { recursive: true });
    writeFileSync(join(art, name), bytes);
  }
  return { project, art };
}

const deskOf = (street: { project: string; folder?: string }[], houses: LookedHouseEntry[] = []) => ({ street, houses });

const robot = (id: string, madeAt: string, file = `${id}.png`) => ({ id, file, title: `Robot ${id}`, made_by: "pixel", made_at: madeAt });

describe("the art shelf's reader", () => {
  it("lists waiting pieces across houses newest first, with a picture address and no folder paths", () => {
    const demo = projectWith([robot("one", "2026-12-14T09:00:00Z"), robot("two", "2026-12-15T09:00:00Z")], { "one.png": "png", "two.png": "png" });
    const kites = projectWith([{ id: "kite", file: "art/kite.webp" }], { "art/kite.webp": "webp" });
    const desk = deskOf([
      { project: "demo-day", folder: demo.project },
      { project: "kites", folder: kites.project },
      { project: "no-folder" },
    ]);
    const pieces = waitingArtOf(desk);
    expect(pieces).toEqual([
      { project: "demo-day", id: "two", title: "Robot two", madeBy: "pixel", madeAt: "2026-12-15T09:00:00Z", picture: "/api/art/demo-day/two/picture" },
      { project: "demo-day", id: "one", title: "Robot one", madeBy: "pixel", madeAt: "2026-12-14T09:00:00Z", picture: "/api/art/demo-day/one/picture" },
      { project: "kites", id: "kite", title: "kite", madeBy: null, madeAt: null, picture: "/api/art/kites/kite/picture" },
    ]);
    expect(JSON.stringify(phoneArtReadOf(desk))).not.toContain(demo.project);
  });

  it("also reads the extra folders a house lists in config", () => {
    const extra = projectWith([robot("side", "2026-12-15T10:00:00Z")], { "side.png": "png" });
    const house = { project: "demo-day", lot: 1, folders: [extra.project] } as unknown as LookedHouseEntry;
    expect(waitingArtOf(deskOf([{ project: "demo-day", folder: freshFolder() }], [house])).map((piece) => piece.id)).toEqual(["side"]);
  });

  it("leaves out bad entries, answered pieces and pieces whose picture is missing", () => {
    const { project, art } = projectWith(
      [robot("kept", "2026-12-15T09:00:00Z"), robot("answered", "2026-12-15T09:00:00Z"), robot("gone", "2026-12-15T09:00:00Z"), { id: "../x", file: "kept.png" }, { id: "no-file" }, "words", null],
      { "kept.png": "png", "answered.png": "png" },
    );
    writeFileSync(join(art, ANSWERS_FILE), `${JSON.stringify({ id: "answered", answer: "approve", note: "", at: "2026-12-15T10:00:00Z" })}\nnot json\n`);
    expect(waitingArtOf(deskOf([{ project: "demo-day", folder: project }])).map((piece) => piece.id)).toEqual(["kept"]);
  });

  it("reads a missing, broken or non-list review.json as nothing", () => {
    expect(listedArtOf(join(freshFolder(), ART_FOLDER))).toEqual([]);
    expect(listedArtOf(projectWith("{ nope").art)).toEqual([]);
    expect(listedArtOf(projectWith({ id: "one" }).art)).toEqual([]);
  });
});

describe("the art shelf's path safety", () => {
  it("serves only png, jpg, webp or gif from inside the art folder", () => {
    const { project, art } = projectWith([], { "ok.png": "png", "ok.JPG": "jpg", "page.svg": "<svg/>", "notes.txt": "hi", "folder.png/inside.png": "png" });
    writeFileSync(join(project, "secret.png"), "secret");
    expect(artPictureIn(art, "ok.png")).toMatchObject({ type: "image/png" });
    expect(artPictureIn(art, "ok.JPG")).toMatchObject({ type: "image/jpeg" });
    for (const file of ["page.svg", "notes.txt", "folder.png", "missing.png", "../secret.png", "../../secret.png", join(project, "secret.png"), "/etc/hosts.png", "ok.png\0.png", ""]) {
      expect(artPictureIn(art, file), file).toBeNull();
    }
  });

  it("refuses links that lead out of the art folder or change the kind", () => {
    const { project, art } = projectWith([], { "real.png": "png", "page.svg": "<svg/>" });
    writeFileSync(join(project, "outside.png"), "secret");
    symlinkSync(join(project, "outside.png"), join(art, "escape.png"));
    symlinkSync(join(art, "page.svg"), join(art, "dressed.png"));
    symlinkSync(join(art, "real.png"), join(art, "alias.png"));
    expect(artPictureIn(art, "escape.png")).toBeNull();
    expect(artPictureIn(art, "dressed.png")).toBeNull();
    expect(artPictureIn(art, "alias.png")).toMatchObject({ type: "image/png" });
  });

  it("refuses a picture over the size cap", () => {
    const { art } = projectWith([], { "huge.png": Buffer.alloc(PICTURE_BYTES_AT_MOST + 1) });
    expect(artPictureIn(art, "huge.png")).toBeNull();
  });

  it("never serves a picture review.json points outside the shelf, by id", () => {
    const { project } = projectWith([{ id: "sneaky", file: "../../secret.png" }]);
    writeFileSync(join(project, "secret.png"), "secret");
    const desk = deskOf([{ project: "demo-day", folder: project }]);
    expect(artPictureOf(desk, "demo-day", "sneaky")).toBeNull();
    expect(waitingArtOf(desk)).toEqual([]);
  });

  it("reads only /api/art/<project>/<id>[/picture] with a plain id", () => {
    expect(artPathOf("/api/art/demo-day/one/picture")).toEqual({ project: "demo-day", id: "one", picture: true });
    expect(artPathOf("/api/art/demo%20day/one")).toEqual({ project: "demo day", id: "one", picture: false });
    for (const path of ["/api/art", "/api/art/demo-day", "/api/art/demo-day/one/other", "/api/art/demo-day/one/picture/more", "/api/art/demo-day/..%2Fx", "/api/art/demo-day/%2E%2E", "/api/art//one", "/api/art/demo-day/%E0%A4%A"]) {
      expect(artPathOf(path), path).toBeNull();
    }
  });
});

describe("the owner's answer", () => {
  const NOW = new Date("2026-12-15T12:00:00Z");

  it("writes the answer to that project's answers.jsonl and takes the piece off the waiting list", () => {
    const { project, art } = projectWith([robot("one", "2026-12-15T09:00:00Z"), robot("two", "2026-12-15T09:00:00Z")], { "one.png": "png", "two.png": "png" });
    const desk = deskOf([{ project: "demo-day", folder: project }]);
    expect(answerArt(desk, "demo-day", "one", { answer: "approve" }, NOW)).toEqual([200, { saved: true }]);
    expect(answerArt(desk, "demo-day", "two", { answer: "edit", note: "  Rounder eyes, warmer colours. " }, NOW)).toEqual([200, { saved: true }]);
    const lines = readFileSync(join(art, ANSWERS_FILE), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { id: "one", answer: "approve", note: "", at: NOW.toISOString() },
      { id: "two", answer: "edit", note: "Rounder eyes, warmer colours.", at: NOW.toISOString() },
    ]);
    expect(waitingArtOf(desk)).toEqual([]);
    expect(answerArt(desk, "demo-day", "one", { answer: "deny" }, NOW)[0]).toBe(404);
  });

  it("turns down an edit with no note, an unknown answer, a long note and a piece that isn't there", () => {
    const { project, art } = projectWith([robot("one", "2026-12-15T09:00:00Z")], { "one.png": "png" });
    const desk = deskOf([{ project: "demo-day", folder: project }]);
    expect(answerArt(desk, "demo-day", "one", { answer: "edit", note: "   " })).toEqual([400, { saved: false, reason: "Edit needs a short note." }]);
    expect(answerArt(desk, "demo-day", "one", { answer: "maybe" })[0]).toBe(400);
    expect(answerArt(desk, "demo-day", "one", { answer: "deny", note: "x".repeat(501) })[0]).toBe(400);
    expect(answerArt(desk, "demo-day", "nope", { answer: "deny" })[0]).toBe(404);
    expect(answerArt(desk, "other-house", "one", { answer: "deny" })[0]).toBe(404);
    expect(() => readFileSync(join(art, ANSWERS_FILE))).toThrow();
  });

  it("checks the same on the phone before sending, and captions a piece plainly", () => {
    expect(artAnswerOf("edit", " ")).toEqual({ reason: "Write a short note for the edit." });
    expect(artAnswerOf("edit", " Bigger smile ")).toEqual({ body: { answer: "edit", note: "Bigger smile" } });
    expect(artAnswerOf("approve")).toEqual({ body: { answer: "approve", note: "" } });
    expect(artCaptionOf({ project: "demo-day", madeBy: null, madeAt: null })).toBe("demo-day");
    expect(artCaptionOf({ project: "demo-day", madeBy: "pixel", madeAt: null })).toBe("demo-day · pixel");
  });
});

describe("the art read route", () => {
  it("answers GET /api/art from phone-reads and leaves other methods alone", () => {
    const { project } = projectWith([robot("one", "2026-12-15T09:00:00Z")], { "one.png": "png" });
    const desk = () => deskOf([{ project: "demo-day", folder: project }]) as unknown as ChatDesk;
    expect(phoneReadOf("GET", "/api/art", desk)).toEqual([200, { pieces: [expect.objectContaining({ id: "one" })], more: 0 }]);
    expect(phoneReadOf("POST", "/api/art", desk)).toBeNull();
  });
});
