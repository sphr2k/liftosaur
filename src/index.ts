import "./globals";
import type { ScheduledController } from "@cloudflare/workers-types";
import { accessEmail, isMcpPortal } from "./access";
import type { Env } from "./env";

export { Account } from "./account";

const account = (env: Env) => env.ACCOUNT.getByName("account");

export default {
  // Static assets are served before the Worker runs.
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      await account(env).health();
      return new Response("ok");
    }
    if (url.pathname === "/mcp") {
      if (!(await isMcpPortal(request, env))) return new Response("Cloudflare Access login required", { status: 401 });
      return account(env).mcp(request as never) as unknown as Promise<Response>;
    }
    const email = await accessEmail(request, env);
    if (!email) return new Response("Cloudflare Access login required", { status: 401 });
    if (url.pathname === "/") return Response.redirect(new URL("/app/", url).href, 302);
    // Upstream serves the exercise images from its own bucket.
    if (url.pathname.startsWith("/externalimages/")) {
      return fetch(`https://liftosaurimages2.s3-us-west-2.amazonaws.com/${url.pathname.slice("/externalimages/".length)}`);
    }
    return account(env).api(request as never, email) as unknown as Promise<Response>;
  },
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    await account(env).backup(new Date(controller.scheduledTime));
  },
};
