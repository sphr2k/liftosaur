import type { IDI } from "../upstream/lambda/utils/di";
import { LogUtil } from "../upstream/lambda/utils/log";
import { handleApi } from "./api";

/** A dependency that has no Cloudflare implementation. Using it fails the request with its name. */
function unsupported(service: string): never {
  return new Proxy({}, {
    get: (_, method) => () => {
      throw new Error(`${service}.${String(method)} is not supported`);
    },
  }) as never;
}

function buildDi(): IDI {
  return {
    log: new LogUtil(),
    fetch: (input, init) => fetch(input as RequestInfo, init),
    dynamo: unsupported("dynamo"),
    s3: unsupported("s3"),
    ses: unsupported("ses"),
    secrets: unsupported("secrets"),
    lambda: unsupported("lambda"),
    cloudwatch: unsupported("cloudwatch"),
    sns: unsupported("sns"),
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/") {
      return Response.redirect(new URL("/app/", url).href, 302);
    }
    return handleApi(request, buildDi());
  },
};
