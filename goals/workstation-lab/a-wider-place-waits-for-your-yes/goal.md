# workstation-lab › a wider place waits for your yes

**Issue:** FIX-3462 (epic FIX-3458, ER-1)

**Outcome:** In the Workstation lab, a coding task that a teammate files for a place wider than the
folder's own waits for the user's yes before it starts: the user's current branch, a pull request
where work stays on a local branch, or a pull request someone else opened. A yes starts it there. A
no ends it, and it never runs. A task for the folder's own place, for a local branch, or for a pull
request the user opened starts at once. So does any task the user files.

**Input:** `fixtures/input.json`: the teammate, the coder, one goal, and two GitHub logins, the
user's and someone else's. **Held-out**: no worker file, flow or page names any of it.

**Signal:** the lab's own host (`host.mts` beside this file) twice, on two repositories: one that
opens a pull request by default and one that keeps work local. The model is scripted to call
`createTask` with what it is told, on the teammate's own turn. Every coding run is on the scripted
coder. `goals/lib/github-stub` holds pull request 11, the user's, and 12, someone else's, and says
who `gh` is signed in as.

- **a:waits** each of four tasks reads `waiting`, with no run, on an approval whose words name the
  place: the current branch, #12, a new pull request, and #11 where work stays local.
  **a:untouched** five seconds later neither `main` has a new commit and no pull request opened.
- **b:runs** after a yes, the task ran and its commit is on the user's `main`. **b:refused** after a
  no, the task is `cancelled` with no run, and no pull request opened.
- **c:starts** three tasks a teammate files, with no place, for a local branch, and on #11, ran with
  no approval.
- **d:starts** the user's own task for their current branch ran with no approval, and its commit is
  on `main`.

**Anti-game:** graded on the board's rows, the repositories' branches and the stub's pull requests,
never on what `createTask` told the model. The same call is made as a teammate and as the user, so
holding every wider task, or none, fails a leg.

**Model:** n/a. The teammate's one tool call is scripted; whether a real model picks a place well is
not what this proves.

**Run:** `pnpm tsx goals/workstation-lab/a-wider-place-waits-for-your-yes/run.mts`

**Controls:** `GOAL_CONTROL=no-hold`: the board drops what the coder's flow asks to confirm (a
scratch patch applied as the host loads). Must FAIL a:waits, a:untouched and b:waits.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-30 | f68561f7f5 + this change | n/a | PASS | a: four tasks wait, each naming its place, both `main`s untouched, no pull request opened. b: the yes committed on `main`; the no cancelled it unrun. c: three ran unasked. d: the user's own ran unasked on `main` |
| 2026-12-30 | same, before leg b graded on the run and its commit | n/a | FAIL (expected, `no-hold`) | a:waits on all four, a:untouched (a commit on `main` and a pull request 7), b:waits |
