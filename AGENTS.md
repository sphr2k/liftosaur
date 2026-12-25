# Codex handover

Read [the spec](docs/SPEC.md) and [issue order](README.md) first. This repository starts as a planning-only overlay. No application, package manager setup, CI or deployment is present at handover. Work in English in the repo. Use synthetic fixtures only.

## First implementation PR — issue #1

Start from the current main on a feature branch. Check issue status before continuing existing work. Read upstream.json as the single source of truth. For initial inspection from the repository root:

~~~sh
set -eu
url=$(node -p "require('./upstream.json').repository")
sha=$(node -p "require('./upstream.json').commit")
mkdir -p .work
git init .work/upstream
git -C .work/upstream fetch --depth=1 "$url" "$sha"
git -C .work/upstream checkout --detach FETCH_HEAD
test "$(git -C .work/upstream rev-parse HEAD)" = "$sha"
~~~

Add .work/ to .gitignore before staging anything. Turn the bootstrap into an idempotent script that refuses to discard edits. Inspect upstream project instructions, manifests, lockfile, web and Lambda bundler configs. Pin compatible tools. Do not copy upstream history or commit generated bundles.

Trace in this order:

1. src/api/service.ts → login, session renewal, storage load, sync2, history paging and delta fallback.
2. lambda/index.ts → route registration, middleware, request decoding, response format and side effects.
3. lambda/utils/di.ts and lambda/utils/dynamo.ts → dependency factory, runtime imports, all 15 interface methods at the baseline.
4. lambda/dao/userDao.ts → applySafeSync2, applyStorageUpdateIfUnchanged, queryHistoryPage and writeStorage. Follow transitive DAOs and src/utils/sync.ts. Inspect lambda/dao/storageDao.ts separately for object storage.

Deliver a reproducible local /app build and a workerd smoke test reaching real upstream storage logic with fixture dependencies. Document commands, measurements and a route/call matrix in docs/. Include table, method, expression, index, cursor, auth, side effects and corresponding fixture per enabled route. Report unresolved imports with a minimal reproducer. A Node-only test or a static mock response does not complete the spike.

## Subsequent PRs

Follow issue dependencies. Use small reviewed patches when module aliasing is insufficient. Preserve upstream merge behavior and test it before refactoring. Check conditional writes on actual local D1 bindings, including competing clients and rollback across child tables. Do not assume a zero-row UPDATE aborts a batch. Keep R2 effects separate. No silent fallbacks for unsupported operations.

For each PR link the issue, explain upstream divergence, list exact commands run with results, and distinguish untested assumptions from observations. Keep production credentials and cloud provisioning out of local tests. Do not deploy from the initial implementation PRs. Update this file with real build and test commands once established.
