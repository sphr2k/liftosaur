import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { Miniflare } from "miniflare";

const worker = (path) =>
  new Miniflare({
    workers: [{
      config: {
        name: "liftosaur",
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
        env: { HOST: { type: "text", value: "http://localhost" } },
        manifest: {
          mainModule: "index.js",
          modules: { "index.js": { type: "esm", contents: readFileSync(path, "utf8") } },
        },
      },
    }],
  });
const mf = worker("build/test/smoke.js");
const api = async (path, options) => {
  const response = await mf.dispatchFetch(`http://localhost${path}`, options);
  return { status: response.status, headers: response.headers, body: await response.json() };
};
after(() => mf.dispose());

test("the Worker starts and opens the app", async () => {
  const product = worker("build/worker/index.js");
  const response = await product.dispatchFetch("http://localhost/", { redirect: "manual" });
  await product.dispose();
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "http://localhost/app/");
});

test("upstream's sync stores a workout and returns it", async () => {
  const { cookie } = (await api("/test/seed")).body;
  const headers = { cookie, "content-type": "application/json" };

  assert.equal((await api("/api/storage")).body.storage, undefined, "no session, no data");
  const loaded = await api("/api/storage", { headers });
  assert.equal(loaded.body.user_id, "fixture");
  assert.equal(loaded.headers.get("cache-control"), "private, no-store");

  const id = 1766600000000;
  const record = {
    vtype: "history_record", id, date: new Date(id).toISOString(), startTime: id, endTime: id + 1000,
    programId: "fixture", programName: "Fixture", day: 1, dayName: "Day 1", entries: [],
  };
  const sync = (originalId) => api("/api/sync2", {
    method: "POST",
    headers,
    body: JSON.stringify({
      deviceId: "device-a",
      storageUpdate: {
        version: loaded.body.storage.version,
        originalId,
        storage: { history: [record] },
        versions: { history: { items: { [id]: { vc: { "device-a": 1 }, t: id } } } },
      },
    }),
  });

  // The server has never stored an original id, so it merges and returns everything.
  const merged = await sync(loaded.body.storage.originalId);
  assert.equal(merged.status, 200, JSON.stringify(merged.body));
  assert.equal(merged.body.type, "dirty");
  assert.deepEqual(merged.body.storage.history.map((item) => item.id), [id]);
  const repeated = await sync(merged.body.storage.originalId);
  assert.equal(repeated.body.type, "clean");

  const history = await api("/api/history", { headers });
  assert.equal(history.status, 200);
  assert.ok(JSON.stringify(history.body).includes("Fixture"));

  const { stored, outbound } = (await api("/test/state")).body;
  assert.equal(stored, 1, "a repeated sync stores no second workout");
  assert.deepEqual(outbound, []);
});
