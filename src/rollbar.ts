/** Replaces the `rollbar` package, which sends errors to rollbar.com. Upstream also logs failed requests to the console. */
export default class Rollbar {
  error(): void {}
}
