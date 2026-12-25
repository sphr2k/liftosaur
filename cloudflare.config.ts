import { bindings, defineConfig } from "cf/config";

// The name is also the package name. The stack in sphr2k/cloud owns the deployed bindings.
export default defineConfig({
  worker: {
    name: "liftosaur",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./build/worker/index.js",
    env: {
      ASSETS: bindings.assets(),
      HOST: bindings.text("http://localhost:8787"),
    },
  },
});
