# Contributing to Comment Translate

Search existing [issues](https://github.com/intellism/vscode-comment-translate/issues) and [pull requests](https://github.com/intellism/vscode-comment-translate/pulls) first. Add evidence to the existing discussion when possible. For new behavior, describe the user problem and expected result before starting a large change.

## Reproduce safely

Include the VS Code and extension versions, OS, local or remote workspace, file language, translation provider and relevant settings. Provide the smallest **synthetic** example you can. Remove tokens, personal paths, request URLs and private source from all reports and recordings. Keep experiments away from real workspaces.

## Make a change

1. Branch from current `master`. Check [where the change belongs](docs/architecture.md). For agent-assisted contributions, also follow [AGENTS.md](AGENTS.md).
2. Use Node 24.13.0 and npm. Run `npm ci --ignore-scripts` from a Git checkout. CI uses `package-lock.json`. Keep unrelated lockfile changes out of the PR.
3. Reproduce the failure before changing behavior. Add a focused test and run `npm run check`. See [testing](docs/testing.md) for packaging and host checks.
4. Open a draft PR. Link the issue, credit prior work and state what was observed before and after. Include skipped checks and any manual steps. Explain changes to workflow permissions, exceptions, settings scope, writes or third-party data handling.

Keep unrelated refactors separate. Contributions written by people and agents follow the same review process. Maintainers decide whether to merge or publish.
