// Step 177: puts the notebook's small model on this Mac, once, then reads every note with it.
//   npm run hub:notebook-model
// This is the only part of notebook search that uses the network. Searching never does.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hubDatabasePath } from "../../lib/hub/running";
import { notebookFolderOf, searchCrewNotes } from "./crew-notebook";
import { localReaderOf, modelFolderOf, notesLeftToRead } from "./note-meaning";

const FROM = "https://huggingface.co/onnx-community/embeddinggemma-300m-ONNX/resolve/5090578d9565bb06545b4552f76e6bc2c93e4a66";
/** Each file with its fingerprint, so a changed or half-finished download is never used. */
const FILES: Record<string, string> = {
  "tokenizer.json": "4dda02faaf32bc91031dc8c88457ac272b00c1016cc679757d1c441b248b9c47",
  "tokenizer_config.json": "3ca953eea6c3c9fcda9cf3df22949ff18b216f7c74bd6459230f3f1013953f3a",
  "onnx/model_q4.onnx": "ad1dfee81a70f7944b9b9d1cc6e48075b832881cf33fab2f2b248be78f3f0043",
  "onnx/model_q4.onnx_data": "599962c3143b040de2dd05e5975be3e9091dd067cacc6a8f7186e3203bab9e02",
};

const printOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

async function fetchModel(folder: string): Promise<void> {
  for (const [name, print] of Object.entries(FILES)) {
    const path = join(folder, name);
    if (existsSync(path) && printOf(readFileSync(path)) === print) continue;
    console.log(`Downloading ${name}`);
    const answer = await fetch(`${FROM}/${name}`);
    if (!answer.ok) throw new Error(`${name} didn't download (${answer.status}).`);
    const bytes = new Uint8Array(await answer.arrayBuffer());
    if (printOf(bytes) !== print) throw new Error(`${name} isn't the file it should be, so it wasn't kept.`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.part`, bytes);
    renameSync(`${path}.part`, path);
  }
}

function readEveryNote(dataFolder: string): void {
  if (localReaderOf(dataFolder)?.read(["hello"]) == null) throw new Error("The model is here but wouldn't start. The notebook keeps searching by words.");
  for (let left = Infinity; ; ) {
    searchCrewNotes(dataFolder, { words: "every note" });
    const now = notesLeftToRead(notebookFolderOf(dataFolder));
    if (now === 0) return;
    if (now >= left) throw new Error(`${now} notes couldn't be read.`);
    left = now;
  }
}

const dataFolder = dirname(hubDatabasePath());
await fetchModel(modelFolderOf(dataFolder));
readEveryNote(dataFolder);
console.log("The crew notebook now searches by meaning.");
