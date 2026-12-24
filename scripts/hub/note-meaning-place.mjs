import { fileURLToPath } from "node:url";

// In its own .mjs because Playwright loads the .ts files as CommonJS, where import.meta is a syntax error.
export const READER = fileURLToPath(new URL("./note-meaning-reader.mjs", import.meta.url));
