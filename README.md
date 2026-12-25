# Liftosaur on Cloudflare

A private instance of [Liftosaur](https://github.com/astashov/liftosaur) for one person: the web app and upstream's own API in a Worker, the data in a SQLite Durable Object, snapshots in R2.

`upstream/` is an unmodified submodule. Changes to upstream code are [ast-grep](https://ast-grep.github.io) rules in `overlay/rules`, which the build applies to the submodule's working tree. Everything else lives in `src`.

[Design](docs/SPEC.md) · [Issues](https://github.com/sphr2k/liftosaur/issues) · [Agent instructions](AGENTS.md)

## Develop

```sh
mise install
mise run dev      # build and serve http://localhost:8787
mise run check    # what CI runs: build, types, tests in workerd
```

| Command | Effect |
| --- | --- |
| `mise run overlay:check` | Checks the rules against the pinned upstream revision |
| `mise run overlay:restore` | Removes the overlay from the submodule |
| `mise run upgrade` | Moves the submodule to upstream `master` if every rule still applies |

Every rule names one file and must match exactly once. Run `overlay:restore` before you look at upstream's history or edit a rule's target by hand.

## Backup

Every night the Worker copies the account to the bucket `BACKUPS`, in the format of the app's own export: `daily/`, on Sundays also `weekly/`, on the first of a month also `monthly/`. The bucket deletes old copies. To restore one, download it and choose *Import data from JSON file* in the app's settings.

## Release

A merge that changes the Worker releases a version through [`sphr2k/ci`](https://github.com/sphr2k/ci). A stack in `sphr2k/cloud` rolls it out and owns bindings, secrets and routes.

## License

[AGPL-3.0](LICENSE), like upstream. The submodule pin, the rules and this repository are the source of the deployed app.
