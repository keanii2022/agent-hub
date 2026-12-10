import type { NextConfig } from "next";

// `next dev` allows one server for each build folder. A second hub started
// from the same checkout (the browser tests start one for the decision tests)
// is given its own with HUB_BUILD_FOLDER.
const buildFolder = (process.env.HUB_BUILD_FOLDER ?? "").trim();

const nextConfig: NextConfig = {
  ...(buildFolder !== "" && { distDir: buildFolder }),
};

export default nextConfig;
