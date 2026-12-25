# Liftosaur on Cloudflare

A private, multi-device deployment of [Liftosaur](https://github.com/astashov/liftosaur) using Workers Static Assets, a Worker API, D1 for current state and R2 for snapshots and program revisions.

**Planning stage.** This repository contains the design and implementation backlog. There is no runnable deployment yet.

- [Architecture and acceptance criteria](docs/SPEC.md)
- [Codex handover and first PR](AGENTS.md)
- [Pinned upstream revision](upstream.json) · [source tree](https://github.com/astashov/liftosaur/tree/64233b77c1b2f296b406b41382a1485024662f34)

## Implementation order

| Issue | Depends on |
| --- | --- |
| [#1 Bootstrap the pinned overlay and prove the Workers runtime path](https://github.com/sphr2k/liftosaur/issues/1) | — |
| [#2 Implement the core D1 adapter and schema](https://github.com/sphr2k/liftosaur/issues/2) | #1 |
| [#3 Map query shapes and history pagination to indexed SQL](https://github.com/sphr2k/liftosaur/issues/3) | #2 |
| [#4 Make sync2 writes atomic and preserve upstream merge semantics](https://github.com/sphr2k/liftosaur/issues/4) | #3 |
| [#5 Wire private web access, API routing and offline assets](https://github.com/sphr2k/liftosaur/issues/5) | #1 |
| [#6 Adapt snapshots and program revisions to R2](https://github.com/sphr2k/liftosaur/issues/6) | #1 |
| [#7 Verify offline sync end to end and document deployment](https://github.com/sphr2k/liftosaur/issues/7) | #4, #5 and #6 |
| [#8 Automate upstream pin updates and detect adapter drift](https://github.com/sphr2k/liftosaur/issues/8) | #7 |

Start with #1. After the runtime spike, the D1 path (#2 → #3 → #4), private access (#5) and R2 (#6) can progress independently. Verify them together in #7 before enabling update automation in #8.

Upstream Liftosaur is [AGPL-3.0](https://github.com/astashov/liftosaur/blob/64233b77c1b2f296b406b41382a1485024662f34/LICENSE). This overlay tracks the upstream source by commit and will keep modifications separate.
