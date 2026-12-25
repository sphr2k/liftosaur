# liftosaur

Read the [design](docs/SPEC.md) and the issue you work on. Jan is the only user: take the direct way, and add no checks, gates or compatibility layers that nobody asked for.

The shared rules live in `sphr2k/architecture`. Resolve main once per assignment and read the guides at that commit:

```sh
REV=$(git ls-remote --exit-code https://github.com/sphr2k/architecture.git refs/heads/main | cut -f1)
curl -fsSL "https://raw.githubusercontent.com/sphr2k/architecture/$REV/agents/shared/<guide>.md"
```

- `tooling`: before you change scripts, tasks or workflows. Python, no shell scripts.
- `issues`: before you plan or close work.
- `documentation`: before you change documentation.
- [Workers in CI](https://github.com/sphr2k/architecture/blob/main/docs/ci/architecture.md#cloudflare-workers) and [stack delivery](https://github.com/sphr2k/architecture/blob/main/docs/ci/stack-cd.md): before you change build, release or rollout. Shared CI logic belongs in `sphr2k/ci`, deployment in `sphr2k/cloud`.

## Working here

- Never commit changes inside `upstream/`. Replace a dependency from `src` or in `webpack.worker.config.cjs` first. Write a rule in `overlay/rules` only if that is not enough.
- `mise run check` must pass. Pull request titles are Conventional Commits, and a merge releases a version.
- An unsupported operation fails with its name. No silent fallbacks.
- This repository is public. Use synthetic data only, and keep hostnames, account IDs and identities in `sphr2k/cloud`.
