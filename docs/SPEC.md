# Design

One private Liftosaur for one person on several devices: edit programs, log workouts offline, reconnect, and see the same history, settings and stats everywhere. It is an alternative to [openGym](https://github.com/sphr2k/openGym).

Not included: native apps, watch sync, friends, payments, email, public sharing and image rendering.

## Request path

```mermaid
flowchart LR
  Browser --> Access --> Worker
  Worker --> Assets[Static assets]
  Worker --> DO
  subgraph DO [Durable Object]
    API[Upstream API] --> SQLite[(SQLite)]
  end
  API --> R2[(R2)]
```

- **One origin.** App and API share one hostname behind Cloudflare Access. Upstream's build constants for its hosts become the page's origin.
- **Upstream's API runs whole.** The Worker calls `getRawHandler` from `lambda/index.ts` with its own dependencies (`IDI`). No route is copied or rewritten.
- **Login is Access.** The Worker verifies the Access token and passes upstream a session for the one account. Upstream's own login is not used.

## Data

One Durable Object holds the account. Upstream's API runs inside it, on an `IDynamoUtil` backed by the object's SQLite database.

- An item stays one JSON document with its table and keys. SQL filters by key, and upstream's filter expressions are evaluated on the documents. Unknown expressions fail.
- **Sync is atomic.** Upstream's `applySafeSync2` starts eight batch writes and then stores the user. The object runs writing requests one after another and commits the writes of a request in one transaction. That replaces revisions, guards and retries, and upstream's sync code stays as it is.
- R2 holds upstream's snapshots and program revisions, and a nightly backup. R2 writes are not part of the transaction.

## Build

`cf build` runs `scripts/build.py`: check out the submodule, apply the overlay, install upstream's dependencies, build the web app with upstream's webpack configuration, and bundle the API with a variant of upstream's Lambda configuration. CI needs no special case.

Measured with upstream `64233b77` on 2026-12-25:

| | |
| --- | --- |
| Worker | 10.2 MB, 2.4 MB compressed |
| Assets | 789 files, 94 MB |
| Start in local `workerd`, including the runtime | 0.5 s |
| Build after the first install | 1.5 min |

`workerd` runs the whole API, including the server-rendered pages. `sharp` and `resvg` are left out, so requests that render images fail. Pages that read files next to the Lambda, such as `/docs`, are not available.
