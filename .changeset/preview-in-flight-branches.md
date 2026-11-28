---
"@flow-state-dev/workspace": minor
"@flow-state-dev/fsdev": minor
---

One preview of every in-flight branch, in the repository's primary checkout (FIX-2905).

- **`fsdev worktrees <root> --preview`** moves the primary checkout to a local-only `preview/<user>` branch, resets it to a fresh fetch of `main` (`--base`), and merges each in-flight branch: those listed in `git config preview.branch`, then each worktree under the root, less any whose work merged. Uncommitted edits in the primary are kept; a rebuild stops rather than overwrite one.
- **Each branch left out is named, with why:** it holds a commit made on the preview (cut from the preview, not from `main`), it changes a lockfile (install owed; `--opt-in <branch>` brings it in with the app stopped, and the tool never installs), its checks (`--checks`, `;`-separated) are red at its tip, it conflicts with what merged before it, or the merged tree doesn't boot with it in.
- **The boot:** `--boot <module>` names a module whose `PREVIEW_BOOTS` export lists the apps to boot on the merged tree, each on a free port with a scratch folder for its store. When the combination fails to load, the branch that breaks it is found by merging one at a time; when nothing loads, the preview stays where it was.
- **One writer.** A second build while one runs is refused, naming who holds it and since when. A rebuild is refused while the preview holds a commit no listed branch and no build made. `--preview --status` reports the last build against the branches now, and changes nothing.
- From code: `buildPreview` and `previewStatus`, with `PreviewBoot`, `PreviewOptions`, `PreviewReport` and `PreviewStatus`.
