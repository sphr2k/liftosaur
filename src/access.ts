import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Env } from "./env";

let keys: JWTVerifyGetKey | undefined;

/** The email in a valid Cloudflare Access token, or undefined. */
export async function accessEmail(request: Request, env: Env): Promise<string | undefined> {
  if (env.DEV_EMAIL) return env.DEV_EMAIL;
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token || !env.ACCESS_ISSUER || !env.ACCESS_AUD) return undefined;
  keys ??= createRemoteJWKSet(new URL("/cdn-cgi/access/certs", env.ACCESS_ISSUER));
  try {
    const { payload } = await jwtVerify(token, keys, { issuer: env.ACCESS_ISSUER, audience: env.ACCESS_AUD });
    return typeof payload.email === "string" ? payload.email : undefined;
  } catch (error) {
    console.error("Access token rejected:", String(error));
    return undefined;
  }
}
