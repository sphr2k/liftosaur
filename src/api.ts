import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { getRawHandler } from "../upstream/lambda/index";
import type { IDI } from "../upstream/lambda/utils/di";

async function toEvent(request: Request): Promise<APIGatewayProxyEvent> {
  const url = new URL(request.url);
  return {
    httpMethod: request.method,
    path: url.pathname,
    queryStringParameters: Object.fromEntries(url.searchParams),
    headers: { ...Object.fromEntries(request.headers), host: url.host },
    body: await request.text(),
    isBase64Encoded: false,
  } as unknown as APIGatewayProxyEvent;
}

function toResponse(result: APIGatewayProxyResult): Response {
  const body = result.isBase64Encoded ? Buffer.from(result.body, "base64") : result.body;
  const headers = new Headers();
  for (const [name, value] of Object.entries(result.headers ?? {})) {
    headers.set(name, String(value));
  }
  headers.set("cache-control", "private, no-store");
  const encoded = headers.has("content-encoding");
  const empty = [204, 304].includes(result.statusCode);
  return new Response(empty ? null : body, {
    status: result.statusCode,
    headers,
    encodeBody: encoded ? "manual" : "automatic",
  } as ResponseInit);
}

/** Answer a request with upstream's API, on the given dependencies. */
export async function handleApi(request: Request, di: IDI): Promise<Response> {
  const handler = getRawHandler(() => di);
  const event = await toEvent(request);
  const context = { getRemainingTimeInMillis: () => 30_000 };
  return toResponse((await handler(event, context as never)) as APIGatewayProxyResult);
}
