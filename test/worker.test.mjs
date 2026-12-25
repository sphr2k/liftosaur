// Runs the built Worker with its Durable Object in workerd.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { after, afterEach, beforeEach, test } from "node:test";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { Miniflare } from "miniflare";

const HOST = "http://localhost";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" }] };
const access = createServer((_, response) => response.end(JSON.stringify(jwks)));
await new Promise((resolve) => access.listen(0, "127.0.0.1", resolve));
const ACCESS_ISSUER = `http://127.0.0.1:${access.address().port}`;
after(() => access.close());

const token = (audience = "liftosaur") =>
  new SignJWT({ email: "fixture@example.com" })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(ACCESS_ISSUER).setAudience(audience).setExpirationTime("1h").sign(privateKey);

let directory;
let mf;
function start(env = {}) {
  const text = (value) => ({ type: "text", value });
  mf = new Miniflare({
    resourcePersistencePath: directory,
    workers: [{
      config: {
        name: "liftosaur",
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
        exports: { Account: { type: "durable-object", storage: "sqlite" } },
        env: {
          HOST: text(HOST),
          ACCESS_ISSUER: text(ACCESS_ISSUER),
          ACCESS_AUD: text("liftosaur"),
          MCP_ACCESS_AUD: text("portal"),
          ACCOUNT: { type: "durable-object", worker: "liftosaur", exportName: "Account" },
          STORAGE: { type: "r2", name: "storage" },
          BACKUPS: { type: "r2", name: "backups" },
          ...env,
        },
        manifest: {
          mainModule: "index.js",
          modules: { "index.js": { type: "esm", contents: readFileSync("build/worker/index.js", "utf8") } },
        },
      },
    }],
  });
}
async function restart(env) {
  await mf.dispose();
  start(env);
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "liftosaur-"));
  start();
});
afterEach(async () => {
  await mf.dispose();
  rmSync(directory, { recursive: true });
});

async function api(path, options = {}) {
  const headers = { "cf-access-jwt-assertion": await token(), "content-type": "application/json", ...options.headers };
  const response = await mf.dispatchFetch(HOST + path, { redirect: "manual", ...options, headers });
  const body = await response.text();
  return { status: response.status, headers: response.headers, body: body.startsWith("{") ? JSON.parse(body) : body };
}

const workout = (id, name = "Fixture") => ({
  vtype: "history_record", id, date: new Date(id).toISOString(), startTime: id, endTime: id + 1000,
  programId: "fixture", programName: name, day: 1, dayName: "Day 1", entries: [],
});

/** What a device sends that logged workouts since it last saw `base`. */
function sync(device, base, records) {
  const items = Object.fromEntries(records.map(({ id }) => [id, { vc: { [device]: 1 }, t: id }]));
  const update = {
    deviceId: device,
    storageUpdate: {
      version: base.version,
      originalId: base.originalId,
      storage: { history: records },
      versions: { history: { items } },
    },
  };
  // The app compresses what it sends.
  const url = `data:application/octet-stream;base64,${gzipSync(JSON.stringify(update)).toString("base64")}`;
  return api("/api/sync2", { method: "POST", body: JSON.stringify({ data: Buffer.from(url).toString("base64") }) });
}
const load = async () => (await api("/api/storage")).body.storage;
const ids = (storage) => storage.history.map(({ id }) => id).sort();
const FIRST = 1766600000000;
const SECOND = 1766700000000;

test("only a valid Access token opens the app", async () => {
  assert.equal((await api("/api/health")).body, "ok");
  assert.equal((await mf.dispatchFetch(`${HOST}/api/storage`)).status, 401);
  assert.equal((await api("/api/storage", { headers: { "cf-access-jwt-assertion": await token("other") } })).status, 401);
  assert.equal((await api("/")).headers.get("location"), `${HOST}/app/`);

  const { body, headers } = await api("/api/storage");
  assert.equal(body.email, "fixture@example.com");
  assert.equal(body.user_id, "account");
  assert.equal(headers.get("cache-control"), "private, no-store");
});

test("the app page says that it is UTF-8", () => {
  // Browsers look for it in the first 1024 bytes only.
  assert.match(readFileSync("build/assets/app/index.html").subarray(0, 1024).toString(), /<meta charset="utf-8"/);
});

test("a workout is stored once and survives a restart", async () => {
  const merged = await sync("a", await load(), [workout(FIRST)]);
  assert.equal(merged.status, 200, JSON.stringify(merged.body));
  assert.equal((await sync("a", merged.body.storage, [workout(FIRST)])).body.type, "clean");
  await restart();
  assert.deepEqual(ids(await load()), [FIRST]);
  assert.match(JSON.stringify((await api("/api/history")).body), /Fixture/);
});

test("the MCP portal reads the sets in the order they were logged", async () => {
  const set = (index, seconds, reps) => ({
    vtype: "set", id: `s${seconds}`, index, reps: 5, completedReps: reps, isCompleted: true, completedRpe: 8,
    weight: { value: 50, unit: "kg" }, completedWeight: { value: 50, unit: "kg" }, timestamp: FIRST + seconds * 1000,
  });
  const entry = (id, index, sets) => ({
    vtype: "history_entry", id, index, exercise: { id, equipment: "barbell" }, warmupSets: [], sets,
  });
  const record = { ...workout(FIRST), entries: [
    entry("squat", 0, [set(0, 60, 5), set(1, 180, 4)]),
    // The second set has no time of its own, only the start of the workout.
    entry("benchPress", 1, [set(0, 120, 5), set(1, 0, 5)]),
  ] };
  assert.equal((await sync("a", await load(), [record])).status, 200);

  const call = async (name, args, audience = "portal") => api("/mcp", {
    method: "POST",
    headers: { "cf-access-jwt-assertion": await token(audience) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const expected = [
    "2025-12-24T18:14:20Z Squat 1x5 50kg @8",
    "2025-12-24T18:15:20Z Bench Press 1x5 50kg @8",
    "2025-12-24T18:16:20Z Squat 1x4 50kg @8",
  ];
  const history = await call("get_history", {});
  assert.deepEqual(history.body.result.structuredContent.records?.[0].setTimes, expected, JSON.stringify(history.body));
  const single = await call("get_history_record", { id: String(FIRST) });
  assert.deepEqual(single.body.result.structuredContent.setTimes, expected);

  // Upstream reads these from files.
  for (const [name, args, content] of [
    ["get_liftoscript_reference", {}, /Liftoscript/],
    ["get_liftoscript_examples", {}, /Liftoscript/],
    ["get_program_design_guide", {}, /program/],
    ["get_liftograph_reference", {}, /Liftograph/],
    ["list_exercises", {}, /Bench Press/],
    ["list_builtin_programs", {}, /gzclp/],
    ["get_builtin_program", { id: "gzclp" }, /Squat/],
  ]) {
    assert.match((await call(name, args)).body.result.content[0].text, content, name);
  }

  // Each Access application opens only its own part.
  assert.equal((await call("get_history", {}, "liftosaur")).status, 401);
  assert.equal((await api("/api/storage", { headers: { "cf-access-jwt-assertion": await token("portal") } })).status, 401);
});

test("two devices that logged workouts offline end up with the same history", async () => {
  const base = await load();
  await sync("a", base, [workout(FIRST)]);
  const b = await sync("b", base, [workout(SECOND)]);
  assert.deepEqual(ids(b.body.storage), [FIRST, SECOND]);
  assert.deepEqual(ids(await load()), [FIRST, SECOND]);
});

test("a sync that fails halfway changes nothing", async () => {
  const { body } = await sync("a", await load(), [workout(FIRST)]);
  await restart({ STORAGE: { type: "text", value: "no bucket" } });
  assert.equal((await sync("a", body.storage, [workout(SECOND)])).status, 500);
  await restart();
  const stored = await load();
  assert.deepEqual(ids(stored), [FIRST]);
  assert.equal(stored.originalId, body.storage.originalId);
});

test("a stalled upload blocks no other device", async () => {
  const headers = { "cf-access-jwt-assertion": await token(), "content-length": 1000 };
  const upload = request(new URL("/api/sync2", await mf.ready), { method: "POST", headers });
  upload.on("error", () => {});
  upload.write("{");
  await new Promise((resolve) => setTimeout(resolve, 500));
  const loaded = await Promise.race([load(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  upload.destroy();
  assert.equal(loaded?.tempUserId, "account");
});

test("the nightly backup is a file that the app can import", async () => {
  await sync("a", await load(), [workout(FIRST)]);
  const worker = await mf.getWorker("liftosaur");
  await worker.scheduled({ scheduledTime: new Date("2026-02-01T02:30:00Z"), cron: "30 2 * * *" });
  const backups = await mf.getR2Bucket("BACKUPS");
  const { objects } = await backups.list();
  assert.deepEqual(objects.map(({ key }) => key), ["daily/2026-02-01.json", "monthly/2026-02-01.json", "weekly/2026-02-01.json"]);
  const copy = await (await backups.get("daily/2026-02-01.json")).json();
  assert.deepEqual(ids(copy), [FIRST]);
});
