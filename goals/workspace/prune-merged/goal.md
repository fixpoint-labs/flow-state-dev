# workspace › it removes the worktrees whose work merged, and nothing else

**Issue:** FIX-2904

**Outcome:** After work merges, the person reclaims the disk its worktrees held with one command
(`fsdev worktrees <root> --remove-merged`). A worktree that holds work nobody else has, or that a
worker is using, is never taken, and every worktree kept is named with its own reason.

**Input:** `fixtures/input.json`: the GitHub repository's name, twelve branch names, the order the
worktrees are made in, and three pull-request numbers. Held-out: the repository is made fresh each
run (a person's checkout, listed as Kitchen Sink lists its own, and a bare remote it pushes to and
fetches from), and other branch names and another order pass too. GitHub is a stub `gh` that
answers the by-branch pull-request listing and the default branch's tip (the bare remote's `main`); a second stub that fails stands for unreachable.

**Signal:**

- **gone:merge-commit**, **gone:squash**, **gone:rebase**, **gone:stack-base**: merged by a merge
  commit, a squash or a rebase (the last two proven by a merged pull request whose head is the
  tip). Each is gone from disk and from `git worktree list`.
- **kept:fresh** (a worker that has just started), **kept:stacked-fresh** (cut at stack-base's
  tip, which merged), **kept:merge-then-more**, **kept:squash-then-more** (commits after the merge),
  **kept:fast-forward**, **kept:uncommitted** (an untracked file), **kept:in-use** (a real in-use
  lock held), **kept:own-dir** (the sweep runs from inside it): each is on disk and in git's list,
  and the sweep judged it kept with that case's own code.
- **distinct-reasons**: no two kept worktrees share a reason.
- **unreachable**: with `gh` failing and the remote unreachable, there is no default-branch tip a
  run can't forge, so the merge-commit, squash and rebase worktrees are all kept, and the report
  counts the kept worktrees GitHub was not read for.
- **forged**: another run's worktree moves the shared `refs/remotes/origin/main` onto a merge of
  merge-then-more's tip; merge-then-more is still kept. The git half judges against the tip GitHub
  (or the remote) reports, never a ref in the shared git directory.
- **dry-run**: the real command with `--dry-run`, run from inside own-dir, exits 0, prints four
  `would remove` lines and own-dir as kept, and every worktree is still on disk.
- **primary**: the person's checkout is still on `main` where it was.
- **branches-kept**: every removed worktree's branch is still there.
- **bytes**: the root's size, measured with `du` before and after, drops by at least the 2 MiB
  each removed worktree holds.
- **recut**: provisioning the squash branch's place again cuts a worktree at its old tip.

**Anti-game:** Don't assert on the sweep's report alone: every gone or kept leg reads the disk and
`git worktree list`. Don't stub the refusals: the in-use leg holds a real in-use lock, and the
uncommitted leg leaves a real untracked file. Don't make the squash rule "the pull request is
merged" alone: squash-then-more's pull request is merged, and it must stay.

**Model:** n/a (model-free: git, the host, and a stub `gh`)

**Run:** `pnpm tsx goals/workspace/prune-merged/run.mts`

**Controls:** each reddens exactly the legs named, and the run says so.

- `GOAL_CONTROL=ancestry-only`: the proof is "the tip is reachable from main". Fails
  **kept:fresh**, **kept:stacked-fresh**, **kept:fast-forward**, **kept:squash-then-more**,
  **gone:squash**, **gone:rebase**, **unreachable** and **distinct-reasons**.
- `GOAL_CONTROL=shared-ref`: the git half judges against the shared `refs/remotes/origin/main`.
  Fails **forged**, **kept:merge-then-more** and **unreachable**.
- `GOAL_CONTROL=no-own-commit-check`: the proof counts "own" commits from the repository's first
  commit. Fails **kept:stacked-fresh**, and nothing else.

Today's `main` before this change has no `--remove-merged` and no `removeMergedWorktrees`, so the
check can't import what it runs: it fails every leg.

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-28 | c229b071+ | n/a | PASS | Trusted tip: 4 gone, 8 kept each with its own reason, 8.0 MiB freed, a forged origin/main took nothing, unreachable kept 9. `ancestry-only` reddened exactly its 8 legs; `no-own-commit-check` exactly kept:stacked-fresh; `shared-ref` exactly forged, kept:merge-then-more, unreachable |
| 2026-11-28 | 7b548cfd+ | n/a | PASS | 4 gone, 8 kept each with its own reason, 8.0 MiB freed, unreachable kept 5; fixture with other names and order also PASS. `ancestry-only` reddened exactly its 8 legs; `no-own-commit-check` exactly kept:stacked-fresh |
