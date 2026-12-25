// The global types of @cloudflare/workers-types collide with the DOM types that upstream needs.
declare module "cloudflare:workers" {
  import type { DurableObjectState } from "@cloudflare/workers-types";

  export abstract class DurableObject<Env> {
    readonly __DURABLE_OBJECT_BRAND: never;
    protected ctx: DurableObjectState;
    protected env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}
