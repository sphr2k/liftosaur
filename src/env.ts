import type { DurableObjectNamespace, Fetcher, R2Bucket } from "@cloudflare/workers-types";
import type { Account } from "./account";

export interface Env {
  ASSETS: Fetcher;
  ACCOUNT: DurableObjectNamespace<Account>;
  /** Upstream's snapshots and program revisions. */
  STORAGE: R2Bucket;
  BACKUPS: R2Bucket;
  /** Origin of the app. Upstream's code reads it as `process.env.HOST`. */
  HOST: string;
  ACCESS_ISSUER?: string;
  ACCESS_AUD?: string;
  /** The Access application in front of `/mcp`. */
  MCP_ACCESS_AUD?: string;
  /** Skips Access. Only cloudflare.config.ts sets it, for `mise run dev`. */
  DEV_EMAIL?: string;
}
