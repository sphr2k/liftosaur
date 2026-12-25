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
- **Login is Access.** The Worker verifies the Access token, and the Durable Object passes upstream a session for the one account, which it creates on first use. Access decides who may log in. Upstream's own login is not used.
- **MCP for analysis.** Upstream's MCP server answers on `/mcp`. The MCP portal reaches it through an Access application of its own, whose audience is `MCP_ACCESS_AUD`, and the Durable Object adds an API key for it. Overlay rules add `setTimes` to the history: every set in the order it was logged, with its time.

## Browser

- **No trackers.** Overlay rules remove Rollbar, Google and Apple scripts from the pages. The Worker replaces the `rollbar` package. Exercise images come from upstream's bucket through the Worker.
- **Everything unlocked.** Payments are not included. The account has upstream's free access, which opens the features that upstream sells as Premium in the app, the API and the MCP server. A new device gets it with its first sync.
- **Offline.** `src/service-worker.js` replaces upstream's service worker. It stores the files that the app needs to open and serves them without a connection. Opening the app asks the network first, so that an expired Access session leads to the login. The build names scripts and styles by their content, so that one reload loads a new release. The app itself keeps unsent changes and sends them with the next sync.

## Data

One Durable Object holds the account. Upstream's API runs inside it, on an `IDynamoUtil` backed by the object's SQLite database.

- An item stays one JSON document with its table and keys. SQL filters by key, and upstream's filter expressions are evaluated on the documents. Unknown expressions fail.
- **Sync is atomic.** Upstream's `applySafeSync2` starts eight batch writes and then stores the user. The object runs requests one after another and commits the writes of a request in one transaction. A request that answers with a server error is rolled back. That replaces revisions, guards and retries, and upstream's sync code stays as it is.
- R2 holds upstream's snapshots and program revisions in one bucket, with upstream's bucket names as prefixes. R2 writes are not part of the transaction: if one fails, the sync fails and the app repeats it.
- A second bucket gets a nightly copy of the account that the app can import.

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
