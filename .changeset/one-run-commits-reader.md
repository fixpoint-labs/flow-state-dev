---
"@flow-state-dev/workspace": minor
"@flow-state-dev/harness-manager": minor
---

What a run committed and changed is read by one reader, in the workspace package, and a worktree row counts what a review counts (FIX-2930).

- **The reader is in `@flow-state-dev/workspace`.** `readRunCommits`, `readRunDiff`, `readRunFilePatch`, `readRunChanges`, `effectiveCut`, `headCommit`, `mergedBaseOf` and `turnDiffStart`, with `runDiffSchema`, `runFilePatchSchema`, `runChangesSchema`, `MAX_COMMIT_SUBJECTS`, `MAX_DIFF_FILES`, `MAX_PATCH_CHARS` and the `RunCommits`, `RunDiff`, `RunDiffFile`, `RunDiffOptions`, `RunFilePatch` and `RunChanges` types. A host built without the harness manager reads a run's work the same way the manager does. What each read returns, and its limits, are unchanged.
- **Breaking: harness-manager no longer exports them.** `MAX_DIFF_FILES`, `MAX_PATCH_CHARS`, `runChangesSchema`, `runDiffSchema`, `runFilePatchSchema`, `RunChanges`, `RunDiff`, `RunDiffFile` and `RunFilePatch` come from `@flow-state-dev/workspace`, with no alias.
- **A worktree row's commit count leaves out a merged-in base.** `WorkspaceHost.recordCheckout` takes the run's `baseRef` beside its `place`. Given it, the host moves the row's cut to its own fetched tip of that branch first, so a run that merged the moved-on base counts only its own commits, the same number its review shows. The harness manager passes the run's base. Without `baseRef`, or when the host can't fetch the tip, the row counts from the cut as before. Stored rows need no migration.

Docs: packages/workspace/README.md gains the run reader (commits, diff, one file's patch, and the base rule); packages/harness-manager/README.md points the diff schemas and limits at workspace; the worktree list docs say a row's count is the run's own commits, base merges left out.
