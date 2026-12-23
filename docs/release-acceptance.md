# Release acceptance

Preparation grants no delivery permission. For a future [Marketplace and GitHub release](publishing.md), run preparation as the repository owner from protected master at the candidate's exact parent. An earlier driver branch rehearsal cannot be promoted. Keep the candidate branch until delivery and reconciliation finish.

Start on the trusted driver revision. Verify the candidate is the only commit on top of current master, the release branch points to its full SHA and its diff meets the [policy](release-policy.md). With an authorized candidate, select **Checks → Run workflow → release** with the 40-character candidate SHA. The driver ref is master after the workflow lands. When reviewing a proposed driver, verify and pin the reviewed ref separately.

```sh
gh workflow run pr.yml --ref master -f suite=release -f revision="$CANDIDATE_SHA"
```

The release job calls `release-prepare.yml` after all build and host checks. Watch the entire run including assembly. The PR verify job alone is insufficient. Do not manually merge results across runs.

| Check | Linux | Windows | Required observations |
| --- | --- | --- | --- |
| smoke | yes | yes | Install, activate, register commands, translate a diagnostic, preview Markdown |
| editor | yes | yes | Pre-existing settings, immersive reading request, selected text only, one-step undo, switching local sources and persisted settings |
| 316 | yes | yes | LF control and CRLF preserve fenced code |
| 319 | yes | | Intermediate and final preview, Markdown and HTML destinations, inline code, repeated text and literal dollar sequences |
| 328 | yes | | Two 64-item runs in order, cold and warm initialization counts of 1 and 0 |

Use the same production package in every job. Require all eight reports, the same driver, commit, tree, version, VSIX and entry digest and new host IDs. Inspect the Linux preview screenshots. Verify selected edits in memory and the original bytes on disk after undo. An immersive request proves dispatch, not visual positioning. Seeded settings exercise compatibility, not a full in-place upgrade. Report macOS, other desktop versions, live providers, failure injection and multi-document coverage separately when available. No online provider calls are authorized by a release rehearsal.

The `release-candidate` artifact contains the **original** VSIX, user notes, changelog, manifest and evidence. Check SHA-256 after download, confirm the PR and master have not moved and recheck the published version. Retain a reviewed copy before the artifact expires in 30 days. On failure preserve the failing logs and use a fresh full run for a corrected driver. Do not promote a partial run. Attach the run, reviewed risks, skipped tests and decision to the existing private release record.
