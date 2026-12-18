# Contribute to sdk-js

From a clean checkout with Node.js 24.2 or newer, run the offline suite.

```sh
node --test
npm ci --ignore-scripts
npm run typecheck
```

## A first contribution

Add a mock for a truncated response body and verify that the client returns an error without another request.

Check existing issues before starting. Include the expected behavior, a minimal test and the command you used to verify it. Use fabricated identifiers and amounts. Keep live requests opt-in. Avoid committing private logs, credentials or account data. See [security reporting](SECURITY.md) for private issues.

## Release process

Review changes on the first Monday of each month. Skip a release when there are no user-facing changes. Ship urgent fixes as needed.

1. Update `VERSION`, the package version and lockfile and [the changelog](CHANGELOG.md). Describe compatibility and any migration steps.
2. Run the tests and the documented example. Check the exact revision on the default branch.
3. Merge the reviewed version change into main. In the Bitpont repository, a change to `VERSION` in the latest commit triggers a tagged GitHub release after the tests pass. Verify the release links and archive contents.

Contributions are distributed under the [integration license](LICENSE).
