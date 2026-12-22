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
