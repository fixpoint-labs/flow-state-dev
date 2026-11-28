# workspace › it previews every in-flight branch in one checkout

**Issue:** FIX-2905
**Outcome:** A person sees, in the app they already run, every in-flight feature that merges cleanly and keeps the app working. The ones that don't are named with why, and nothing of theirs is lost: uncommitted edits, a hand-resolved conflict, a hand commit.
**Input:** A scratch repository with a bare remote and eight worktrees under a host's root: two that each merge cleanly, a conflicting one, a lockfile change, red checks, a branch with no commits, and a pair that each pass and boot alone but break the app together. Later legs add a branch cut from the preview, a hand resolution, a hand commit, a held lock and two moves of `main`. Held-out: `GOAL_ORDER=reverse` lists the branches in the other order, so the other member of each pair is the one left out, and must pass too.
**Signal:** Each good tip is an ancestor of the preview's HEAD and its file is on disk. The conflicting, red, lockfile, boot-breaking and cut-from-the-preview branches are not, and the command names each with its reason. The pair: each alone is green and boots, together they merge cleanly and fail to boot (this check's own boot), and the preview holds exactly one; the preview's tree boots. A result is kept by tip (the checks' own run log does not grow) and a moved branch is checked again once. Uncommitted edits survive turning on and rebuilding; a rebuild stops, HEAD and the edit kept, when `main` changed the edited file. A hand resolution replays; a hand commit blocks a rebuild. A second build while the lock is held is refused naming the holder. When nothing boots, HEAD stays.
**Anti-game:** Ancestry, files and boots are read with git and this file's own server code, never from the command's report; the report is read only for the names it gives what it left out. The pair's break is checked on a tree the check merges itself, not taken from one branch's boot. Check runs are counted from a log the checks write, not from the build.
**Model:** n/a (model-free)
**Run:** `pnpm tsx goals/workspace/preview-in-flight/run.mts` (and `GOAL_ORDER=reverse` on the same command)
**Controls:** `GOAL_CONTROL=no-boot` builds without the boot gate. It must FAIL `p5:one-of-pair`, `p5:culprit-named` and `p5:tree-boots`, and nothing else.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-28 | a96a5528 | n/a | PASS | 27 of 27 held, and again with `GOAL_ORDER=reverse`. `GOAL_CONTROL=no-boot` FAILS exactly p5:one-of-pair (both of the pair in), p5:culprit-named and p5:tree-boots, exit 1. git 2.x, Node 22, Linux. |
