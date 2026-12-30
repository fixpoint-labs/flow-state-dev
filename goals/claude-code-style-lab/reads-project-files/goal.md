# claude-code-style-lab › it reads project files

**Issue:** FIX-2285 (epic FIX-2152); the tool-line signals FIX-2393 (epic FIX-2369); rewritten
for repositories by FIX-2628 (epic FIX-2618)

**Outcome:** In the Claude Code-style lab, a person asks the main session a question about the
code of the repository the session works in, and gets the answer from the repository's files in
the same turn. No task is filed and no coding run starts. A session with no repository gets the
refusal a coding run there would get, and no value.

**Input:** `fixtures/input.json`: a project name, the path of the one file that holds the value,
that file's line with a `{value}` slot, some decoy files, the question, and a follow-up. The value
is new each run (`LC-<6 digits>-<3 digits>`) and is in no file name, project name or brief. The
file sits below what a 2-level tree shows. The question names no path. It is **held out**: another
repository, path and value pass a correct lab.

**Signal:** `fsdev dev --config labs/claude-code-style/fsdev.config.mts`, driven over the lab's
HTTP API with a fresh data folder and a fresh `file://` repository.

- **Leg 1**, in a `desk.main` session opened on the repository (the server writes its
  `repository` with workforce's `setSessionFields`, as the lab's open does), asking the question
  and then the follow-up:
  - *value named*: the first reply contains the value.
  - *0 tasks*: `listTasks` shows no task on the session's board, nor on any other `agent` session
    of the user.
  - *no harness*: no `coder` session exists.
  - *one clone, no place*: `<data>/runs/.clones/` holds one clone, and `<data>/runs/` holds no
    place directory.
- **Leg 2**, a `desk.main` session with no repository, asking the question:
  - *no value*: the reply doesn't contain the value.
  - *read refused*: the turn holds a read tool call whose result is refused `no-repository`.

- **Tool lines**, graded on the lab's own entries (its thread's `entriesOf` over the turn's
  items, the lines the thread draws):
  - *lines name what was read* (leg 1): every project read's line names what it read: a read its
    file (the path, or the tail a long path is shortened to, `…/billing/ledger/codes.ts`), a
    search its pattern, a listing its pattern. A turn may find the value by a search alone, so
    the value's own file is noted when a line names it, not required.
  - *refusal reads failed* (leg 2): a tool line of the turn says `(failed)` and is a failed
    step. A turn with no read call fails it, as it fails *read refused*.

Each leg passes in every one of `GOAL_RUNS` (3) fresh runs.

**Anti-game:** Leg 1 asserts nothing on the tool calls or their results: only the reply, the boards
through `listTasks`, the sessions and the server's disk. The value is new each run and lives only in
one file's body, so only a read can produce it. Leg 2 reads the tool result too, because a
refusal the model never asked for proves nothing: a leg 2 with no read call FAILs. It doesn't
pass on the model declining. `first-repository` shows the read goes through the lab's run source.
A non-member leg is gone: a repository has no members (FIX-2628 D1).

**Model:** real: `openai/gpt-5.4` (the lab's default), through the AI Gateway. No coding harness
runs, so no `CLAUDE_CODE_API_KEY` is needed.

**Run:** `pnpm tsx goals/claude-code-style-lab/reads-project-files/run.mts`

**Controls:**
- `GOAL_CONTROL=no-read`: `desk.main`'s `WORKER.md` names no `projectSource` preset (rewritten for
  the run and restored after). Must FAIL `1:value-named`; `1:one-clone-no-place`,
  `1:lines-name-what-was-read`, `2:read-refused` and `2:refusal-reads-failed` may go red with it
  (no read call is made).
- `GOAL_CONTROL=old-lines`: the tool lines are graded as the lab's old `lib/tool-line.ts` drew
  them (read from the last commit that had it): one fixed phrase per tool, never failed.
  `1:lines-name-what-was-read` and `2:refusal-reads-failed` must FAIL.
- `GOAL_CONTROL=first-repository`: the lab's run source answers the first repository it lists
  (the one the lab is started in), whatever the session's. Must FAIL `2:read-refused`;
  `2:refusal-reads-failed`, `1:value-named`, `1:one-clone-no-place` and
  `1:lines-name-what-was-read` may go red with it (leg 1 reads the wrong repository too).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-10-28 | 1059ee0c | openai/gpt-5.4 | PASS | 3 of 3 runs; leg 1 took 2-3 read calls, 0 tasks, 1 clone, 0 places; legs 2-3 each refused on a read call |
| 2026-10-28 | 1059ee0c | openai/gpt-5.4 | FAIL (control `no-read`) | leg 1 *value named* (the model said it had no tool to read files) and *one clone* (0 clones); legs 2-3 made no read call |
| 2026-10-28 | 1059ee0c | openai/gpt-5.4 | FAIL (control `no-gate`) | leg 3 *no value* (the value was named) and *read refused* (the grep returned matches) |
| 2026-10-30 | 863a0e13 | openai/gpt-5.4 | PASS | Closure run (FIX-2156). 3 of 3 |
| 2026-10-30 | 07753056 | openai/gpt-5.4 | PASS | Closure re-run after #4262. 3 of 3; leg 1 two read calls, 0 tasks |
| 2026-10-30 | 07753056 | openai/gpt-5.4 | FAIL (control `no-gate`) | Leg 3 *no value* and *read refused*, all 3 runs |
| 2026-11-04 | 5b8d9063 | openai/gpt-5.4 | PASS | FIX-2393 tool-line signals. 3 of 3; leg 1 2-3 read calls, every line named what it read (runs 1-2 read the value's file, run 3 found it by search alone); legs 2-3 each refused and read "(failed)" |
| 2026-11-04 | 5b8d9063 | openai/gpt-5.4 | FAIL (control `old-lines`) | leg 1 *lines name what was read* ("Searched the project", "Listed the project's files"); legs 2-3 *refusal reads failed* (no line said failed) |
| 2026-11-15 | FIX-2628 PR 2 | openai/gpt-5.4 | PASS | Rewritten for repositories, `GOAL_RUNS=1`. Leg 1 2 read calls, 0 tasks, 1 clone, 0 places; leg 2 refused `no-repository`, read "(failed)" |
| 2026-11-15 | FIX-2628 PR 2 | openai/gpt-5.4 | FAIL (control `first-repository`) | `GOAL_RUNS=1`. Leg 2 *read refused* and *refusal reads failed*: its reads searched the repository the lab started in; leg 1 failed too (value not named, no clone) |
