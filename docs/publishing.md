# Publishing the reviewed VSIX

Preparation, technical review and rehearsal never authorize publication. Use the [acceptance procedure](release-acceptance.md) first. The only release targets are Visual Studio Marketplace and a new GitHub tag and Release.

## Read-only rehearsal

On a reviewed branch of this repository run `gh workflow run pr.yml --ref <reviewed-branch> -f suite=rehearse` once, leaving revision empty. Check for an existing run at that SHA first. Only the rehearsal job runs. It has Actions and contents read access, no environment, no publishing command and no OIDC. It cannot call the delivery workflow. PR checks, the ordinary manual suites and master pushes retain their existing build, desktop and verification gates.

[The fixture](../scripts/promotion/accepted.json) pins the 3.1.1 preparation on the original baseline, [attempt 1](https://github.com/intellism/vscode-comment-translate/actions/runs/51190449985/attempts/1) and the exact GitHub archive. Inspect the actual checkout and workflow SHAs, all eight reports, refusal labels and final unchanged hashes. A successful rehearsal can still list publication blockers. Expiry, deleted refs, changed baseline or changed public state invalidate this historical rehearsal. It never supplies production inputs.

Only this frozen run may have eleven jobs. Future preparation runs must contain exactly twelve jobs on the same run, attempt and driver. The build, eight desktop jobs, verification and assembly must each complete successfully once. GitHub also records one completed, skipped `rehearse` job. The verifier checks the complete list, including skipped entries, at every handoff.

## One-time setup by the owner

1. Protect `master`, require the normal verification check, restrict writers and prevent force pushes and deletion. Review changes to workflows, release scripts and the isolated tool lock as privileged code. Allow only trusted owner-controlled release dispatches. Keep the candidate branch and the previous lightweight version tag intact. Ensure tag policies permit the GitHub job to create a new version tag without granting it any bypass.
2. **Before dispatch**, create [the GitHub environment](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) named `production`. Choose selected branches and tags, with exactly one **branch** rule for `master`. Require exactly the owner account `intellism` as reviewer. Leave “Prevent self-review” off and disable administrator bypass. Do not place credentials there. GitHub can implicitly create missing environments. The unprivileged job must first observe the existing reviewer and branch rules. It passes the numeric environment ID into subsequent checks. Freeze configuration throughout the run.
3. In [Visual Studio Marketplace publisher management](https://marketplace.visualstudio.com/manage) under publisher `intellsmi`, create a [Trusted Publishing policy](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing) with a descriptive name, GitHub owner `intellism`, repository `vscode-comment-translate`, workflow filename `publish.yml` and environment `production`. Keep the environment binding. The publisher spelling differs from the GitHub login. No PAT, stored publishing credential, per-release variable or second reviewer is needed.

## Choosing the publisher

[Microsoft VSCE 4.1.1](https://github.com/microsoft/vscode-vsce/tree/v4.1.1) supports GitHub OIDC and requires Node 22 or later. The workflow pins Node 24.13.0 and installs the separate npm lock without lifecycle scripts. The [community Action](https://github.com/HaaLeo/publish-vscode-extension/blob/f72f8a435f000ee1119a21d8344a492cb3f116e7/src/publish.ts#L9-L12) accepts trusted publishing and an existing VSIX. Its Marketplace path and the stock CLI both call the [same publisher](https://github.com/microsoft/vscode-vsce/blob/3f34096317748bf777ac84c23a7205a74ba29d39/src/publish.ts#L213-L294), which can create an extension when a lookup returns no extension or versions. The underlying [HTTP client](https://github.com/microsoft/typed-rest-client/blob/4e7fd28bdaa2cfe0d4762a7dac71b102be51cfca/lib/HttpClient.ts#L280-L303) can issue another write on redirect.

Use the [update-only adapter](../scripts/promotion/tools/marketplace.js) for this existing extension. It uses VSCE's [package reader](https://github.com/microsoft/vscode-vsce/blob/3f34096317748bf777ac84c23a7205a74ba29d39/src/zip.ts#L50-L76) and [OIDC exchange](https://github.com/microsoft/vscode-vsce/blob/3f34096317748bf777ac84c23a7205a74ba29d39/src/oidc.ts#L80-L123) with the Microsoft Gallery SDK used by VSCE. These VSCE modules are internal. Review the imports, request sequence and offline tests before any tool upgrade. The isolated child receives an empty working directory and HOME, CI markers and the two GitHub OIDC request variables. It gets no repository token or configurable service URL. It drops the [placeholder account header](https://github.com/microsoft/azure-devops-node-api/blob/b0f028ccbaa6fb1a3b2318d6516c8f4f93e0841b/api/GalleryApi.ts#L1918-L1935), checks the authenticated extension and previous versions and permits one update of the verified bytes. Creation, retries and redirects are disabled. Only a matching response permits public readback.

The archive verifier and the upload adapter independently check the complete VSIX manifest before an identity request. A three-part version can also be a prerelease. Require a single metadata section, identity and nonempty property group, with unique property IDs. Reject any `Microsoft.VisualStudio.Code.PreRelease` property regardless of value, ambiguous structure or malformed properties. The adapter reads the full XML with pinned SAX before using VSCE's parsed manifest.

PR checks install the locked tools and run the following tests. The transport simulations use a synthetic VSIX and fake identity. The locked CLI parser runs only in the simulation with intercepted requests and blocked sockets. The original behavior under mock faults cannot identify the cause of an earlier live failure.

```sh
npm ci --prefix scripts/promotion/tools --ignore-scripts --no-audit --no-fund
node --test scripts/promotion/synthetic.js scripts/promotion/tools/offline.js
```

Check both refusal traces for a marked package and a duplicate marker. Each must report zero identity requests and zero submissions. Stable bytes must pass both gates. A successful update response must match the publisher, extension and requested version, with that version first and present exactly once. A mismatched receipt, ambiguous response or client timeout leaves one unconfirmed PUT. Stop before readback and reconcile without resubmitting.

## Future release after an explicit owner decision

1. Integrate reviewed engineering changes first. Freeze a **fresh** version-only candidate from current protected master and repeat full acceptance with the owner's manual `pr.yml` release run on that same master SHA. Record version, candidate, tree, parent, completed run, artifact ID and hashes. Independently review the exact archive and evidence. Do not promote the earlier 3.1.1 branch run.
2. With separate merge permission, preserve the version commit in a two-parent merge on master. First parent must equal the preparation driver and candidate parent. Second parent must equal the candidate head. The merge tree must equal the accepted candidate tree. No squash, rebase, conflict edits or later commits. Keep `codex/release-X.Y.Z` at that SHA. A changed base requires new acceptance. No CI or pin edits are needed for new versions.
3. Check for pending drafts, duplicate versions and prior runs. After the owner's explicit decision the owner personally runs **Publish reviewed VSIX** on master **once** with operation `publish`, `version` (stable X.Y.Z), `run` (preparation run ID) and `artifact` (release-candidate ID). These fields can be prepared from the acceptance record. No manual digest transcription. Only GitHub's actor and triggering identity, repository IDs, workflow identity and protected ref establish the dispatch boundary. Parameters and record identifiers cannot authenticate a human or prove intent.
4. Read preflight output against the approved record. The owner approves **one** production deployment for Marketplace. Preflight and the downstream GitHub job each require **zero** additional deployment approvals. That one approval covers both targets. The separate preparation dispatch and merge decision are outside this count.

The workflow serializes publication and refuses reruns or another dispatch on that master SHA. Preflight verifies the trusted preparation workflow ID, path, actor, driver, reusable assembly, successful first attempt, all jobs, artifact provenance, expiry and GitHub SHA-256. It checks the archive before reading files, uses bounded regular files only, and independently compares Git version history, package identity, notes, entry digest and eight host reports. The owner-selected immutable artifact ID binds the original bytes. A fingerprint binds preflight to both later jobs, which fetch and verify the same archive afresh and recheck master, the candidate branch, protection, approval, tags and Releases. Missing or ambiguous data stops delivery.

Only the approved Marketplace job can request OIDC. After one upload the workflow reads the public listing immediately. Only the same extension at the confirmed previous version permits waiting. Reads are at most 10 seconds each, spaced by 15 seconds after a previous-version response, within a five-minute total deadline. The loop cannot upload or request identity. Require the exact extension ID, target version and published VSIX SHA-256. The GitHub job independently confirms them before creating a lightweight tag on the merge SHA, a Release with the approved notes and the original VSIX and notes assets. It checks the returned asset digests. There is no automatic merge, rebuild, overwrite or rollback.

## One decision for the 3.1.1 incident

[Attempt 51295255776/1](https://github.com/intellism/vscode-comment-translate/actions/runs/51295255776) failed with an unknown submission outcome. **Do not dispatch to investigate it.** A 404, the previous listing, a policy use timestamp, elapsed time or a missing tag does not establish non-receipt. The ordinary `publish` operation rejects this version, preparation run and artifact. Never rerun the failed workflow.

### Before dispatch

Keep all other publishers idle through reconciliation and delivery. Verify that there is no partial GitHub delivery, the original candidate ref and archive are intact, and the old run is the only prior publication. Choose at most one operation.

| Independently verified state | Owner decision |
| --- | --- |
| The public listing and downloaded VSIX already match the approved extension, version and SHA-256 | `complete-3.1.1` creates only the missing GitHub delivery. No OIDC or Marketplace upload. |
| Authoritative service-side evidence establishes no effective receipt, nothing pending and permission to resubmit | Only after recording that conclusion privately may the owner choose `recover-3.1.1` for one update of the original VSIX followed by GitHub. |
| Unknown outcome, unresolved rejection, conflicting or partial state, a different package, or another possible publisher | Stop before dispatch. |

For an update, independently reconcile the original request around 2026-12-23 09:15:32 UTC with the service for `intellsmi.comment-translate`, 3.1.1, all platforms and the exact digest below. Record the authoritative source, time, final disposition and any request or validation reference. Confirm the old request cannot still take effect. Do not put correspondence or credentials in the workflow. A ticket number, an input or approval alone cannot establish those facts. The workflow cannot inspect the private record or certify hidden service state.

### Deployment and authorization

The [incident policy](../scripts/promotion/recovery.js) requires the exact version merge `f8bfa6d44bcea406b6844d23f27266d94f93f02c`, [#337](https://github.com/intellism/vscode-comment-translate/pull/337) with its two reviewed commits and merge `ed0141fd3c7c123d4753292463b63113a4bb32af`, then the single recovery change in [#338](https://github.com/intellism/vscode-comment-translate/pull/338). Use a normal two-parent merge directly over that baseline with the reviewed PR head second and the same tree as that head. The checks bind each file list, file mode, parent chain and PR head. Squashes, rebases and extra commits invalidate this procedure.

After a fresh explicit decision the owner personally dispatches the selected operation on protected master once with version `3.1.1`, source run `51284373633` and artifact `17643585143`. Only publication run number 2, attempt 1, is eligible. A failed or canceled dispatch consumes that opportunity, including for the other operation. Read the preflight summary before approving production once. Reject approval on any uncertainty or drift. No additional secret, variable, approval or override is needed.

- The original VSIX SHA-256 is `ca355bd9ca1b4cfa981cf5752a9b6591fcc48f9fd8d3c7032d56bd86177b6d78`.
- The notes SHA-256 is `e49dc263e334e6ab9187b938774e4ddcb4e9dcdd6471866df9d748c453c1d04b`.

Both paths reverify the original archive, eight reports, source and failure records, approvals, master and target state after approval and before the separate GitHub job writes. Only the update path can use OIDC. It requires the pinned public 3.1.0 baseline and a 404 for the exact public package at preflight and again after approval. These observations can veto delivery. They cannot authorize it.

Immediately before the one PUT, the adapter checks the existing extension using [Gallery query flags](https://learn.microsoft.com/en-us/javascript/api/azure-devops-extension-api/extensionqueryflags) for versions, version properties and name conflict information. It never filters out unvalidated versions or requests only the latest. It checks all returned platforms, requires a stable validated baseline and refuses a target version, ambiguous flags, missing required data, failed or pending validation, access errors, locks or conflicts. The credential may see only a subset of submissions. The [SDK update](https://github.com/microsoft/azure-devops-node-api/blob/b0f028ccbaa6fb1a3b2318d6516c8f4f93e0841b/api/GalleryApi.ts#L1951-L2006) is separate from the query. There is no documented atomic no-overwrite guarantee here. Another writer could race this check. Never probe with a PUT, retry, follow a write redirect or treat a 409 as success.

The GitHub job independently checks the public listing and hashes the public VSIX after HTTP decompression. Only exact agreement allows creating `v3.1.1` on the original version merge `f8bfa6d44bcea406b6844d23f27266d94f93f02c`, the Release and both original assets. Any mismatch, redirect, unknown response or failure stops delivery. Never retry an upload to repair a missing GitHub item.

## Stop and reconcile

Preserve the first failure, run ID, stage and approved hashes. The child reports only fixed stage names, outcomes, HTTP status and elapsed milliseconds. The parent reports exit status or signal and the first readback separately. A submit start without a confirmed outcome requires reconciliation. Never enable verbose tracing or log raw output, URLs, headers, credentials or response bodies. Do not rerun, redispatch, delete a tag, replace an asset or repeat an upload. GitHub and Marketplace have no cross-service transaction. Check each independently.

- Before an upload, resolve missing approvals, drift, expired evidence or infrastructure failure. A spent dispatch requires a new reviewed baseline and acceptance or a separately authorized manual recovery.
- After any upload attempt, treat missing metadata, timeouts, stale visibility, unexpected versions or digest mismatches as unresolved. Check publisher status and public identity, version and package digest read-only. A successful process exit alone cannot authorize GitHub writes. If bytes differ, stop and investigate.
- If Marketplace is confirmed but GitHub is incomplete, compare the exact tag target, Release including drafts, notes and asset digests. With new owner authorization recover only missing GitHub items from the retained verified bytes. Never upload to Marketplace again. Resolve conflicts with the owner before further action.

The verifier depends on the public listing format and available GitHub evidence. Fail closed on schema or permission changes. Environment policy and publisher configuration remain administrative trust boundaries. A rehearsal cannot prove a token exchange, upload, approval, tag creation or public asset delivery.
