---
"@flow-state-dev/workspace": minor
"@flow-state-dev/fsdev": minor
---

One preview of every in-flight branch, in the repository's primary checkout (FIX-2905).

- **`fsdev worktrees <root> --preview`** moves the primary checkout to a local-only `preview/<user>` branch, resets it to a fresh fetch of `main` (`--base`), and merges each in-flight branch: those listed in `git config preview.branch`, then each worktree under the root, less any whose work merged. Uncommitted edits in the primary are kept; a rebuild stops rather than overwrite one.
- **Each branch left out is named, with why:** it holds a commit made on the preview (cut from the preview, not from `main`), it changes a lockfile (install owed; `--opt-in <branch>` brings it in with the app stopped, and the tool never installs), its checks (`--checks`, `;`-separated) are red at its tip, it conflicts with what merged before it, or the merged tree doesn't boot with it in.
- **The boot:** `--boot <module>` names a module whose `PREVIEW_BOOTS` export lists the apps to boot on the merged tree, each on a free port with a scratch folder for its store. The module is read once the primary holds the fresh base, so a branch that breaks it can't stop the next build; one that can't be read is reported and the build goes on unbooted. When the combination fails to load, the branch that breaks it is found by merging one at a time; when the base alone doesn't load, no branch is blamed and the preview stays where it was.
- **One writer.** A second build while one runs is refused, naming who holds it and since when. A rebuild is refused while the preview holds a commit no listed branch and no build made. `--preview --status` reports the last build against the branches now, and changes nothing.
- The branch the primary was on when the preview turns on is added to `preview.branch`, so it stays in flight with no checkout holding it.
- Only green check results are kept by tip; a red or timed-out one runs again next build.
- From code: `buildPreview` and `previewStatus`, with `PreviewBoot`, `PreviewOptions`, `PreviewReport`, `PreviewLeftOut`, `PreviewLeftOutReason` and `PreviewStatus`; and `remoteDefaultBranch(root, repository)`, the pinned remote's default branch as the remote names it now (`origin/main`), or `undefined` when the repository pins no remote; it throws when the remote doesn't answer. It never reads `origin/HEAD`, which any worktree can repoint.
- A conflict git's recorded resolutions replay is committed only when each file holds what a merge made on the preview holds; a resolution planted in the shared `rr-cache` leaves the branch out as a conflict.

Docs: packages/workspace/README.md (the preview: `buildPreview`, `previewStatus` and their types; `remoteDefaultBranch`) and packages/fsdev/README.md (`fsdev worktrees --preview` and its options)
