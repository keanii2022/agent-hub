import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
const installed = Object.keys({
  ...packageJson.dependencies,
  ...packageJson.devDependencies,
});

const aiPackages = /^(openai|ai|langchain|ollama|cohere-ai|replicate)$|^@(anthropic-ai|openai|langchain|google\/generative-ai|ai-sdk|mistralai)\b/;
// three is allowed: the 3D stage (step 153) is built on it.
const gamePackages = /^(phaser|pixi\.js|kaboom|kaplay|excalibur|melonjs|matter-js|babylonjs)$|^@(pixi|babylonjs)\//;

describe("skeleton", () => {
  it("has one command that puts the hub on the desktop, and no web server", () => {
    expect(packageJson.scripts["widget:install"]).toBeTruthy();
    expect(packageJson.scripts.hub).toBeUndefined();
  });

  it("installs no AI packages", () => {
    expect(installed.filter((name) => aiPackages.test(name))).toEqual([]);
  });

  it("installs no game packages", () => {
    expect(installed.filter((name) => gamePackages.test(name))).toEqual([]);
  });
});
