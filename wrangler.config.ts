import { mkdirSync } from "node:fs";
import { defineWranglerConfig } from "wrangler/experimental-config";

// Wrangler expects the directory before it runs the build command.
mkdirSync("build/assets", { recursive: true });

export default defineWranglerConfig({
  assetsDirectory: "./build/assets",
  build: { command: "python3 scripts/build.py" },
});
