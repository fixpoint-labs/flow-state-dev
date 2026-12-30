# app kit › a coding run's files stay out of git, and nothing writes .fsdev/

**Issue:** FIX-3177 (epic FIX-3165). Spec: `specs/issues/FIX-3177/`, *How we verify*. The
closure's leg c in small.

**Outcome:** Nothing writes `.fsdev/` any more. A coding run in a repository that ignores nothing
still keeps its question and reply files out of every commit: the host writes one line into the
repository's `info/exclude`, and settlement refuses any branch that changes `.flow-state/`.

**Input:** a fresh repository with one commit and no ignore file of any kind, made per leg. The
question carries a stamp drawn per run.

**Signal:**

- **a** (a worktree of the repository): a scripted run writes its question and a reply draft,
  deletes `.flow-state/data/.gitignore` and runs `git add -A`. The task is held on the question,
  and `git status --porcelain` in the checkout is then empty.
- **b** (a checkout of the host's own clone, reached as a `file://` remote): the same, with the
  rule in the clone's git dir.
- **c** (both checkout kinds): a run that appends `!/.flow-state/data/harness-manager` to
  `info/exclude`, stages and commits its question: the commit holds the question file, and the
  task ends refused, naming the `.flow-state/` paths its branch changes.
- **d**: `git grep` for `.fsdev` as a path over `packages/` non-test source finds only the refusal's
  own name (`OLD_LAYOUT`), and the ER-1 repository check (`packages/core/test/flow-state-spelling.test.ts`)
  passes.
- **e**: `fsdev run` in a folder holding `.fsdev/` exits non-zero, naming the folder, and writes no
  `.flow-state/`.

**Anti-game:** every leg reads git and the disk after the run, never `ignoredProblem`'s return.
Leg c checks the commit really holds the question, so only settlement stands between it and the
branch.

**Model:** none: the harness is `harnessStub` with a scripted `duringRun`.

**Run:** `pnpm tsx goals/app-kit/run-files-stay-out-of-git/run.mts`

**Control:** `GOAL_CONTROL=gitignore-guard`: the host writes no `info/exclude` line, and the only
guard is a `data/.gitignore` of `*` in the checkout. Must FAIL `a:porcelain` and `b:porcelain`
(the run deletes it and stages both files).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | 963b5a73f7 | n/a | FAIL | `c:refused-worktree`, `c:refused-clone`: the runs were refused, but the status read lists only tasks in play, so the finished task was missing from it |
| 2026-12-23 | 963b5a73f7 + this change | n/a | PASS | Every leg; both refused tasks read `failed` and name the `.flow-state/` paths |
| 2026-12-23 | 963b5a73f7 + this change | n/a | control `gitignore-guard`: FAIL as required | a:porcelain, b:porcelain |
