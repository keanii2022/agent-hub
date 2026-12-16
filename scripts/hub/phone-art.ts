// The crew's art up for review (step 101). Any project drops preview pictures
// in <project folder>/.hub/art/ with a review.json list beside them:
//   [{ "id": "robot-1", "file": "robot-1.png", "title": "Friendly robot", "made_by": "pixel", "made_at": "2026-12-15T09:00:00Z" }]
// GET /api/art lists what still waits across the street's houses, GET
// /api/art/<project>/<id>/picture serves one picture, and POST
// /api/art/<project>/<id> writes the owner's answer to answers.jsonl in that
// same folder, where the project's next run reads it. Pictures are served only
// from inside an art folder, and only png, jpg, webp or gif.

import { appendFileSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { planFoldersOf } from "../../lib/hub/plans-on-disk";
import { isForSale } from "../../lib/village/houses";
import type { ChatDesk } from "./talk-to-house";

export const ART_FOLDER = join(".hub", "art");
export const REVIEW_FILE = "review.json";
export const ANSWERS_FILE = "answers.jsonl";
export const ART_PIECES_AT_MOST = 50;
export const PICTURE_BYTES_AT_MOST = 10 * 1024 * 1024;
export const NOTE_LETTERS_AT_MOST = 500;
const LIST_BYTES_AT_MOST = 256 * 1024;
const TITLE_LETTERS_AT_MOST = 120;
const ID_SHAPE = /^[\w][\w.-]{0,79}$/;
// No svg: it can carry scripts, and these come from any project's folder.
const PICTURE_TYPES: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const ANSWERS = ["approve", "deny", "edit"] as const;

export type ArtAnswer = (typeof ANSWERS)[number];
export type ArtPiece = { project: string; id: string; title: string; madeBy: string | null; madeAt: string | null; picture: string };
export type ArtPicture = { file: string; type: string };
type Listed = { id: string; file: string; title: string; madeBy: string | null; madeAt: string | null };
type Shelf = { project: string; folder: string };

const trimmed = (words: string, most: number) => (words.length > most ? `${words.slice(0, most - 1).trimEnd()}…` : words);

/** Every art folder on the street: each house's own folder, then the folders config/houses.ts lists for it. */
export function artShelvesOf(desk: Pick<ChatDesk, "street" | "houses">): Shelf[] {
  const seen = new Set<string>();
  const shelves: Shelf[] = [];
  for (const { project, folder } of desk.street) {
    const house = desk.houses.find((each) => !isForSale(each) && each.project === project);
    const listed = house === undefined || isForSale(house) ? [] : planFoldersOf(house, { plansFolder: null, hubFolder: process.cwd(), houses: desk.houses });
    for (const each of [...(folder === undefined ? [] : [folder]), ...listed]) {
      const art = resolve(each, ART_FOLDER);
      if (seen.has(art)) continue;
      seen.add(art);
      shelves.push({ project, folder: art });
    }
  }
  return shelves;
}

/** The pieces review.json lists, the ones that don't fit the shape left out; none when it's missing, too big or not a list. */
export function listedArtOf(artFolder: string): Listed[] {
  let list: unknown;
  try {
    const path = join(artFolder, REVIEW_FILE);
    if (statSync(path).size > LIST_BYTES_AT_MOST) return [];
    list = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry): Listed[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const { id, file, title, made_by: madeBy, made_at: madeAt } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !ID_SHAPE.test(id) || typeof file !== "string" || file === "") return [];
    return [
      {
        id,
        file,
        title: trimmed(typeof title === "string" && title.trim() !== "" ? title.trim() : id, TITLE_LETTERS_AT_MOST),
        madeBy: typeof madeBy === "string" && madeBy.trim() !== "" ? trimmed(madeBy.trim(), 40) : null,
        madeAt: typeof madeAt === "string" && Number.isFinite(Date.parse(madeAt)) ? madeAt : null,
      },
    ];
  });
}

/** The ids answers.jsonl already holds an answer for. */
export function answeredIdsOf(artFolder: string): Set<string> {
  let lines: string[];
  try {
    lines = readFileSync(join(artFolder, ANSWERS_FILE), "utf8").split("\n");
  } catch {
    return new Set();
  }
  const ids = new Set<string>();
  for (const line of lines) {
    try {
      const { id } = JSON.parse(line) as { id?: unknown };
      if (typeof id === "string") ids.add(id);
    } catch {}
  }
  return ids;
}

/** The picture `file` names, or null unless it is a png, jpg, webp or gif no bigger than the cap whose real path (links followed) stays inside the art folder. */
export function artPictureIn(artFolder: string, file: string): ArtPicture | null {
  const type = PICTURE_TYPES[extname(file).toLowerCase()];
  if (type === undefined || file.includes("\0")) return null;
  const shelf = resolve(artFolder);
  const asked = resolve(shelf, file);
  if (!asked.startsWith(shelf + sep)) return null;
  try {
    const real = realpathSync(asked);
    if (!real.startsWith(realpathSync(shelf) + sep) || PICTURE_TYPES[extname(real).toLowerCase()] !== type) return null;
    const facts = statSync(real);
    if (!facts.isFile() || facts.size > PICTURE_BYTES_AT_MOST) return null;
    return { file: real, type };
  } catch {
    return null;
  }
}

const pictureUrlOf = (project: string, id: string) => `/api/art/${encodeURIComponent(project)}/${encodeURIComponent(id)}/picture`;

/** Pieces still waiting on the owner, newest first: listed, not answered, and with a picture the hub will serve. */
export function waitingArtOf(desk: Pick<ChatDesk, "street" | "houses">): ArtPiece[] {
  const pieces = artShelvesOf(desk).flatMap(({ project, folder }) => {
    const answered = answeredIdsOf(folder);
    return listedArtOf(folder)
      .filter((piece) => !answered.has(piece.id) && artPictureIn(folder, piece.file) !== null)
      .map(({ id, title, madeBy, madeAt }): ArtPiece => ({ project, id, title, madeBy, madeAt, picture: pictureUrlOf(project, id) }));
  });
  return pieces.sort((one, other) => (other.madeAt === null ? 0 : Date.parse(other.madeAt)) - (one.madeAt === null ? 0 : Date.parse(one.madeAt)));
}

export function phoneArtReadOf(desk: Pick<ChatDesk, "street" | "houses">): [number, unknown] {
  const pieces = waitingArtOf(desk);
  return [200, { pieces: pieces.slice(0, ART_PIECES_AT_MOST), more: Math.max(0, pieces.length - ART_PIECES_AT_MOST) }];
}

/** The art folder where `id` still waits for `project`, with its listing; null when nothing there waits under that id. */
function waitingPieceOf(desk: Pick<ChatDesk, "street" | "houses">, project: string, id: string): { folder: string; piece: Listed } | null {
  for (const shelf of artShelvesOf(desk)) {
    if (shelf.project !== project || answeredIdsOf(shelf.folder).has(id)) continue;
    const piece = listedArtOf(shelf.folder).find((each) => each.id === id);
    if (piece !== undefined) return { folder: shelf.folder, piece };
  }
  return null;
}

export function artPictureOf(desk: Pick<ChatDesk, "street" | "houses">, project: string, id: string): ArtPicture | null {
  const waiting = waitingPieceOf(desk, project, id);
  return waiting === null ? null : artPictureIn(waiting.folder, waiting.piece.file);
}

/** Writes the owner's answer for one waiting piece. Edit needs a note; the piece then leaves the waiting list. */
export function answerArt(desk: Pick<ChatDesk, "street" | "houses">, project: string, id: string, body: Record<string, unknown>, now: Date = new Date()): [number, unknown] {
  const answer = body.answer;
  if (typeof answer !== "string" || !(ANSWERS as readonly string[]).includes(answer)) return [400, { saved: false, reason: "Pick Approve, Deny or Edit." }];
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (answer === "edit" && note === "") return [400, { saved: false, reason: "Edit needs a short note." }];
  if (note.length > NOTE_LETTERS_AT_MOST) return [400, { saved: false, reason: `Keep the note under ${NOTE_LETTERS_AT_MOST} letters.` }];
  const waiting = waitingPieceOf(desk, project, id);
  if (waiting === null) return [404, { saved: false, reason: "That piece isn't waiting anymore." }];
  appendFileSync(join(waiting.folder, ANSWERS_FILE), `${JSON.stringify({ id, answer, note, at: now.toISOString() })}\n`);
  return [200, { saved: true }];
}

/** project and id from /api/art/<project>/<id>[/picture], or null when the path isn't that shape. */
export function artPathOf(path: string): { project: string; id: string; picture: boolean } | null {
  const [, api, art, project, id, picture, ...more] = path.split("/");
  if (api !== "api" || art !== "art" || project === undefined || id === undefined || more.length > 0) return null;
  if (picture !== undefined && picture !== "picture") return null;
  try {
    const named = { project: decodeURIComponent(project), id: decodeURIComponent(id), picture: picture !== undefined };
    return named.project === "" || !ID_SHAPE.test(named.id) ? null : named;
  } catch {
    return null;
  }
}

/** The answer call (POST /api/art/<project>/<id>), or null when the call is someone else's. Call only after the pairing cookie is checked. */
export async function phoneArtAnswerOf(method: string, path: string, readBody: () => Promise<Record<string, unknown> | null>, desk: () => Pick<ChatDesk, "street" | "houses">): Promise<[number, unknown] | null> {
  if (method !== "POST") return null;
  const named = artPathOf(path);
  if (named === null || named.picture) return null;
  const body = await readBody();
  if (body === null) return [400, { saved: false, reason: "The phone sent something the hub didn't understand." }];
  return answerArt(desk(), named.project, named.id, body);
}
