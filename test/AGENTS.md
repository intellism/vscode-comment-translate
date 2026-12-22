# Tests for Comment Translate

Run `npm run check:tests` to verify the actual Jest results, test ownership, assertion counts and known skips. See [testing](../docs/testing.md) for the difference between CI and host verification.

## Choose the evidence

Exercise the public behavior at the least expensive layer that can reveal the failure. Add a lasting test for parser fidelity, data loss, concurrency, cache isolation, protocol compatibility or a repeated regression. For copy changes, provide a reproducible check of the affected surface.

- **Jest** collects `test/non-extension/**/*.test.ts`. Use real parsing and translation logic. Replace only the external service. Keep expected output literal or derived from a clearly independent rule. Run the new case against the old implementation as well as the fix.
- **Performance** belongs in `*.performance.test.ts` under the same Jest root. Count work owned by the extension, such as initialization requests, alongside correct output. Record timings as observations. Avoid elapsed-time assertions and sleeps.
- **VS Code** is needed for activation, extension discovery, virtual documents, configuration persistence, editor edits and undo. Use a fresh user data directory, extensions directory and workspace. An Extension Host API result proves the API behavior. Show the actual rendered surface for display or menu claims.
- **Packaged extension** checks install the built VSIX into an empty profile. Use a separate test driver. Verify the extension ID, version and path so the source checkout cannot mask missing files.
- **Live providers** require a separately authorized check with public samples. Report environment, version and outcome without tokens, private text or full request URLs.

## Review a test

1. What observable failure does this catch? Would reverting only the fix break the test?
2. Can a controlled promise or host event replace a timeout? For competing requests, choose the completion order explicitly.
3. Does it exercise production code? A mock cannot implement the safety property being checked.
4. Does a real runner collect this file and execute this case? Record skips and any missing runner. A log line alone cannot prove success.

Keep test-only providers outside the shipped extension. Redact screenshots and logs. Clean up only processes and directories created by this run.

## Desktop suites

Follow [installed VSIX acceptance](../docs/testing.md#installed-vsix-acceptance). Keep the standalone driver and its dependency lock under `test/host/`. Use ordinary JavaScript filenames so the Jest inventory stays separate. Load only the driver as a development extension. Exercise the installed package through public VS Code APIs and replace only the external translation service. Verify requests, output, disk bytes, editor text and dirty state. Never capture a personal desktop.

Run each targeted suite on the baseline and candidate in independent profiles. Reserve exit 2 for a recognized regression with all controls intact. A missing probe, timeout, startup failure or unrelated assertion invalidates the comparison. Record both revisions, the actual tested tree, package digest and any evidence gaps.
