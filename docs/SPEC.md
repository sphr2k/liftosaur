# Liftosaur on Cloudflare Workers

Status: proposed design. The runtime and storage contracts need verification in [#1](https://github.com/sphr2k/liftosaur/issues/1). [Pinned source](https://github.com/astashov/liftosaur/tree/64233b77c1b2f296b406b41382a1485024662f34) is the compatibility baseline.

## Outcome

One private installation for one person using multiple devices. Open the web app, edit Liftoscript programs, log workouts offline, reconnect and see the same history, settings, stats and dashboards on another device. Preserve upstream import/export and migrations for supported data. Use Workers Paid with no always-on process, external database or AWS credentials.

Defer native apps, watch sync, social, payments, public sharing, MCP, custom set timestamps and OpenGym import. Preserve existing entitlement checks. Document unavailable features rather than fabricating success.

## Request path

~~~mermaid
flowchart LR
  Browser --> Access --> Worker
  Worker --> Assets[Static Assets]
  Worker --> API[Upstream handlers via overlay]
  API --> DAO[Upstream merge and DAOs]
  DAO --> D1[(D1)]
  DAO --> R2[(Private R2)]
~~~

Use one origin. Set __API_HOST__ at build time. Inspect src/api/service.ts for required methods, headers, compression, error envelopes and history modes. Start with /api/storage, /api/sync2 and /api/history plus required session and bootstrap calls. Inventory incidental event, notification and debug writes. Classify dependencies as required, optional or disabled. Only mount supported routes. Avoid importing the full lambda/index.ts graph if it brings in unreachable AWS, Node or native modules. Prove this in workerd, including a real request and response, before expanding the port.

Use Access for the entire hostname and close alternate entry points. Derive a stable local account from the verified issuer and subject. Never use a request body to select the owner. Keep API responses private and uncached. Exercise expired sessions during reconnect without losing unsynced data. No production data, tokens or full request bodies in logs or CI.

## Persistence contract

Replace the factory in lambda/utils/di.ts via build alias or a minimal checked patch. Bind dependencies per request. Implement the IDynamoUtil surface in lambda/utils/dynamo.ts with explicit support for reachable call shapes. Preserve upstream public signatures. Use type-only imports where possible and isolate runtime helpers such as DynamoUtil_sanitizeNumbers from AWS clients.

| Logical collection | Identity | Access paths to verify |
| --- | --- | --- |
| users | id | account bootstrap, projections, storage version |
| historyRecords | userId, id | id list, date bounds, descending pages |
| programs | userId, id | owner list, id list, single item |
| dashboards | userId, id | owner list, id list |
| stats | userId, name | timestamp ordering, type and suffix filters |

Keep JSON per item plus typed keys and indexed lookup fields. Verify key types, date representation, stat naming and environment-specific table aliases against the pin. This is a starting inventory. Record additional reachable tables in the route matrix. Do not store a user's entire history in one row.

Implement CRUD, conditional create and bulk methods first. Map known expressions, index names, projections and filters to parameterized SQL using a static registry. Do not build a general expression parser. Unsupported combinations fail explicitly without leaking values. Preserve absent vs null, numeric ordering, limit/filter order, response shapes and exclusive start keys. Use deterministic keyset pagination with a tie-breaker. Test chunking against current [D1 limits](https://developers.cloudflare.com/d1/platform/limits/). Never split one logical atomic commit into independently visible writes.

## Sync correctness

The pin's lambda/dao/userDao.ts separates applySafeSync2 from applyStorageUpdateIfUnchanged. The former launches multiple child writes then stores the user. Replacing individual dependency calls alone cannot make that sequence atomic.

1. Read the user and a server-owned revision before loading dependent rows. Use a consistent read path. All mutation routes for that account must participate in revision advancement.
2. Reuse upstream validation, migration, version tracking, tombstones and merge decisions. Extract a narrow write-planning seam before any asynchronous writes start. Preserve client originalId semantics separately from the internal revision.
3. Commit the guard, item changes and user row together with [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/). A zero-row UPDATE succeeds. Force a real SQL failure on mismatch. One candidate is an initial INSERT into a guard table with a CHECK requiring a matching revision via EXISTS, followed by guard cleanup in the same batch. Prove rollback on local D1. Handle first creation via uniqueness. Reject unsupported oversize requests before writes.
4. On revision conflict reload and recompute from the original client input, with bounded retries. Preserve upstream recovery responses. Distinguish conflicts from other database failures. Test lost responses, no-op merges and replay.
5. Keep network side effects out of the atomic batch. D1 owns current state. R2 holds snapshots and program revisions via lambda/dao/storageDao.ts and UserDao. Use deterministic object keys or a durable pending record for retries. Never claim cross-service atomicity. Document which objects are needed for restore.

## Release gates

- Clean checkout builds the pinned PWA and Worker without production credentials. Report compressed size, startup behavior and unsupported dependencies.
- Contract fixtures cover all enabled paths. Two browser contexts converge after offline changes, deletion, conflict, failed write and retry. A fresh client can reconstruct state.
- Demonstrate private access, migrations and restore using synthetic records. Record deployment and rollback commands before release.
- Preserve upstream notices and provide corresponding source for the deployed modified app, including the pin, patches and build instructions. Review the [upstream license](https://github.com/astashov/liftosaur/blob/64233b77c1b2f296b406b41382a1485024662f34/LICENSE) before distribution.
- If the Worker spike fails, document the failing import, limit or behavior and evaluate a smaller handler boundary. A container or another database requires a separate design decision.
