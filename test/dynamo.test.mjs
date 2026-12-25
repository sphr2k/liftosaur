import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { buildSync } from "../upstream/node_modules/esbuild/lib/main.js";

const { outputFiles } = buildSync({
  entryPoints: ["src/dynamo.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  // Only upstream's own DynamoUtil uses the SDK.
  alias: { "@aws-sdk/client-dynamodb": "node:util", "@aws-sdk/lib-dynamodb": "node:util" },
  logOverride: { "import-is-undefined": "silent" },
});
const { SqliteDynamo } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

function create() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...bindings) {
      const rows = db.prepare(query).all(...bindings);
      return { toArray: () => rows, one: () => rows[0], [Symbol.iterator]: () => rows[Symbol.iterator]() };
    },
  };
  return new SqliteDynamo(sql, { id: "test", log() {}, setUser() {} });
}

const history = "lftHistoryRecords";
const users = "lftUsers";
const ids = (items) => items.map((item) => item.id);
const byUser = { tableName: history, expression: "#userId = :userId", attrs: { "#userId": "userId" }, values: { ":userId": "a" } };

test("a table query sorts numeric keys and stays in its partition", async () => {
  const dynamo = create();
  await dynamo.batchPut({ tableName: history, items: [10, 9, 100].map((id) => ({ userId: "a", id })) });
  await dynamo.put({ tableName: history, item: { userId: "b", id: 1 } });

  assert.deepEqual(ids(await dynamo.query(byUser)), [9, 10, 100]);
  assert.deepEqual(ids(await dynamo.query({ ...byUser, scanIndexForward: false, limit: 2 })), [100, 10]);
  const before = { ...byUser, expression: "#userId = :userId AND id < :id", values: { ":userId": "a", ":id": 100 } };
  assert.deepEqual(ids(await dynamo.query(before)), [9, 10]);
  assert.equal((await dynamo.scan({ tableName: history })).length, 4);
});

test("an index query pages through a date range backwards", async () => {
  const dynamo = create();
  const dates = ["2026-01-01", "2026-01-03", "2026-01-02", "2026-01-03", "2026-02-01"];
  await dynamo.batchPut({ tableName: history, items: dates.map((date, id) => ({ userId: "a", id, date })) });
  await dynamo.put({ tableName: history, item: { userId: "a", id: 9 } });
  const args = {
    ...byUser,
    indexName: "lftHistoryRecordsDate",
    expression: "#userId = :userId AND #date BETWEEN :from AND :to",
    attrs: { "#userId": "userId", "#date": "date" },
    values: { ":userId": "a", ":from": "2026-01-01", ":to": "2026-01-31" },
    scanIndexForward: false,
    limit: 2,
  };

  // Two workouts on one day: the page ends between them only if the table key orders them.
  const first = await dynamo.queryPage({ ...args, limit: 1 });
  assert.deepEqual(ids(first.items), [3]);
  assert.deepEqual(first.lastEvaluatedKey, { userId: "a", id: 3, date: "2026-01-03" });
  const second = await dynamo.queryPage({ ...args, exclusiveStartKey: first.lastEvaluatedKey });
  assert.deepEqual(ids(second.items), [1, 2]);
  const last = await dynamo.queryPage({ ...args, exclusiveStartKey: second.lastEvaluatedKey });
  assert.deepEqual(ids(last.items), [0]);
  assert.equal(last.lastEvaluatedKey, undefined);

  const all = await dynamo.query({ ...byUser, indexName: "lftHistoryRecordsDate" });
  assert.deepEqual(ids(all), [0, 2, 1, 3, 4], "a record without a date is not in the index");
});

test("a limit counts the items that pass the filter", async () => {
  const dynamo = create();
  const names = ["1_weight", "2_waist", "3_waist", "4_weight", "5_waist"];
  await dynamo.batchPut({ tableName: "lftStats", items: names.map((name, timestamp) => ({ userId: "a", name, timestamp })) });
  const items = await dynamo.query({
    tableName: "lftStats",
    indexName: "lftStatsTimestamp",
    expression: "userId = :userId",
    filterExpression: "contains(#name, :suffix)",
    attrs: { "#name": "name" },
    values: { ":userId": "a", ":suffix": "_waist" },
    scanIndexForward: false,
    limit: 2,
  });
  assert.deepEqual(items.map((item) => item.name), ["5_waist", "3_waist"]);

  const scanned = await dynamo.scan({
    tableName: "lftStats",
    filterExpression: "#name IN (:a, :b)",
    names: { "#name": "name" },
    values: { ":a": "1_weight", ":b": "5_waist" },
  });
  assert.equal(scanned.length, 2);
});

test("a failed condition writes nothing", async () => {
  const dynamo = create();
  const attrs = { "#storage": "storage", "#originalId": "originalId" };
  const put = (originalId, condition) => ({ tableName: users, item: { id: "a", storage: { originalId } }, condition });
  const isNew = { expression: "attribute_not_exists(#storage.#originalId)", attrs };
  const is = (id) => ({ expression: "#storage.#originalId = :id", attrs, values: { ":id": id } });
  const other = { tableName: users, item: { id: "b" } };

  assert.equal(await dynamo.transactWrite({ puts: [put(1, isNew)] }), true);
  assert.equal(await dynamo.transactWrite({ puts: [other, put(2, isNew)] }), false);
  assert.equal(await dynamo.transactWrite({ puts: [other], deletes: [{ tableName: users, key: { id: "a" }, condition: is(2) }] }), false);
  assert.equal(await dynamo.get({ tableName: users, key: { id: "b" } }), undefined);
  assert.equal(await dynamo.transactWrite({ puts: [put(2, is(1))] }), true);

  assert.equal(await dynamo.putIfNotExists({ tableName: users, item: { id: "a" }, partitionKey: "id" }), false);
  assert.deepEqual(await dynamo.putReturningOld({ tableName: users, item: { id: "a" } }), { id: "a", storage: { originalId: 2 } });
  assert.equal(await dynamo.remove({ tableName: users, key: { id: "a" }, condition: is(2) }), false);
  assert.equal(await dynamo.remove({ tableName: users, key: { id: "a" } }), true);
  assert.deepEqual(await dynamo.scan({ tableName: users }), []);
});

test("update creates, counts and changes nested values, and a projection reads them", async () => {
  const dynamo = create();
  const bump = (ttl) => dynamo.update({
    tableName: "lftEmailAuthTokens",
    key: { token: "t" },
    expression: "ADD #count :one SET #ttl = if_not_exists(#ttl, :ttl)",
    attrs: { "#count": "count", "#ttl": "ttl" },
    values: { ":one": 1, ":ttl": ttl },
    returnValues: "ALL_NEW",
  });
  assert.deepEqual(await bump(50), { token: "t", count: 1, ttl: 50 });
  assert.deepEqual(await bump(60), { token: "t", count: 2, ttl: 50 });

  const settings = { nickname: "old", units: "kg" };
  await dynamo.put({ tableName: users, item: { id: "a", email: undefined, storage: { settings, list: [1, undefined, 2] } } });
  const updated = await dynamo.update({
    tableName: users,
    key: { id: "a" },
    expression: "SET #storage.settings.nickname = :nickname, seen = :seen",
    attrs: { "#storage": "storage" },
    values: { ":nickname": "new", ":seen": Infinity },
    returnValues: "UPDATED_NEW",
  });
  assert.deepEqual(updated, { storage: { settings: { nickname: "new" } }, seen: Number.MAX_SAFE_INTEGER });
  const [projected] = await dynamo.batchGet({
    tableName: users,
    keys: [{ id: "a" }, { id: "missing" }],
    projection: "#id, storage.settings.units, storage.#list, storage.missing.name",
    attrs: { "#id": "id", "#list": "list" },
  });
  assert.deepEqual(projected, { id: "a", storage: { settings: { units: "kg" }, list: [1, 2] } });
});

test("writes that are not awaited are already done", async () => {
  const dynamo = create();
  const pending = dynamo.batchPut({ tableName: users, items: [{ id: "a", email: "a@example.com", storage: {} }] });
  const query = { tableName: users, indexName: "lftUsersEmailKeys", expression: "email = :email", values: { ":email": "a@example.com" } };
  assert.deepEqual(await dynamo.query(query), [{ id: "a", email: "a@example.com" }]);
  await pending;
});

test("what is not supported fails with its name", async () => {
  const dynamo = create();
  await assert.rejects(dynamo.scan({ tableName: "lftUnknown" }), /lftUnknown/);
  await assert.rejects(dynamo.query({ ...byUser, indexName: "lftUnknownIndex" }), /lftUnknownIndex/);
  await assert.rejects(dynamo.query({ ...byUser, expression: "#userId <> :userId" }), /#userId <> :userId.*"<>"/);
  await assert.rejects(dynamo.query({ ...byUser, filterExpression: "begins_with(id, :userId)" }), /begins_with/);
  await assert.rejects(dynamo.query({ ...byUser, filterExpression: "id = :userId OR id = :userId" }), /"OR"/);
  await assert.rejects(dynamo.query({ ...byUser, filterExpression: "id = :other" }), /:other/);
  await assert.rejects(dynamo.update({ tableName: users, key: { id: "a" }, expression: "REMOVE email" }), /REMOVE email/);
  await assert.rejects(dynamo.put({ tableName: users, item: { id: "a", tags: new Set(["x"]) } }), /Set.*tags/);
  await assert.rejects(dynamo.get({ tableName: history, key: { userId: "a" } }), /"id" of lftHistoryRecords/);
  assert.deepEqual(await dynamo.scan({ tableName: users }), []);
});
