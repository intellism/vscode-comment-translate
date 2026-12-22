# Testing Comment Translate

## Local checks

Run `npm ci --ignore-scripts` in a Git checkout with Node 24.13.0. While editing, run a single Jest file with `npm test -- --runInBand --coverage=false --runTestsByPath test/non-extension/syntax/marked.test.ts`.

Run `npm run check` before handoff. It includes the following checks.

| Command | Evidence |
| --- | --- |
| `npm run test-compile -- --noEmit` | TypeScript checks extension sources. |
| `npm run lint` | ESLint checks TypeScript sources and tests. |
| `npm run check:rules` | Node runs `scripts/governance.test.js`, including negative cases for the workflow, architecture, manifest, Jest results and package file list. Then the checks run against the repository. |
| `npm run check:tests` | Jest executes the full suite. Its actual results must account for every `*.test.*` or `*.spec.*` file except the Node suite. Each passing case must have a Jest assertion. |

Place unit tests under `test/non-extension/` with a `.test.ts` suffix. Register a runner and check its results before introducing a new test location. The inherited XML case in `commentParse.test.ts` is pending. Its original reason is undocumented. Maintainers should verify the grammar and fixture before enabling it and removing the [exception](../scripts/exceptions.json). Skipped tests provide no passing evidence.

## Package contents

After `npm run check`, run the following on Linux or macOS with `unzip` available.

```sh
npm exec --yes --ignore-scripts --package=@vscode/vsce@3.7.1 -- vsce package --out comment-translate.vsix
npm run check:vsix -- comment-translate.vsix
```

Direct `vsce package` invokes `npm run package` through `vscode:prepublish`. It runs `npm run check` before building the production bundle, even when CI has already run the checks. A failed check stops packaging before a new VSIX is created.

The archive check compares the VSIX file list against the expected entry point, WASM, resources, manifests, licenses, icons and user documentation.

## Pull requests and host evidence

[Comment Translate / verify](../.github/workflows/pr.yml) runs the same checks and package inspection for drafts, ready PRs and pushes to `master`. It records the tested checkout and separately identifies the submitted head. Recheck after updates. Report the initial failure if a retry passes.

This job does not install or publish the extension. For editor behavior, use a fresh profile, isolated workspace and controlled translation source. Install the actual VSIX, record its ID, version and path, and exercise the affected command. Check the source diff and undo behavior for edits. Include redacted screenshots for rendering claims. Report any host or live-provider checks that were omitted. See [test guidance](../test/AGENTS.md).
