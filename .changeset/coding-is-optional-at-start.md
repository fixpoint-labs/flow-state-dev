---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": minor
---

A folder no longer needs git, or a git repository, to start (FIX-3258).

- **`gitRepository: true` never refuses for want of git.** With no git on the machine and no `.git` at or above the folder, `init` makes the app folder and no repository, and `start` goes on. A `git` that only opens an installer (exits non-zero on `git --version`) counts as none. With no git that runs and a `.git` at or above the folder, `init` and `start` refuse and write nothing, naming that `.git`, how to install git, and that removing the `.git` also works. With git, nothing changes: `init` still makes the folder a repository, and the home-repository and other-owner refusals stay.
- **`@flow-state-dev/app/host` exports `dotGitHolder(folder)`**, the folder at or above `folder` that holds a `.git` (read from the disk, git is asked nothing), and **`folderRepository(folder)`**, `gitRepository`'s check: `{ gitRuns: false }`, or `{ gitRuns: true, top }`.
- **`createAppCli` takes `notices(workingRoot)`**: lines about the folder that `init` prints once done and `start` adds to its banner. **`readiness` is now called with the folder `doctor` opened.**
- **Teammates starts with coding off** when git isn't installed or no repository holds the folder, and says why and what to do after `init` and in the start banner, such as `Coding is off: git isn't installed. Install it (on a Mac: xcode-select --install) and restart.` `doctor`'s git row is now a **Coding** row with the same answer.
- **A new Teammates setting, `coding`** (default `true`; `TEAMMATES_CODING` pins it; only a trusted folder sets it), turns coding off on purpose.

Docs: the Teammates install and settings pages gain *Coding is optional* (what needs git, the `coding` setting and `TEAMMATES_CODING`); the Teammates README's settings table gains `coding`; the app kit's CLI reference gains `notices`, the `readiness` argument, `dotGitHolder`, `folderRepository` and `gitRepository`'s no-git behaviour.
