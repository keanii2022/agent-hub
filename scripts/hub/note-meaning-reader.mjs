// Step 177: turns texts into meanings (lists of numbers) with the local model.
// It runs as its own short program so the hub never holds the model's ~500 MB:
//   node note-meaning-reader.mjs <model folder>   texts in on stdin as JSON, base64 meanings out
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
import ort from "onnxruntime-node";

const folder = process.argv[2];
const jsonOf = (name) => JSON.parse(readFileSync(join(folder, name), "utf8"));
const tokenizer = new Tokenizer(jsonOf("tokenizer.json"), jsonOf("tokenizer_config.json"));
const session = await ort.InferenceSession.create(join(folder, "onnx", "model_q4.onnx"));
const row = (numbers) => new ort.Tensor("int64", BigInt64Array.from(numbers, BigInt), [1, numbers.length]);

const meanings = [];
for (const text of JSON.parse(readFileSync(0, "utf8"))) {
  const { ids, attention_mask: mask } = tokenizer.encode(text);
  const { sentence_embedding: meaning } = await session.run({ input_ids: row(ids), attention_mask: row(mask) });
  meanings.push(Buffer.from(Float32Array.from(meaning.data).buffer).toString("base64"));
}
process.stdout.write(JSON.stringify(meanings));
