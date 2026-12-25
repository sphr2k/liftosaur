import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import type { Env } from "./env";

let keys: JWTVerifyGetKey | undefined;

/** The content of a valid Cloudflare Access token for this application, or undefined. */
async function accessToken(request: Request, env: Env, audience?: string): Promise<JWTPayload | undefined> {
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token || !env.ACCESS_ISSUER || !audience) return undefined;
  keys ??= createRemoteJWKSet(new URL("/cdn-cgi/access/certs", env.ACCESS_ISSUER));
  try {
    return (await jwtVerify(token, keys, { issuer: env.ACCESS_ISSUER, audience })).payload;
  } catch (error) {
    console.error("Access token rejected:", String(error));
    return undefined;
  }
}

/** The email of the person who logged in to the app, or undefined. */
export async function accessEmail(request: Request, env: Env): Promise<string | undefined> {
  if (env.DEV_EMAIL) return env.DEV_EMAIL;
  const email = (await accessToken(request, env, env.ACCESS_AUD))?.email;
  return typeof email === "string" ? email : undefined;
}

/** Whether the request comes from the MCP portal, which has its own Access application and no person. */
export async function isMcpPortal(request: Request, env: Env): Promise<boolean> {
  return !!env.DEV_EMAIL || !!(await accessToken(request, env, env.MCP_ACCESS_AUD));
}
