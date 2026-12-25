import { DurableObject } from "cloudflare:workers";
import type { DurableObjectState } from "@cloudflare/workers-types";
import { ApiKeyDao } from "../upstream/lambda/dao/apiKeyDao";
import { FreeUserDao } from "../upstream/lambda/dao/freeUserDao";
import { UserDao } from "../upstream/lambda/dao/userDao";
import type { IDI } from "../upstream/lambda/utils/di";
import { LogUtil } from "../upstream/lambda/utils/log";
import { SessionCookie_build } from "../upstream/lambda/utils/sessionCookie";
import { handleApi } from "./api";
import { SqliteDynamo } from "./dynamo";
import type { Env } from "./env";
import { R2Storage } from "./r2";

/** Upstream's id of the one account. */
const USER_ID = "account";
/** The name of the portal's API key in the app. */
const MCP_KEY = "MCP portal";

/** A dependency that has no Cloudflare implementation. Using it fails the request with its name. */
function unsupported(service: string, methods: object = {}): never {
  return new Proxy(methods, {
    get: (target, method) => Reflect.get(target, method) ?? (() => {
      throw new Error(`${service}.${String(method)} is not supported`);
    }),
  }) as never;
}

/** The nightly copies. The bucket's lifecycle rules delete each prefix by age. */
function backupKeys(time: Date): string[] {
  const file = `${time.toISOString().slice(0, 10)}.json`;
  return [
    `daily/${file}`,
    ...(time.getUTCDay() === 0 ? [`weekly/${file}`] : []),
    ...(time.getUTCDate() === 1 ? [`monthly/${file}`] : []),
  ];
}

/** Holds the one account and runs upstream's API on it. */
export class Account extends DurableObject<Env> {
  // Upstream only sees sessions that this object issues itself, so the secret need not outlive it.
  private readonly cookieSecret = crypto.randomUUID();
  private readonly di: IDI;
  private last: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const log = new LogUtil();
    this.di = {
      log,
      dynamo: new SqliteDynamo(ctx.storage.sql, log),
      s3: new R2Storage(env.STORAGE),
      secrets: unsupported("secrets", { getCookieSecret: async () => this.cookieSecret }),
      ses: unsupported("ses"),
      lambda: unsupported("lambda"),
      cloudwatch: unsupported("cloudwatch"),
      sns: unsupported("sns"),
      // Upstream reads its program catalog from its own host, which is behind Access here.
      fetch: ((input: string, init?: RequestInit) =>
        input.startsWith(`${env.HOST}/`) ? env.ASSETS.fetch(input) : fetch(input, init)) as unknown as IDI["fetch"],
    };
  }

  /** Answer a request of the app. */
  public async api(request: Request, email: string): Promise<Response> {
    return this.handle(request, async () => {
      const users = new UserDao(this.di);
      if (!(await users.getLimitedById(USER_ID))) {
        await users.create(UserDao.build(USER_ID, email, {}));
      }
    });
  }

  /** Answer a request of the MCP portal. Upstream's MCP server wants an API key, so the portal gets one of its own. */
  public async mcp(request: Request): Promise<Response> {
    return this.handle(request, async (headers) => {
      const keys = new ApiKeyDao(this.di);
      const { key } = (await keys.listByUserId(USER_ID)).find(({ name }) => name === MCP_KEY)
        ?? (await keys.create(USER_ID, MCP_KEY));
      headers.set("authorization", `Bearer ${key}`);
    });
  }

  /** Requests run one after another. The writes of a request are one transaction, and a failed request writes nothing. */
  private async handle(request: Request, prepare: (headers: Headers) => Promise<void>): Promise<Response> {
    // Before the queue, so that a slow upload blocks no other device.
    const body = (await request.text()) || undefined;
    return this.exclusive(() =>
      this.ctx.storage.transaction(async (transaction) => {
        const headers = new Headers(request.headers);
        const { session } = SessionCookie_build(USER_ID, this.cookieSecret, Date.now());
        headers.set("cookie", `session=${session}`);
        headers.set("x-auth-state", "yes");
        // Payments are not part of this instance. Upstream's free access opens Premium in the app, the API and the MCP server.
        const freeUsers = new FreeUserDao(this.di);
        if (!(await freeUsers.verifyKey(USER_ID))) await freeUsers.create(USER_ID, Number.MAX_SAFE_INTEGER, true);
        await prepare(headers);
        const response = await handleApi(new Request(request.url, { method: request.method, headers, body }), this.di);
        if (response.status >= 500) transaction.rollback();
        return response;
      }),
    );
  }

  /** Copy the account to R2, in the format that the app exports and imports. */
  public async backup(time: Date): Promise<void> {
    const user = await this.exclusive(() => new UserDao(this.di).getById(USER_ID));
    if (!user) return;
    const file = JSON.stringify(user.storage);
    for (const key of backupKeys(time)) {
      await this.env.BACKUPS.put(key, file, { httpMetadata: { contentType: "application/json" } });
    }
  }

  public async health(): Promise<void> {
    this.ctx.storage.sql.exec("SELECT 1").one();
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.last.then(run);
    this.last = result.catch(() => undefined);
    return result;
  }
}
