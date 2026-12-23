# Release acceptance

Preparation grants no delivery permission. For a future [Marketplace and GitHub release](publishing.md), run preparation as the repository owner from protected master at the candidate's exact parent. An earlier driver branch rehearsal cannot be promoted. Keep the candidate branch until delivery and reconciliation finish.

Start on the trusted driver revision. Verify the candidate is the only commit on top of current master, the release branch points to its full SHA and its diff meets the [policy](release-policy.md). With an authorized candidate, select **Checks → Run workflow → release** with the 40-character candidate SHA. The driver ref is master after the workflow lands. When reviewing a proposed driver, verify and pin the reviewed ref separately.

```sh
gh workflow run pr.yml --ref master -f suite=release -f revision="$CANDIDATE_SHA"
```

For a manual `release`, the protected driver checks the actual checkout, parents and tree before candidate npm commands, packaging or desktop tests. A single parent requires the ordinary version-only change on the current master, including branch, tags, lock and release notes. An unsynchronized icon fix fails here. Only the procedure below can admit a merge. A failure stops the run without trying another path.

The release job calls `release-prepare.yml` after all build and host checks and repeats admission at assembly. Watch the entire run including assembly. The PR verify job alone is insufficient. Do not manually merge results across runs.

| Check | Linux | Windows | Required observations |
| --- | --- | --- | --- |
| smoke | yes | yes | Install, activate, register commands, translate a diagnostic, preview Markdown |
| editor | yes | yes | Pre-existing settings, immersive reading request, selected text only, one-step undo, switching local sources and persisted settings |
| 316 | yes | yes | LF control and CRLF preserve fenced code |
| 319 | yes | | Intermediate and final preview, Markdown and HTML destinations, inline code, repeated text and literal dollar sequences |
| 328 | yes | | Two 64-item runs in order, cold and warm initialization counts of 1 and 0 |

Use the same production package in every job. Require all eight reports, the same driver, commit, tree, version, VSIX and entry digest and new host IDs. Inspect the Linux preview screenshots. Verify selected edits in memory and the original bytes on disk after undo. An immersive request proves dispatch, not visual positioning. Seeded settings exercise compatibility, not a full in-place upgrade. Report macOS, other desktop versions, live providers, failure injection and multi-document coverage separately when available. No online provider calls are authorized by a release rehearsal.

The `release-candidate` artifact contains the **original** VSIX, user notes, changelog, manifest and evidence. Check SHA-256 after download, confirm the PR and master have not moved and recheck the published version. Retain a reviewed copy before the artifact expires in 30 days. On failure preserve the failing logs and use a fresh full run for a corrected driver. Do not promote a partial run. Attach the run, reviewed risks, skipped tests and decision to the existing private release record.

## 3.1.1 icon acceptance

**Stop before advancing master until the owner addresses the [unresolved submission](publishing.md#one-decision-for-the-311-incident).** Another merge invalidates the existing recovery history. An offline icon rejection cannot establish what the service received. Neither recovery operation accepts replacement bytes.

This case uses the same read-only `release` suite and all eight checks above. It has no publishing path. Keep ordinary version-only preparation unchanged.

1. Independently review the exact final head and tree of #340 on `codex/prepare-311-icon-acceptance`. Require `7f6e6bf` directly on `ae0b97d` and exactly one correction directly on `7f6e6bf`. Check the eleven original paths and the five correction paths separately. With separate approval, merge that reviewed head into protected master as the second parent, preserving its tree. Call that merge M. Retain the engineering branch and `refs/pull/340/head` at that head after merge. Matching refs establish consistency only. Verify approval, PR state and branch protection separately. Keep `codex/release-3.1.1` at `d1f95a3`, the original version head from #333.
2. Only with approval, synchronize draft #339 by merging M into `codex/fix-vsix-icon-size`. The candidate C must have exactly `8daae18` then M as parents. The change from M to C must exactly reproduce the six paths, modes and blob changes from `ae0b97d` to `8daae18`. No conflict edits, squash, rebase or additional commits. Keep #339 open as a draft. Check both PR states, the required PR check, M, C, their trees and the live refs before dispatch. Stop on drift.
3. After independent review and separate authorization, the owner runs the command above once on master at M with the full SHA of C. The protected workflow supplies all acceptance code. The build checks out C, runs the usual checks, packages once and uploads `checked-vsix`. Never supply a previous artifact, rerun jobs or combine runs. Verify attempt 1, workflow 463591021, the reusable workflow at M, eleven successes and only `rehearse` skipped after completion.
4. Check the new artifact IDs, ZIP and VSIX digests, notes and entry digests and expiry against the downloaded files. Each host's `binding.json` links the current run, attempt, driver and build artifact to its identity, report and any screenshot. The host records the actual parents in `base` and `head` respectively. Both `revision` and `checkout` are C. The manifest uses M as comparison base and driver and records both parents in `acceptanceOnly`. Check eight distinct host IDs and inspect both Linux screenshots.

Assembly rechecks the recorded requests, results, sources and suite controls. It decodes the two 1600 × 1000 non-interlaced RGB8 captures and rejects corrupt, nearly uniform or identical pixels. Inspect both screenshots manually, including the #319 rendering differences against the baseline. Check the links, inline code and literal dollar sequences. Compare artifact IDs, archive digests and downloaded contents independently against the original GitHub run. A local binding cannot prove origin or visual correctness.

The trusted reader checks both manifests and the exact 1024 × 960 PNG from #339. To reproduce the non-icon digest from the reviewed 3.1.1 VSIX, validate the 295 regular paths, remove only `extension/icon.png` and map each remaining path to its lowercase uncompressed SHA-256. Sort by Unicode key, serialize compact JSON as UTF-8 without ASCII escaping or a trailing newline, then hash those bytes. The result is `3dd7b7e94c06f0922d43a366f143c7bd2c11a1f6eda8870b147f3d3014311d48`. No historical artifact download is required at runtime.

Run `node --test scripts/acceptance-cases.js` on Linux or macOS for offline history, archive, evidence and ordinary version tests. The fixtures provide no desktop evidence. Any decision on merging #339 must separately preserve the accepted tree and ordered parents M and C. A different driver, candidate or package invalidates acceptance. This result cannot authorize a tag, upload or recovery.
