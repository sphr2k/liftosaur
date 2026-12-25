import type { SqlStorage } from "@cloudflare/workers-types";
import {
  DynamoUtil_sanitizeNumbers,
  type IDynamoCondition,
  type IDynamoQueryPage,
  type IDynamoQueryPageArgs,
  type IDynamoUtil,
} from "../upstream/lambda/utils/dynamo";
import type { ILogUtil } from "../upstream/lambda/utils/log";
import { type Item, matches, parseCondition, parseProjection, project, update } from "./expressions";

type Args<K extends keyof IDynamoUtil> = Parameters<IDynamoUtil[K]>[0];
type Key = [partition: string, sort?: string];

interface Table {
  key: Key;
  indexes?: Record<string, { key: Key; keysOnly?: boolean } | undefined>;
}

// Upstream's tables and global secondary indexes, from upstream/liftosaur-cdk/liftosaur-cdk.ts.
const TABLES: Record<string, Table | undefined> = {
  lftUsers: {
    key: ["id"],
    indexes: {
      lftUsersEmailKeys: { key: ["email"], keysOnly: true },
      lftUsersGoogleIdKeys: { key: ["googleId"], keysOnly: true },
      lftUsersAppleIdKeys: { key: ["appleId"], keysOnly: true },
    },
  },
  lftAffiliates: { key: ["affiliateId", "userId"], indexes: { lftAffiliatesUserId: { key: ["userId"] } } },
  lftSubscriptionDetails: {
    key: ["userId"],
    indexes: { lftSubscriptionDetailsOriginalTransactionId: { key: ["originalTransactionId"] } },
  },
  lftPayments: { key: ["userId", "timestamp"], indexes: { lftPaymentsTransactionId: { key: ["transactionId"] } } },
  lftGoogleAuthKeys: { key: ["token"] },
  lftAppleAuthKeys: { key: ["token"] },
  lftHistoryRecords: { key: ["userId", "id"], indexes: { lftHistoryRecordsDate: { key: ["userId", "date"] } } },
  lftStats: { key: ["userId", "name"], indexes: { lftStatsTimestamp: { key: ["userId", "timestamp"] } } },
  lftLogs: { key: ["userId", "action"], indexes: { lftLogsDate: { key: ["year", "month"] } } },
  lftUserPrograms: { key: ["userId", "id"] },
  lftUserDashboards: { key: ["userId", "id"] },
  lftPrograms: { key: ["id"] },
  lftUrls: { key: ["id"], indexes: { lftUrlsUserId: { key: ["userId"] } } },
  lftFreeUsers: { key: ["id"] },
  lftCoupons: { key: ["code"] },
  lftApiKeys: { key: ["key"], indexes: { lftApiKeysUserId: { key: ["userId"] } } },
  lftPushEndpoints: {
    key: ["userId", "deviceId"],
    indexes: { lftPushEndpointsEndpointArn: { key: ["endpointArn"] } },
  },
  lftFollows: {
    key: ["followerId", "followeeId"],
    indexes: { lftFollowsFollowee: { key: ["followeeId", "followerId"] }, lftFollowsRequestId: { key: ["requestId"] } },
  },
  lftFollowInvites: { key: ["token"], indexes: { lftFollowInvitesInviterId: { key: ["inviterId"], keysOnly: true } } },
  lftReactions: {
    key: ["target", "reactorId"],
    indexes: {
      lftReactionsReactorId: { key: ["reactorId"], keysOnly: true },
      lftReactionsOwnerRecord: { key: ["ownerId", "recordId"] },
    },
  },
  lftUserProgramEdits: {
    key: ["ownerId", "id"],
    indexes: { lftUserProgramEditsEditor: { key: ["editorId"], keysOnly: true } },
  },
  lftOauthClients: { key: ["clientId"] },
  lftOauthAuthCodes: { key: ["code"] },
  lftOauthTokens: { key: ["token"], indexes: { lftOauthTokensRefreshToken: { key: ["refreshToken"] } } },
  lftEmailAuthTokens: { key: ["token"] },
  lftDebug: { key: ["id"] },
  lftEvents: { key: ["userId", "timestamp"], indexes: { lftEventsName: { key: ["name", "timestamp"] } } },
  lftAiMuscleCaches: { key: ["key"] },
};

function getTable(tableName: string): Table {
  const table = TABLES[tableName];
  if (table == null) {
    throw new Error(`Unknown table ${tableName}`);
  }
  return table;
}

function isKeyValue(value: unknown): value is string | number {
  return typeof value === "string" || typeof value === "number";
}

function keyValues(item: Item, attributes: string[], owner: string): (string | number)[] {
  return attributes.map((attribute) => {
    const value: unknown = item[attribute];
    if (!isKeyValue(value)) {
      throw new Error(`Missing key "${attribute}" of ${owner}`);
    }
    return value;
  });
}

function pick(item: Item, attributes: string[]): Item {
  return Object.fromEntries(attributes.map((attribute) => [attribute, item[attribute]]));
}

/** Drops undefined like the AWS SDK does, and refuses values that JSON would silently change. */
function toJson(item: Item): string {
  return JSON.stringify(item, function (this: Item, name, value) {
    const original: unknown = this[name];
    // Upstream compresses large attributes.
    if (original instanceof Uint8Array) {
      return { $binary: Buffer.from(original).toString("base64") };
    }
    if (original != null && typeof original === "object" && !Array.isArray(original)) {
      const prototype: unknown = Object.getPrototypeOf(original);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new Error(`Cannot store ${original.constructor.name} in "${name}"`);
      }
    }
    return Array.isArray(value) ? value.filter((element) => element !== undefined) : value;
  });
}

function fromJson(text: string): Item {
  return JSON.parse(text, (_, value) => (typeof value?.$binary === "string" ? Buffer.from(value.$binary, "base64") : value));
}

/**
 * Upstream's DynamoDB interface on the SQLite database of a Durable Object.
 * Every method does its SQL before the first await. The caller owns the transaction.
 */
export class SqliteDynamo implements IDynamoUtil {
  constructor(
    private readonly sql: SqlStorage,
    private readonly log: ILogUtil
  ) {
    // The key columns have no type, so numbers stay numbers and sort as such.
    sql.exec(
      `CREATE TABLE IF NOT EXISTS items (
        table_name TEXT NOT NULL,
        partition_key NOT NULL,
        sort_key NOT NULL,
        item TEXT NOT NULL,
        PRIMARY KEY (table_name, partition_key, sort_key)
      )`
    );
  }

  public async query<T>(args: Args<"query">): Promise<T[]> {
    const filter = args.filterExpression ? parseCondition(args.filterExpression, args.attrs, args.values) : [];
    const paths = args.projection ? parseProjection(args.projection, args.attrs) : undefined;
    const items = this.select(args)
      .filter((item) => matches(item, filter))
      .slice(0, args.limit);
    this.log.log(`Dynamo query: ${args.indexName ?? args.tableName} - `, args.expression, ` - ${items.length} items`);
    return (paths ? items.map((item) => project(item, paths)) : items) as T[];
  }

  public async queryPage<T>(args: IDynamoQueryPageArgs): Promise<IDynamoQueryPage<T>> {
    const items = this.select(args);
    const page = items.slice(0, args.limit);
    this.log.log(`Dynamo query page: ${args.indexName ?? args.tableName} - `, args.expression, ` - ${page.length} items`);
    const table = getTable(args.tableName);
    const index = args.indexName != null ? table.indexes?.[args.indexName] : undefined;
    const keys = [...table.key, ...(index?.key ?? [])] as string[];
    return {
      items: page as T[],
      lastEvaluatedKey: items.length > page.length ? pick(page[page.length - 1], keys) : undefined,
    };
  }

  public async *streamingQuery<T>(args: Args<"streamingQuery">): AsyncGenerator<T[], void, unknown> {
    const items = await this.query<T>(args);
    if (items.length > 0) {
      yield items;
    }
  }

  public async scan<T>(args: Args<"scan">): Promise<T[]> {
    const filter = args.filterExpression ? parseCondition(args.filterExpression, args.names, args.values) : [];
    const items = this.load(args.tableName)
      .filter((item) => matches(item, filter))
      .slice(0, args.limit);
    this.log.log(`Dynamo scan: ${args.tableName} - ${items.length} items`);
    return items as T[];
  }

  public async *streamingScan<T>(args: Args<"streamingScan">): AsyncGenerator<T[], void, unknown> {
    const items = await this.scan<T>(args);
    if (items.length > 0) {
      yield items;
    }
  }

  public async get<T>(args: Args<"get">): Promise<T | undefined> {
    this.log.log(`Dynamo get: ${args.tableName} - `, args.key);
    return this.read(args.tableName, args.key) as T | undefined;
  }

  public async batchGet<T>(args: Args<"batchGet">): Promise<T[]> {
    const paths = args.projection ? parseProjection(args.projection, args.attrs) : undefined;
    const items = args.keys.map((key) => this.read(args.tableName, key)).filter((item) => item != null);
    this.log.log(`Dynamo batch get: ${args.tableName} - ${items.length} of ${args.keys.length} items`);
    return (paths ? items.map((item) => project(item, paths)) : items) as T[];
  }

  public async put(args: Args<"put">): Promise<void> {
    this.write(args.tableName, args.item);
    this.log.log(`Dynamo put: ${args.tableName}`);
  }

  public async putReturningOld(args: Args<"putReturningOld">): Promise<Item | undefined> {
    const old = this.read(args.tableName, args.item);
    this.write(args.tableName, args.item);
    this.log.log(`Dynamo put: ${args.tableName}`);
    return old;
  }

  public async putIfNotExists(args: Args<"putIfNotExists">): Promise<boolean> {
    const isNew = this.read(args.tableName, args.item) == null;
    if (isNew) {
      this.write(args.tableName, args.item);
    }
    this.log.log(`Dynamo putIfNotExists (${isNew ? "inserted" : "already exists"}): ${args.tableName}`);
    return isNew;
  }

  public async batchPut(args: Args<"batchPut">): Promise<void> {
    for (const item of args.items) {
      this.write(args.tableName, item);
    }
    this.log.log(`Dynamo batch put: ${args.tableName} - ${args.items.length} items`);
  }

  public async update(args: Args<"update">): Promise<Item | undefined> {
    const item = this.read(args.tableName, args.key) ?? { ...args.key };
    const paths = update(item, args.expression, args.attrs, args.values);
    this.write(args.tableName, item);
    this.log.log(`Dynamo update: ${args.tableName} - `, args.key, args.expression);
    if (args.returnValues == null) {
      return undefined;
    }
    const stored = this.read(args.tableName, args.key)!;
    return args.returnValues === "ALL_NEW" ? stored : project(stored, paths);
  }

  public async remove(args: Args<"remove">): Promise<boolean> {
    const allowed = this.holds(args.tableName, args.key, args.condition);
    if (allowed) {
      this.delete(args.tableName, args.key);
    }
    this.log.log(`Dynamo delete${allowed ? "" : " skipped by condition"}: ${args.tableName} - `, args.key);
    return allowed;
  }

  public async batchDelete(args: Args<"batchDelete">): Promise<void> {
    for (const key of args.keys) {
      this.delete(args.tableName, key);
    }
    this.log.log(`Dynamo batch delete: ${args.tableName} - ${args.keys.length} items`);
  }

  public async transactWrite(args: Args<"transactWrite">): Promise<boolean> {
    const puts = args.puts ?? [];
    const deletes = args.deletes ?? [];
    const allowed =
      puts.every((put) => this.holds(put.tableName, put.item, put.condition)) &&
      deletes.every((del) => this.holds(del.tableName, del.key, del.condition));
    if (allowed) {
      puts.forEach((put) => this.write(put.tableName, put.item));
      deletes.forEach((del) => this.delete(del.tableName, del.key));
    }
    this.log.log(`Dynamo transaction${allowed ? "" : " cancelled by a condition"}: ${puts.length + deletes.length} items`);
    return allowed;
  }

  /** The items that match a key condition, in index order and after the start key. */
  private select(args: Omit<IDynamoQueryPageArgs, "limit" | "values"> & Pick<Args<"query">, "values">): Item[] {
    const table = getTable(args.tableName);
    const index = args.indexName != null ? table.indexes?.[args.indexName] : undefined;
    if (args.indexName != null && index == null) {
      throw new Error(`Unknown index ${args.indexName} of ${args.tableName}`);
    }
    const [partition, sort] = index?.key ?? table.key;
    const clauses = parseCondition(args.expression, args.attrs, args.values);
    const equal = clauses.find((clause) => clause.operator === "=" && clause.path.join() === partition);
    if (equal == null) {
      throw new Error(`Query of ${args.indexName ?? args.tableName} without its key "${partition}": ${args.expression}`);
    }

    // The table key makes the order of an index unique, so that a page can start after any item.
    const order = [...(sort != null ? [sort] : []), ...table.key] as string[];
    const direction = args.scanIndexForward === false ? -1 : 1;
    const compare = (a: Item, b: Item): number => {
      const attribute = order.find((name) => a[name] !== b[name]);
      return attribute == null ? 0 : a[attribute] < b[attribute] ? -direction : direction;
    };
    const start = args.exclusiveStartKey;
    if (start != null) {
      keyValues(start, order, args.indexName ?? args.tableName);
    }

    const items = partition === table.key[0] ? this.load(args.tableName, equal.operands[0]) : this.load(args.tableName);
    const selected = items
      .filter((item) => (sort == null || isKeyValue(item[sort])) && matches(item, clauses))
      .filter((item) => start == null || compare(item, start) > 0)
      .sort(compare);
    return index?.keysOnly ? selected.map((item) => pick(item, [...table.key, ...index.key] as string[])) : selected;
  }

  private load(tableName: string, partition?: unknown): Item[] {
    getTable(tableName);
    const rows =
      partition === undefined
        ? this.sql.exec<{ item: string }>(
            "SELECT item FROM items WHERE table_name = ? ORDER BY partition_key, sort_key",
            tableName
          )
        : this.sql.exec<{ item: string }>(
            "SELECT item FROM items WHERE table_name = ? AND partition_key = ?",
            tableName,
            partition
          );
    return rows.toArray().map((row) => fromJson(row.item));
  }

  private read(tableName: string, key: Item): Item | undefined {
    const [row] = this.sql
      .exec<{ item: string }>(
        "SELECT item FROM items WHERE table_name = ? AND partition_key = ? AND sort_key = ?",
        ...this.address(tableName, key)
      )
      .toArray();
    return row != null ? fromJson(row.item) : undefined;
  }

  private write(tableName: string, item: Item): void {
    const clampedPaths: string[] = [];
    const sanitized = DynamoUtil_sanitizeNumbers(item, clampedPaths);
    if (clampedPaths.length > 0) {
      this.log.log(`Dynamo put: clamped out-of-range numbers in ${tableName}: `, clampedPaths);
    }
    this.sql.exec(
      "INSERT OR REPLACE INTO items (table_name, partition_key, sort_key, item) VALUES (?, ?, ?, ?)",
      ...this.address(tableName, sanitized),
      toJson(sanitized)
    );
  }

  private delete(tableName: string, key: Item): void {
    this.sql.exec(
      "DELETE FROM items WHERE table_name = ? AND partition_key = ? AND sort_key = ?",
      ...this.address(tableName, key)
    );
  }

  private holds(tableName: string, key: Item, condition?: IDynamoCondition): boolean {
    return (
      condition == null ||
      matches(this.read(tableName, key) ?? {}, parseCondition(condition.expression, condition.attrs, condition.values))
    );
  }

  /** The key columns of an item. Tables without a sort key store an empty one. */
  private address(tableName: string, key: Item): (string | number)[] {
    const [partition, sort = ""] = keyValues(key, getTable(tableName).key as string[], tableName);
    return [tableName, partition, sort];
  }
}
