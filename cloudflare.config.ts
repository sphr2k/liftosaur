import { bindings, defineConfig, exports } from "cf/config";

// The name is also the package name. The stack in sphr2k/cloud owns the deployed bindings and the nightly trigger.
export default defineConfig({
  worker: {
    name: "liftosaur",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./build/worker/index.js",
    exports: { Account: exports.durableObject({ storage: "sqlite" }) },
    env: {
      ASSETS: bindings.assets(),
      ACCOUNT: bindings.durableObject({ worker: "liftosaur", exportName: "Account" }),
      STORAGE: bindings.r2({ name: "liftosaur-storage" }),
      BACKUPS: bindings.r2({ name: "liftosaur-backups" }),
      HOST: bindings.text("http://localhost:8787"),
      DEV_EMAIL: bindings.text("dev@example.com"),
    },
  },
});
