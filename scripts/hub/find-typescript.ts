// Node runs TypeScript by itself, but only finds files whose import names the
// ending. The hub's code imports "./player" without one, as TypeScript allows, so this
// tries "./player.ts" and "./player/index.ts" before giving up.

import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (problem) {
      if (!specifier.startsWith(".")) throw problem;
      for (const ending of [".ts", "/index.ts"]) {
        try {
          return nextResolve(specifier + ending, context);
        } catch {
          // Try the next ending.
        }
      }
      throw problem;
    }
  },
});
