# Testing Comment Translate

## Local checks

Run `npm ci --ignore-scripts` in a Git checkout with Node 24.13.0 and Python 3 (standard library only for the icon checks). While editing, run a single Jest file with `npm test -- --runInBand --coverage=false --runTestsByPath test/non-extension/syntax/marked.test.ts`.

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

The archive check compares the VSIX file list against the expected entry point, WASM, resources, manifests, licenses, icons and user documentation. It follows the packaged `package.json` icon and checks both icon references in `extension.vsixmanifest`. Use a non-interlaced 8-bit RGBA PNG up to 1024 pixels on each side. The check validates the packaged PNG chunks and compressed scanlines.

## Pull requests and host evidence

[Comment Translate / verify](../.github/workflows/pr.yml) runs the same checks and package inspection for drafts, ready PRs and pushes to `master`. It records the tested checkout and separately identifies the submitted head. Recheck after updates. Report the initial failure if a retry passes.

The package check inspects the archive. The separate [desktop job](architecture.md#desktop-acceptance-boundary) exercises the installed extension. Neither publishes it.

## Installed VSIX acceptance

Use a disposable CI machine with Node 24.13.0, no personal data, credentials or publishing access. Treat a VSIX as executable code. Test external contributions only in an isolated job. Run from the trusted driver checkout, with an absolute package path and a new output directory per invocation.

```sh
npm ci --ignore-scripts --prefix test/host
xvfb-run -a node test/host/run.js --vsix "$RUNNER_TEMP/input/comment-translate.vsix" --suite smoke --out "$RUNNER_TEMP/smoke"
CT_CAPTURE_DESKTOP=1 xvfb-run -a node test/host/run.js --vsix "$RUNNER_TEMP/input/comment-translate.vsix" --suite 319 --out "$RUNNER_TEMP/inline"
```

On Windows use a desktop runner and omit Xvfb and capture.

```powershell
npm ci --ignore-scripts --prefix test/host
node test/host/run.js --vsix "$env:RUNNER_TEMP\input\comment-translate.vsix" --suite 316 --out "$env:RUNNER_TEMP\fences"
```

The runner downloads VS Code Desktop 1.150.0 with `@vscode/test-electron`. Set `CT_VSCODE_VERSION` to an exact stable release to test another version. It installs the VSIX with the desktop CLI and gives each phase a new profile, extensions directory and synthetic workspace. Only the test driver is loaded in development mode. Its `contributes.translates` service registers through `extendTranslate`. The suite waits for selection of this local source before requesting translations.

| Suite | Required observations | Known regression code |
| --- | --- | --- |
| `smoke` | Installed identity, entry digest, activation, command registration, translated diagnostic hover and LF preview | None |
| `316` | LF control followed by an isolated CRLF run. Check actual EOL, loading indicators, entire translated document and requests for fenced code | `REGRESSION_316_CRLF_FENCE` |
| `319` | Check both batches and the renderer tokens for Markdown and HTML destinations and inline code. Exercise repeated text and keep the literal dollar-backtick sequence in a separate paragraph | `REGRESSION_319_INLINE` |
| `328` | Two distinct 64-paragraph diagnostics in one fresh host. Check every translated paragraph in order, one cold cld3 WASM instantiation and zero warm ones | `REGRESSION_328_INIT` |

The 328 probe temporarily observes real `WebAssembly.instantiate` calls in the test host. This measures WASM initialization only. It matches the decoded WASM bytes embedded in the locked cld3-asm 4.0.0 loader by length and SHA-256. Recheck this digest on dependency upgrades. Keep the separate unit test for retries after an initialization failure.

Inspect `report.json`, installation and desktop logs in the output directory. Match the suite, run ID, VSIX SHA-256 and process exit to the current build. Supply `CT_REVISION` and `CT_SHA256` for the tested build, plus `CT_BASE_SHA`, `CT_HEAD_SHA`, `CT_CHECKOUT_SHA` and `CT_TREE_SHA` when available. Compare each baseline with its corresponding candidate using the same driver and desktop. A pass requires exit 0, `status=passed`, `passed=true` and `code=PASS`. Only a baseline with exit 2, `status=regression` and its specific code demonstrates reproduction. The parent recomputes the outcome from the phase evidence and checks raw preview bytes before accepting a result. Unexpected failures, including timeouts and incomplete cleanup, exit 1. Reject missing, stale or inconsistent reports. Preserve the first failure.

For Linux 316 and 319 only, `CT_CAPTURE_DESKTOP=1` requires an isolated `xvfb-run -a` display and ImageMagick. After the Markdown renderer receives the final text and a preview tab is visible, the driver allows time to paint and captures `preview.png`. Review the image for layout claims. Hover output and virtual text establish API behavior. Report omitted checks, including visual inspection and live services. See [test guidance](../test/AGENTS.md).

For a version candidate, run the manual `release` suite in [release acceptance](release-acceptance.md). It adds smoke and editing checks to the targeted regression suites. The `all` option remains limited to the three historical regressions.

For release CI, run `npm run check` and `node --test scripts/promotion/synthetic.js` with Node 24.13.0 and Python 3.10+ on Linux or macOS. The latter exercises the actual verifier and visibility loop with synthetic archives, HTTP responses, Git history and virtual time. The [read-only rehearsal](publishing.md) additionally exercises the accepted archive and adversarial copies on a hosted runner.

In the offline delivery tests, `SIMULATED` lines report the job exit code, elapsed virtual time, last read limit and cumulative call counts. The test enters both job handlers with in-memory substitutes for GitHub, Marketplace and publisher processes. The identity count measures handoffs to the simulated CLI. No token is requested. Expect one upload on the success path, followed by a fresh archive check in the independent GitHub job and one creation each for the tag, Release and two assets. A failed visibility check must exit with code 1 and zero GitHub writes.
