# Extension boundaries

`src/extension.ts` owns activation and lifecycle wiring. Give a new feature its dependencies through parameters. When removing an import of this entry point, remove the exact importer from [exceptions.json](../scripts/exceptions.json) in the same PR.

| Responsibility | Code | What to preserve |
| --- | --- | --- |
| Interpret and rebuild text | `src/syntax/markdownDocument.ts` and pure helpers under `src/core/` | Keep parse state local to one document and request. Preserve protected syntax, line endings and line mapping. |
| Recognize language and select a provider | `src/lang.ts`, `src/translate/manager.ts`, `src/translate/translateExtension.ts` | Keep vendor I/O in adapters. Separate work by source, languages and effective settings. Failed requests must be retryable. Preserve source IDs, `contributes.translates` and `extendTranslate`. |
| Connect to the editor | `src/command/`, `src/languageFeature/`, `src/configuration.ts` | Recheck URI and document version after awaiting work. Keep writes atomic and undoable. Never edit the source during preview. Check user and workspace settings separately. |

## What CI can enforce

- `npm run check:rules` inspects literal imports, re-exports, dynamic imports and `require` calls in source files. The Markdown document parser and new `src/core/` modules may depend on `marked` and core helpers. Other existing syntax modules still interact with the editor.
- Each public command needs a matching literal registration. Internal registrations are allowed. Manifest placeholders require non-empty default messages. CI checks every locale against the default keys.
- [Exceptions](../scripts/exceptions.json) identify individual imports, locale/key pairs and skipped cases inherited from the original code. Delete each entry with its fix. Replacing one problem with another or leaving a stale entry fails CI. Explain the reason, owner and removal condition for any proposed exception.

Review computed dependencies, asynchronous edits, privacy and actual command activation separately. Static checks cannot establish runtime behavior.

## Desktop acceptance boundary

The [Checks workflow](../.github/workflows/pr.yml) passes a verified production VSIX to a fresh desktop job. The job checks its SHA-256 before installing it. The runner and test-only translation source live under `test/host/` and must stay out of the package. A separate profile, extensions directory and synthetic workspace protect the editor state. Use disposable hosted runners without personal credentials or publishing access for external contributions.

Pull requests and pushes to master exercise the installed extension on Linux. For a targeted replay, choose a reviewed workflow revision and supply a full candidate SHA and suite to `workflow_dispatch`. The workflow revision supplies the test driver. The candidate supplies the build, checks and VSIX. This allows the same driver to test an older base and a proposed merge without changing the contributor's branch. A dispatch is evidence for that pair of commits, not a native check on another PR.

| Suite | Evidence |
| --- | --- |
| `smoke` | Installed package starts and handles the basic editor workflow |
| `316` | Windows and Linux Markdown preview with CRLF fences |
| `319` | Protected links, inline HTML and dollar sequences in Markdown |
| `328` | Language detection during cold and warm hover |
| `all` | All three targeted scenarios, including Windows for 316 |

For each comparison, verify the current base and head against the parents of the proposed merge. Run the affected suite on both revisions. A negative control should fail with the specific regression in `report.json`. A missing report, installation error or timeout is inconclusive. Keep the candidate identity, report and applicable preview screenshot with the review. Reassess after either side changes. Live translation services require separate validation.

## Release boundary

The manual release suite uses the existing read-only build and fresh desktop jobs. A [reusable assembly workflow](../.github/workflows/release-prepare.yml) reads artifacts from that run using the driver revision. It compares the full version-only diff, metadata, archive and evidence against [release acceptance](release-acceptance.md). It cannot publish. Maintainer approval is outside this workflow.

Only the [3.1.1 icon check](release-acceptance.md#311-icon-acceptance) accepts a merge candidate. The protected driver checks its history before installation of project dependencies and again during assembly. Each desktop verifies the package with the driver's archive reader and binds its output to the current build. Assembly independently verifies those bytes and the original version history. The resulting manifest has a separate `acceptanceOnly` record. The delivery verifier retains its single-parent contract.

The manual `rehearse` suite runs alone with read access. It exercises the shared [verifier](../scripts/promotion/verify.js) and synthetic refusal cases. Only the separate [publish workflow](../.github/workflows/publish.yml) connects verified bytes to a delivery adapter. It reads the trusted merge revision, independently validates the original archive in each job, and reserves OIDC for the protected Marketplace job. GitHub writes depend on the same approval and a fresh Marketplace digest check. See [publishing and recovery](publishing.md).
